# 折叠小房间（Collapsible Topic Rooms）可行性审计

审计对象：`main` @ `43d2d80`。日期：2026-12-24。按 `/kill-texture` Step 1–5 写成。没有改任何产品代码，文中的原型只在仓库外的副本里跑过。

## 裁决：`Drop`

**不做折叠小房间，简化版也不做。单 Lead 聊天照现在这样用。**

1. **房间装不全一件事。** 两份真实 Lead 日志里，29.3% 和 24.6% 的回合由系统消息唤醒，多半是后台任务结束。聊天里没有这条触发记录，代码只能让回复跟着上一条走；能核对的部分里，30.2% 和 21.3% 的回复讲的其实是别的线程。另有 4.9% 和 8.8% 的回复，一条就点名两个或更多线程。
2. **只要会漏，你就还得回 `General` 翻。** 房间省不掉翻找，还多出一个要核对的地方。
3. **痛点是「在一条长聊天里找不到」，解决它用不着房间。** 加一个约 30 行的消息索引就够：每条消息占一行，点哪行就跳到哪条，不分类，也不存任何状态。

**只有一件事要你定：做不做消息索引。** 我推荐做，另开一个线程。不做的话，现在的用法不受任何影响。

### 证据口径

- **真实日志**：本机两份 AGY Lead 日志，各约 220 小时，共 3739 个有回答的回合（一个回合从 Lead 收到输入算到它给出最后回答）。只读，只取统计，快照时间 2026-12-23T22:06Z。下文成对出现的数字依次是日志 1 和日志 2。
- **真实组件**：真实的 `flockbook-modfeed` 二进制或仓库里的真实函数，喂合成日志或假 `hc`。
- **构造**：我造出来的场景，本机没见它发生过。
- Claude、Codex、Pi 没有真实 Lead 样本，只用合成日志测过。
- 「主题」没有标注数据，只能看文字里点名了哪些线程。两个线程可能属于同一件事，所以按线程算出的错归比例会偏高。
- **怎么测的**：行 ID 用真实二进制读合成日志，换会话、压缩、重启前后各读一次。归属直接调用 `foldOrch`、`flushNotifyQueue`、`deliverToLead` 和 `decide`。高度用真实 `serve` 加 Playwright，把 `/api/orch/feed` 换成真实聊天行后量 DOM。

## Step 1：契约（按提案原样写）

Shape A，状态机。这里不替提案打补丁，留给 Step 2 攻击。

```yaml
DEF:
  room:        {id, repo, lead, title, closed}                # kv 新命名空间
  active_room: kv[leadKey(repo, terminal)] -> room | General   # 每个 Lead 一个值，后写覆盖（cli/store.js:11）
  msg_id:      flockbook-modfeed 给的行 id
  member:      room.id -> msg_id[]；每条人话或回复恰属一个 room
INVARIANT:
  I1: 同一 msg_id 永远是同一条消息            # 测：重启、压缩、换会话后重读，比对 id -> 正文
  I2: 回复归入触发它的那条输入所在的 room      # 测：A、B 的全部交错逐一枚举，与真值比对
  I3: 回合内 loomr post 的线程归入同一 room    # 测：同上，比对 intent 事件
  I4: 没有依据的行进 General，不猜            # 测：分类器关闭、超时、缺答
  I5: 打开 room 能看到它的全部成员            # 测：成员早于聊天窗口时仍读得出
STEPS:
  S1 create:   title -> room，分类器回填当前窗口        | ERR max_attempts=1, deadline=2000ms -> 空 room
  S2 send:     (room, text) -> hc send，active_room := room | ERR 发送失败 -> active_room 不变，草稿保留
  S3 notice:   "<loomr> T …" 送达 -> active_room := room_of(T) | ERR T 没有 room -> General
  S4 reply:    新回复行 -> member[active_room] += id     | ERR active_room 为空 -> General
  S5 post:     intent 事件 -> 线程归 active_room          | ERR active_room 为空 -> 线程无 room
  S6 switch:   点标签 -> 只换视图，不写 active_room        | ERR room 已关 -> General
  S7 collapse: room -> General 里一行（标题 + 最后一条回复的首行） | ERR room 为空 -> 只显示标题
```

提案没说通知到达时 `active_room` 怎么变。S3 取的是对提案最有利的读法；如果只有你发消息才改它，攻击 2 的结果会更差。

## Step 2：红队

### 攻击 1：行 ID 会不会变（I1、I5）

**重启和压缩后，人话和回复的 ID 都不变。AGY 在同一个终端换会话时，旧 ID 会悄悄指向另一段对话。**

