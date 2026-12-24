# /kill-texture：在网页上直接看到 worker 并对话

线程 `tmy1460srb5`，基线 `696cd56`。本文只裁决，不改源码。

## 裁决：Narrow（收窄后做）

需求成立，但缺的不是入口。侧栏点 worker 已经能进 `WorkerView`，里面也有输入框。真正缺两样：

1. **看不到它说的话。** `WorkerView` 只画账本事件，worker 的回答只出现在原始终端屏幕上。
2. **说话只有「答题」一种语义。** 现有输入框走 `/api/reply`：原话截成 80 字的通知，会关掉挂着的问题，worker 在终端里答了话还会被看门狗催。

对「既发给终端，也记一条 Q 吗？」的回答：**都要，但不能记成 `reply`。** 终端收原文，账本记一条 `role=human, kind=progress`。它不答题、不批准、不清交付状态。

砍掉：临时 Lead、无线程建 worker、新侧栏入口、把 Lead 聊天组件整个搬过来。

## 证据基础

| 标记 | 含义 |
|---|---|
| 实测 | 本次用基线真实函数跑出的输出：临时账本 + 假 `hc`；读对话用的是本机真 `flockbook-modfeed` + 假 core socket |
| 代码 | 只读了代码，附行号 |
| 账本 | 只读统计 `~/loomr/.state/loomr.db`，只取计数 |

**没有验证的**：活的 `hc`（沙箱报 `cannot open core start lock: Operation not permitted`）、浏览器里的真实操作、modfeed 自己找到日志的过程（探针把日志路径预先写进了缓存）。

## 1. 卡点：每条路径现在给你什么

| 路径 | 看到什么 | 发出去变成什么 |
|---|---|---|
| 桌面侧栏点 worker | `WorkerView`：目标 + 账本时间线（`web/src/herd.jsx:512-530`） | 有线程走 `/api/reply`，没有走裸发（`herd.jsx:539`） |
| 桌面点终端徽章 | 同上（`web/src/App.jsx:148`） | 同上 |
| 手机抽屉点 worker | 同上 | 同上 |
| **手机点终端徽章** | 直接是原始终端 `TerminalSheet`，不进 `WorkerView`（`App.jsx:148`） | 只有按键，没有输入框（`web/src/work.jsx:510-539`） |
| 没绑线程的 worker | 一张进程卡，没有任何对话（`herd.jsx:499-509`） | 裸发，不记账 |
| 已离线的 worker | 只读记录（`herd.jsx:537`） | 不能发，正确 |

另有一处错路：`th()` 要等线程记录读到才有值（`herd.jsx:462-464`），而输入框不等它。线程不在当前列表、记录又没读完时，发给绑定 worker 的话会走裸发，账本没有记录（代码）。

## 2. 对话底座：能读，不能照搬

`/api/orch/feed` 只校验终端 id 的格式，不要求对方是 Lead（`cli/orch-bridge.js:116-138`）。实测：带 `parent` 的 worker 不在 `/api/orch/list` 里（返回 `[]`），`/api/orch/feed` 仍正常返回它的对话。读对话不需要改服务端。

| 运行时 | 实测：真日志能否解析（各取最近一份） | 备注 |
|---|---|---|
| Claude | 能，5 行，其中 1 条回答 | 日志 3.38 MiB，推测是长工具段占满了读取窗口 |
| Codex | 能，5 行，其中 2 条回答 | |
| AGY | 能，但只有 1 行工具、0 条回答 | 可能没有可显示的话，空态要说清楚 |
| Pi | 能，24 行，其中 7 条回答 | `<loomr>` 通知会作为行出现 |
| `rex`（`block:…`） | 不能，返回 400 | id 不合格式，`/api/terminal/send` 同样 400 |

绑没绑线程不影响读取，读取只认终端 id。

**照搬 Lead 聊天会坏的地方：**