聊天行的 ID 不是 Loomr 生成的，全部来自外部二进制 `flockbook-modfeed`（`cli/orch-bridge.js:18`）：AGY 是 `ag<step_index>`，Claude 是 `<uuid>-<块号>`，Codex 是 `cx@<字节偏移>`，Pi 是 `<entryId>-<块号>`。

| 场景 | 旧 ID 还对得上吗 | 依据 |
|---|---|---|
| `serve` 重启后重读（新进程、删缓存） | 对得上，AGY、Claude、Codex 全部不变 | 真实组件 |
| AGY 压缩（追加 `CHECKPOINT`） | 对得上，6 行里只有页脚（回复下面的耗时行）改名 | 真实组件；真实日志压缩过 27 次和 11 次，`step_index` 始终递增 |
| Claude `/compact`；Codex 追加 | 对得上，前者只有页脚改名 | 真实组件 |
| Claude 换文件重载 | 对得上，uuid 跟着消息走 | 本机最近 400 份 Claude 日志里，14 份与别的文件共享 uuid |
| Codex fork 到新 rollout | **对不上，0/6** | 真实组件；本机 600 份 rollout 里有 2 份是 fork |
| **AGY 同一终端换会话** | **6 个旧 ID 都在，内容全是另一段对话** | 真实组件；仓库已有这个场景的测试（`tests/loomr/sidecar.real.test.mjs:137`） |
| AGY 日志整份重写 | 对不上，从 `ag0` 重新编号 | 构造 |
| 消息滑出聊天窗口 | 读不到 | 二进制只读日志末尾约 2 MiB，Web 再只取 80 行（`web/src/orch.js:4`）；80 行的中位数只覆盖 1.4 / 2.8 小时 |

- **能补一半。** 键改成 `(日志路径, 行 ID)`，「指错内容」就降级成「找不到」。I5 要另付代价：给 Web 加历史分页，或者把聊天正文另存一份，后者等于再造一个真相来源。
- **能抓住它的测试**：同一终端先后读两段 AGY 会话，断言旧 `msg_id` 解析不到新会话的行。只用 `msg_id` 作键的实现必挂。

### 攻击 2：消息和通知交错（I2、I3）

**归属没有依据可查，什么规则都只能猜。**

- 发送只带终端和文字（`cli/runtime.js:15`），返回里没有消息 ID 或回合号（`cli/orch-bridge.js:170`）。
- `loomr post` 只认得出会话和终端（`cli/feed.js:540`），写出的事件没有回合、消息或房间字段（`cli/feed.js:553-557`）。
- `hc ls` 有回合计数 `turn`（`cli/terminals.js:99`）。它只说明换了一回合，不说明是哪条输入开启的，聊天行上也没有它。

按契约走一遍。任务里问的情形是第 1、2、4 行：

| 发生了什么 | `active_room` | Lead 的回复和同回合的 `loomr post` |
|---|---|---|
| 你在 A 发消息，Lead 还在忙，B 的通知到了 | 通知排队，仍是 A（`cli/commands.js:176`） | 归 A，对 |
| 同上，但 Lead 连续忙满 5 分钟 | 通知中途送达，变成 B（`cli/notify-queue.js:183,223`） | 对 A 的回答和为 A 拆的线程都归 B，**错** |
| Lead 正在处理 B 的通知，你在 A 发消息 | 立刻变成 A | 对 B 的结论归 A，**错** |
| 你在 A 发消息，紧接着在 `General` 又发一条 | 变成 `General` | 对 A 的回答归 `General`，**错** |
| A、B 的通知同时排队 | 合成一条送达（`cli/notify-queue.js:215-224`），一个值装不下两个房间 | 必错一个 |
| 系统消息唤醒 Lead | 没人写它，沿用上一个值 | 上一条恰好是同一件事才对 |

把 A 的输入、B 的输入和各自回答的 6 种先后顺序全部枚举：后写覆盖对 2/6，取回合的首条输入对 2/6，只认人话对 0/6。对的两种都是完全不重叠的顺序。

发给 A 的消息自己也会带上 B：Loomr 在正文前自动加 `[since last turn: …]`，内容覆盖整个仓库（`cli/notify-queue.js:149-152`）。

真实日志里各自有多常见：

| 情况 | 日志 1 | 日志 2 |
|---|---|---|
| 你的消息和通知挤在同一回合 | 3/2190 | 0/1549 |
| 同一回合有两条或更多人话 | 10/2190 | 7/1549 |
| **回合由系统消息开启** | **642/2190（29.3%）** | **381/1549（24.6%）** |
| 上一行里能核对的：回复点名的线程和上文完全不同 | 45/149（30.2%） | 39/183（21.3%） |
| **一条回复点名两个或更多线程** | **108/2190（4.9%）** | **136/1549（8.8%）** |

直接撞车很少见，影响大的是后三行。系统消息在聊天里不留任何行：真实日志的可读部分有 62 个这样的回合，61 个和上一条回答之间要么什么都没有，要么只有工具行；剩下 1 个多一条时间分隔线。所以「归不清就进 `General`」也做不到，代码看不出这一条归不清。

- **能补吗**：只能让 Lead 自己声明主题。线程已经有这个字段，`loomr post --parent`（`cli/feed.js:555-557`），填错了用 `loomr reparent` 改（`cli/feed.js:683-686`）。但账本 739 个线程只有 33 个填了，近 14 天 581 个里只有 9 个。回复完全没有这样的字段。
- **能抓住它的测试**：在 `tests/dst.test.js` 里随机交错人话 A/B、通知 A/B、超时送达和系统唤醒，由模拟 Lead 记下真值，断言每条回复和 `post` 的 room 等于真值。同一串可见记录「人话 A、通知 B、post X」可以对应两种真值，所以现有字段上没有实现能通过。

### 攻击 3：一次性分类回填（I4）

**默认就是不可用；可用时，错了也没有任何提示。**

| 情况 | 真实 `decide()` 的返回 | 房间里看到什么 |
|---|---|---|
| 默认配置 | `no decision model: …`（`cli/decide.js:98`） | 空房间 |
| 没有 API key | `GEMINI_API_KEY is not set`（`cli/decide.js:115`） | 空房间 |
| 超过 2 秒 | `timed out after …ms`（`cli/decide.js:3,151`） | 空房间 |
| 一条消息同时讲两件事 | `choice` 只能给一个标签（`cli/decide.js:39-41`） | 另一个房间少一条 |
| 漏判、误判 | 和判对时长得一样 | 少一条或多一条 |

- **没有硬依据可用**：真实日志里 76.3% / 53.1% 的回复一个线程都没点名，归属只能靠语义判断。分类准确率没有测，这需要真实的 API key。
- **会漂移**：回填只跑一次，之后全靠 `active_room`。归错一次就一直错，直到你下次手动切换。
- **能补吗**：人工逐条改归属，就得存 `msg_ids[]`，回到攻击 1。处理办法是砍掉回填，新房间从空开始，没有不变量依赖它。
- **能抓住它的测试**：`decide()` 返回 `ok: false` 时，断言没有写入任何归属。

### 攻击 4：更简单的办法够不够

**够。消息索引（任务里说的 jump-to-anchor TOC）把要扫过的高度降了 91%～96%，过了任务里 80% 的线。**

把真实聊天行放进真实页面，在你每次发话前的那一刻量高度，共 127 个时刻，取中位数。一屏是聊天区的可见高度。九成的时刻至少降 88%。这里量的是高度，没有量你实际花的时间。

| 方案 | 桌面 1440×900 要扫多少屏 | 手机 390×844 要扫多少屏 | 新增状态 | 会漏或归错吗 |
|---|---|---|---|---|
| 现状 | 24.7 / 17.7 | 44.0 / 30.2 | 无 | 不会 |
| 打开现有的 `Focus` | 20.3 / 14.2（−18% / −20%） | 35.9 / 24.7（−18% / −18%） | 无 | 偶尔藏掉对你的回答，见文末 |
| 折叠旧的长回复（原型） | 9.6 / 9.9（−61% / −44%） | 12.7 / 13.2（−71% / −56%） | 手动展开了哪些 | 不会 |
| **消息索引（原型，量的是列表全长）** | **1.6 / 1.6（−94% / −91%）** | **1.8 / 1.9（−96% / −94%）** | **无** | **不会，每条都有一行** |
| 房间（只看体验，先不管归错） | 点标签就到这件事的最新一条 | 同左 | `room`、`active_room`、`msg_ids[]`，Web 和 `mods/loomr` 各做一遍 | 会，见攻击 1–3 |

消息索引的用法：往上滑一下，`↓` 上方露出按钮；点开列表，点那一行；看完点 `↓` 回到底部。实测结果：

- **不漏**：4913 条有文字的消息全部有对应的一行，一个窗口约 40 行。
- **落点准**：Chromium 桌面、Chromium 手机、WebKit 手机各跳 310 次，全部停在那条消息上。
- **不被拽走**：跳转后有新消息进来，位置不动。反向对照是直接用 `scrollIntoView`，新消息一到就被拽回底部，因为只有手动滚动才会解除贴底（`web/src/scroll.js:16,29`）。
- **没碰坏别的**：原型副本跑完整浏览器冒烟，191/191 通过。
- **没验证的**：你看首行的 40 个字，能不能一眼认出是哪件事。这要真用了才知道。不足 6 个字的行占 7.7%（379/4913）。