- **你的话会消失。** Claude 和 Codex 的 `<loomr> …` 通知行被 modfeed 直接丢掉。实测日志里有「通知 + 回答」，页面只拿到回答，看不到它在答什么。
- **会误报没送到。** 走 `/api/reply` 时终端里没有原文，`settled` 为 `false`，121 秒后显示 `No echo in the agent's chat after 2 min`（实测 `web/src/orch.js:63-74`）。
- **Pi 的回答会被 Focus 藏掉。** 通知后的回答被标成 `bg: true`（实测 `foldOrch`）。
- **选择器绑死 Lead。** `createOrch` 只能选 `/api/orch/list` 里的终端（`web/src/data.js:492-493`），worker 不在其中。

## 3. 发消息：记账、批准、Lead 知情

| 实测场景 | 结果 |
|---|---|
| 115 字的话走 `/api/reply` | 终端只收到 `<loomr> B1 human reply (前 80 字…) · loomr body <id>` |
| 同一次，Lead 知道吗 | 不知道：没有通知，`buildDeltaDigest` 也是空 |
| worker 只在终端里答话 | 先被催 `watchdog: you stopped with no progress/evidence`，再停一次就升级给 Lead |
| 挂着批准题，用 `/api/reply` 问「why?」 | **题被关掉**，`blocked` 变 `null`，`delivered_at` 被清，未批准 |
| 挂着批准题，裸发「Approve」 | 终端收到「Approve」，账本 0 条新事件，题仍挂着：**worker 听到了批准，C2 没有** |
| `role=human, kind=progress` 写「Approve」 | 题仍挂着，`approval` 为 `null`；`delivered_at` 不变；不发通知 |

账本：144 条 human `reply` 里，119 条的前一条事件就是 `blocked`。`reply` 事实上就是「答题」，该保持这个意思。现有 `progress|human` 为 0 条，用它表示「你对 worker 说的话」不会和旧数据混淆，也不改数据格式。

## 4. 扩展项：要还是纹理

| 加这个 | 删掉会坏什么 | 判定 |
|---|---|---|
| `WorkerView` 里的对话流 | 看不到回答，需求不成立 | keep |
| 发原文 + 记 `progress\|human` | 要么没记录，要么误关问题 | keep |
| 服务端按终端判断绑没绑线程 | 上面的错路会漏记账 | keep |
| 有题时拒绝普通说话 | 裸发「Approve」绕开 C2 | keep |
| Lead 摘要里带一行 | Lead 不知道你改了方向，会发出相反指令 | keep |
| 手机徽章进 `WorkerView` | 手机上最顺手的入口仍只有原始屏幕 | keep |
| 保留时间线 | 证据和待答问题没处看 | keep |
| 立刻通知 Lead | 每句闲聊都打断它；摘要够用 | cut |
| 新侧栏入口 | 已经有了 | cut |
| 无线程建 worker | 与「看见并对话」无关；没有验收和归属 | cut |
| 临时 Lead 再交回 | 直接和 worker 说话就覆盖了单话题讨论 | cut |
| 乐观气泡、重试、附图、打断按钮、选择题卡片 | 约 2 秒一次轮询会显示原文；打断和选项用 Terminal 的按键 | cut |
| 新事件类型或新表 | `progress\|human` 已够 | cut |
| 看门狗改动 | 说话不上弦即可 | cut |

## 5. 红队

| 边界 | 补丁 | 杀掉它的测试 |
|---|---|---|
| 页面以为没题，worker 刚好提问 | 服务端在写入事务里查题，有题就 409，不写也不发 | T3 |
| 网络重试导致重复发送 | 幂等键；重复键只回结果，不再发 | T4 |
| 已记账但终端拒收（卡在权限框、输入框里有字、已离线） | 追加一条系统 `progress` 写明未送达，返回错误，草稿保留 | T5 |
| 记账后、发送前进程崩溃 | 无法判断是否送达；重试返回 `sent: null`，提示看终端，不自动补发 | T4 |
| 切换 worker 时旧请求晚到 | 结果带终端 id，不符就丢 | T7 |
| 说完话 worker 只在终端回答 | 不上弦，不催 | T2 |
| 读取失败或没有对话 | 显示原因；时间线、输入框、Terminal 照常可用 | T7 |