索引给不了的只有一样：把一件事的来回连着读。

**最站得住的简化版房间也不够好。** 它把主题写进你发的文字里（`[RAG] …`），归属每次从聊天行现算，不要 `active_room`、分类器和 `msg_ids[]`，因此避开了攻击 1 的错指和攻击 3。剩下的问题是：

- 每条消息都得从对的房间里发。忘了切换，发出去就改不了。
- 你的消息触发的回复占回复字数的 66.3% / 68.3%。房间选对了，这部分就能归对。
- worker 通知触发的占 14.5% / 14.1%。通知涉及的线程只有 5.5% / 0% 填了 `parent_thread`，其余不知道属于哪件事。
- 系统消息触发的占 19.2% / 17.6%，看不到边界，只能跟着上一条走。
- 房间里仍然只看得到最近 80 行里的内容。

## Step 3：消融

| 部件 | 删掉它，什么会坏？ | 判定 |
|---|---|---|
| `active_room` | 新回复和新线程不再自动归房间。留着也只对 2/6 | 砍 |
| `room_id -> msg_ids[]` | 房间没有成员。留着会指错内容 | 砍 |
| 分类回填 | 新房间从空开始，没有不变量依赖它 | 砍 |
| 通知归房间 | 通知只在原处显示。Work 卡已按线程列出全部事件（`web/src/work.jsx:462-484`） | 砍 |
| `General` 里折成一行 | `General` 仍然长。索引已经给每条消息一行 | 砍 |
| 房间标签页 | 不能连着读同一件事。这是唯一真实的损失 | 砍，记入 Left out |
| 索引：跳转时解除贴底 | 新消息一到就被拽回底部 | 留 |
| 索引：目标行已消失时什么都不做 | 点到刚滑出窗口的行会报错 | 留 |
| 索引：区分你说的和 Lead 说的 | 扫列表时少了最好认的线索 | 留 |
| 索引：存盘、跨设备同步 | 没有东西会坏，行 ID 只用在一次点击里 | 砍 |

## Step 4：拓扑与验证路径

房间跨 `serve`、通知队列、Lead 和账本四方，下面是攻击 2 里出错的那条路径：

```mermaid
sequenceDiagram
    participant V as 你
    participant S as serve（active_room）
    participant Q as notify_queue
    participant L as Lead
    participant D as 账本
    V->>S: 在房间 A 发消息
    S->>L: hc send，active_room = A
    Note over Q: B 的 worker 交付，Lead 在忙，通知排队
    Q->>S: Lead 连续忙满 5 分钟，取出通知
    S->>L: 通知 B 中途送达，active_room = B
    L->>D: loomr post（为 A 拆的线程），记到 B，错
    L->>S: 对 A 的回答，记到 B，错
    Note over L: A 的后台任务结束，系统消息唤醒 Lead，聊天里没有这一行
    L->>S: A 的后台结果，沿用 B，错
```

- **房间要走 Path B（DST，确定性模拟）**，而且这组测试会一直红：模拟器知道哪条输入触发了哪条输出，产品代码不知道。
- **消息索引走 Path A**：一个纯函数单测，加 `web/smoke.js` 的 `scroll` 场景。它只在单个页面里读当前窗口，没有跨进程竞态，不需要画图。

## Step 5：最终契约与交接

房间的契约作废，下面这份是唯一依据。只有你同意做消息索引时才生效。

```yaml
# 消息索引（Shape B）：只读当前窗口，不写 kv、localStorage 或账本
DEF:
  rows: visibleRows()              # web/src/chat.jsx:598，已含 Focus 过滤
  line: {id, mine, ts, anchor}     # mine = 你发的；anchor = messageQuote(...).anchor，≤40 字
OPS:
  lines: rows -> line[]，新的在上              | ERR 发送中的行、非人话非回复的行、取不到 anchor 的行 -> 不列
  open:  点按钮 -> Sheet 列出 lines            | ERR 还在底部，或 lines 为空 -> 不显示按钮
  jump:  id -> 关 Sheet，该行距顶 16 px，解除贴底 | ERR 该行已离开窗口 -> 关 Sheet，位置不变
  back:  点 ↓ -> 回到底部，恢复贴底             | 现有行为，不改
INVARIANT:
  I1: 取得到 anchor 的人话和回复，恰好各有一行    # tests/chat-quote.test.js 加 indexLines(rows)
  I2: 跳转后新行进来，目标行位移 ≤ 2 px           # web/smoke.js 的 scroll 场景，Chromium 和 SMOKE_ENGINE=webkit
  I3: 最旧的行离开窗口后，目标行位移 ≤ 2 px        # 同上
  I4: 列表开着时某行离开窗口，列表里同步消失        # 同上
```

**Handoff**

- **Verdict**：`Drop`。`active_room`、分类回填、`room_id -> msg_ids[]`、房间标签页，一个都不做。
- **Left out**：连着读同一件事（单个线程的来回可以看 Work 卡）；窗口之外的历史；Herdr mod 端的索引，mod 已经有搜索（`mods/loomr/sidecar.js:83`）。
- **Operator calls**：做不做消息索引？**A. 做（推荐）**：约 30 行加测试，只动 `web/` 和 `tests/chat-quote.test.js`。**B. 不做**：维持现状，没有损失。
- **什么会改变裁决**：`flockbook-modfeed` 给系统消息也输出一行，并且 Lead 稳定地用 `--parent` 声明主题。两条都成立，再重审房间。

## 范围外发现（没有改）

- **`Focus` 会藏掉对你的回答。** 通知插在你的消息和 Lead 的回答之间时，`foldOrch` 会把回答标成 `bg`（`cli/orch-bridge.js:65,79-80`），`Focus` 就不显示它（`web/src/chat.jsx:598`）。真实函数可复现；真实日志 3739 个回合里最多 3 次。`tests/orch-bridge.test.js` 没有这个顺序的用例。
- **Lead 是 Claude 或 Codex 时，`Focus` 基本不起作用。** `flockbook-modfeed` 不输出这两家的纯 `<loomr> …` 行，`foldOrch` 看不到通知，就不会标 `bg`。真实组件加合成日志。

<details>
<summary>附：消息索引原型（对 <code>43d2d80</code> 的 <code>web/src</code> 加 32 行、改 1 行）</summary>

和契约还差两处：列表为空时按钮仍会显示，图标也该换成列表样式。

```js
// web/src/scroll.js，放在 toBottom 前
toRow(node) {
  if (!el || !node) return;
  stick = false; target = null;
  el.scrollTop += node.getBoundingClientRect().top - el.getBoundingClientRect().top - 16;
},
```

```jsx
// web/src/chat.jsx，import 补上 Sheet
function MessageIndex(props) {
  const lines = createMemo(() => props.rows.flatMap((r) => {
    const q = (r.k === "user" || r.k === "assistant") && !r.pending && messageQuote(r.k === "user" ? splitDeltaDigest(r.text).body : r.text, r.ts, imageCount(r));
    return q ? [{ id: r.id, mine: r.k === "user", ...q }] : [];
  }).reverse());
  return (
    <Sheet open title="Messages" onClose={props.onClose}>
      <div data-chat-index class="min-h-0 flex-1 overflow-y-auto p-3">
        <For each={lines()} keyed={(l) => l.id}>{(l) => (
          <button type="button" data-index-row={l().id} onClick={() => props.onPick(l().id)}
            class={cn("flex w-full min-w-0 cursor-pointer items-baseline gap-2 rounded-lg px-2 py-1.5 text-left text-[13px] hover:bg-soft", l().mine ? "font-[560] text-ink" : "pl-5 text-ink-3")}>
            <span class="shrink-0 font-mono text-[11px] tabular-nums text-dim">{hhmm(l().ts)}</span><span class="min-w-0 truncate">{l().anchor}</span>
          </button>
        )}</For>
      </div>
    </Sheet>
  );
}

// Chat 内
const [index, setIndex] = createSignal(false);
const jump = (id) => { setIndex(false); scroller.toRow([...section.querySelectorAll("[data-quote-row]")].find((b) => b.dataset.quoteRow === id)?.closest("[data-row]")); };

// 与 ↓ 按钮并列
<Show when={index()}><MessageIndex rows={visibleRows()} onClose={() => setIndex(false)} onPick={jump} /></Show>
<Show when={scroller.away() && herdr()}>
  <button type="button" data-jump-index aria-label="Messages" title="Messages in this chat" onClick={() => setIndex(true)}
    class="absolute right-4 bottom-14 z-20 flex size-9 cursor-pointer items-center justify-center rounded-full bg-sheet text-ink shadow-[var(--shadow-pop),0_0_0_1px_var(--hair)] transition-colors hover:bg-fill lg:right-8"><MessagesSquare class="size-4" /></button>
</Show>
```

</details>