```mermaid
sequenceDiagram
  participant P as 页面
  participant S as serve
  participant L as 账本
  participant W as worker 终端
  P->>S: /api/terminal/send {id, text, key}
  S->>L: 事务：找绑定线程，查有没有题
  alt 有题
    S-->>P: 409，不写不发
  else 无题
    S->>L: 写 progress|human
    Note over S,W: 在这里崩溃：送达未知，不补发
    S->>W: 原文
    alt 拒收
      S->>L: 写 system progress：未送达
      S-->>P: 错误，草稿保留
    else 收下
      S-->>P: sent = 终端 id
    end
  end
```

验证走 Path A：按上表逐个注入故障，不需要 DST。

## 6. 最终契约

```text
DEF  bound(id)  = 终端为 id 的未退休线程中最近更新的一条，由服务端判断
DEF  asked(t)   = t.blocked_event_id 非空
DEF  talk       = 事件 {role: human, kind: progress, body: 原文}

READ WorkerView(id)，终端在线
  OK   GET /api/orch/feed?terminal=id 的行按原顺序显示，不按 bg 过滤；页面可见时轮询
  OK   0 行 → 「还没有可显示的对话」
  ERR  读取失败 → 显示原因；时间线、输入框、Terminal 仍可用
  手机点终端徽章 → 同一个 WorkerView；原始屏幕只从 Terminal 按钮进

SEND POST /api/terminal/send {id, text, key}
  未绑定            → 发原文，不记账                         OK {sent: id}
  绑定且 asked      → 不写不发                               ERR 409 stale
  绑定且未 asked    → 先写 talk，再发原文一次                 OK {thread, sent: id}
  发送被拒          → 追加 system progress「未送达：原因」      ERR sendCode(kind)，页面保留草稿
  key 已存在        → 不写不发                               OK {duplicate: true, sent: null}
  页面：asked 时输入框走 /api/reply 并带 expected_event_id，占位文字写明「回答」

INV1 talk 不改变 blocked_kind、approval、delivered_at                         T1
INV2 talk 不上看门狗                                                          T2
INV3 asked 时，经此接口到达终端的字节数为 0                                    T3
INV4 每个 key 至多一条 talk、至多一次发送                                      T4
INV5 被拒的 talk 必有一条未送达记录                                           T5
INV6 Lead 下次收到消息时，摘要里有该线程的 talk，且不被同线程的 verified 覆盖；不单独唤醒  T6
INV7 /api/reply 与 C2 行为不变                                  现有 tests/serve.test.js 全绿
```

| 测试 | 位置 | 断言 |
|---|---|---|
| T1–T5 | `tests/serve.test.js` | 假 `hc` + 临时账本，核对事件、线程投影和 `hc send` 参数；T3 含「Approve」；T4 含并发同键 |
| T6 | `tests/piggyback.test.js` | 摘要含 talk；无 Lead 发送 |
| T7 | `web/smoke.js` | 桌面与 375px：看到回答、发送、切换 worker、读取失败、手机徽章入口 |

改动面：`cli/serve.js`、`cli/commands.js`、`cli/notify-queue.js`、`web/src/App.jsx`、`web/src/herd.jsx`、`web/src/data.js`、`web/src/chat.jsx`（导出行组件）及上述测试。`web/smoke.js:1302` 要求 `WorkerView` 不出现 `hc read` 屏幕内容，这条保留：对话来自日志，不是屏幕。

## 交接

- **Verdict**：Narrow。先做 READ（只动前端），再做 SEND；两步可分开合并。
- **Left out**：第 4 节全部 cut 项；`rex` 终端；离线 worker 的历史对话。
- **已知限制**：Lead 自己提问时线程也算 asked，此时不能对 worker 闲聊，要先答题。`/api/orch/send` 仍能裸发到任意终端，本页面不用它发给 worker。
- **Operator calls**：
  1. 说话记成 `progress|human`，不记成 `reply`。推荐：是。
  2. 有未答问题时，输入框只能答题，不能闲聊。推荐：是，否则「Approve」会绕过 C2。
  3. Lead 只在下次收到消息时从摘要里得知，不立刻打断。推荐：是。
