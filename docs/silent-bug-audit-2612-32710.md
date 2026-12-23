# Loomr 编排流水线静默失败审计（对照 arXiv:2612.32710）

审计对象：`main` @ `cb4b4a8`。日期：2026-12-24。本文只记录问题和修法，没有改任何代码。

## 1. 结论

- 新确认 12 条，另有 2 条只做了静态追踪：**P0 两条，P1 五条，P2 七条**。12 条都在临时目录里用真实代码复现过。
- **最该先修的两条：**
  - **N1**：受限 worker 发 `--kind decision`，CLI 返回 0 并打印 `outbox <id>`，约 2 秒后 draft 被删除。账本、日志、通知里都没有痕迹。
  - **N2**：`hc` 只要有一次不返回，`loomr serve` 的入库、watchdog、通知三件事一起停，而 `/api/health` 仍然是 `ok: true`。
- **共同根因**：下层知道自己失败了（`refused`、空 `Map`、`sent: null`、`catch {}`），上层没有接住，或者把「不知道」当成「没有」。逐条打补丁之外，应守住一条不变量：**每个返回成功的写入，要么进账本，要么留下看得见的拒绝**。
- **DST 为什么没抓到**：`workerHand`（`tests/dst.test.js:262-276`）从不发 worker `decision`；`hc` 模拟只会失败，不会挂起，也不会吐坏 JSON（`:59-77`）；`hc` 不可用时 `checkHeard` 直接返回（`:144`）。
- 未合入的 C2 提交 `141a481` 会顺带修掉两处相邻问题（见 §5），**不会**修掉 N1、N2。

## 2. 论文依据

*An Anatomy of Agent-Specific Bugs in LLM-Based Multi-Agent Systems*，Daniel Liu、Krishna Upadhyay、A.B. Siddique、Umar Farooq，[arXiv:2612.32710v1](https://arxiv.org/abs/2612.32710)（2026-12-20，SANER 2027 录用）。已读全文，以下均为转述，没有直接引文。

样本是 6 个框架里 303 个已修复的 bug。与本次审计有关的数字：

| 维度 | 论文结果 |
|---|---|
| 根因主题 | Control- and Data-Logic 112（37%）；Coordination & State Management 78（26%），其中 Agent Handoff 54；Tool & Interface Contracts 76（25%），其中 Output Pipeline 22；Configuration & Robustness 37（12%） |
| 表现 | Silent Failures 87（29%）；Incorrect & Incomplete Output 85（28%）。两者合计 172（57%），都不报错 |
| 静默失败来源 | Agent Handoff 21 条，Output Pipeline 16 条（该类 22 条里约 73% 是静默的） |
| 阶段 | Execution 107（35%）；Tool Invocation 101（33%）；Initialization 44（15%）；Multi-Agent Coordination 27（9%） |

使用限制：论文给的是关联而非因果，样本只含已合并修复的 bug，handoff 的静默现象集中在占比最高的框架。因此它在这里只用来决定**往哪里找**，不能证明 Loomr 有同类 bug，也不能推算 Loomr 的缺陷比例。

任务里的五个类别与论文术语的对应关系（映射是本文做的，不是论文原有名称）：

| 本文类别 | 论文术语 | 维度 |
|---|---|---|
| Silent Failure | Silent Failures | 表现 |
| Valid-Format Wrong Output | Incorrect Output | 表现 |
| Control-Data Logic | Control- and Data-Logic | 根因 |
| Handoff Drop | Agent Handoff | 根因 |
| Output-Chain Drop | Output Pipeline | 根因 |

## 3. 判定标准

- **P0**：报告成功后丢掉 worker 或人的信号且无痕迹，或让整条链路停摆而健康检查仍为绿。
- **P1**：给人或 Lead 错误状态，或在常见故障下丢信号，但账本或页面上还有线索。
- **P2**：窗口窄、有兜底，或属于有意取舍但代价值得重看。
- **已复现**：在 `$TMPDIR` 的临时数据库上执行 `cb4b4a8` 的真实模块，`hc` 用替身。没有写真实账本，也没有接触真实终端。
- **静态追踪，未复现**：只读了代码。

复现证明的是「条件出现时代码会这样做」，不代表线上已经发生过。

## 4. Confirmed New Findings

| # | 级别 | 类别 | 问题 | 证据 |
|---|---|---|---|---|
| N1 | P0 | Output-Chain Drop | 被拒的 outbox draft 删除后不告诉任何人，worker `decision` 必中 | 已复现 |
| N2 | P0 | Control-Data Logic | `hc` 挂起一次，serve 主循环永久停住 | 已复现 |
| N3 | P1 | Silent Failure | 入库持续出错时每 2 秒静默重试，一条坏 draft 堵住全部 | 已复现 |
| N4 | P1 | Valid-Format Wrong Output | 回复没送到任何人，网页仍显示 “Delivered” | 已复现 |
| N5 | P1 | Valid-Format Wrong Output | `hc` 没答复被当成「没有终端」 | 已复现 |
| N6 | P1 | Control-Data Logic | `observe.sh` 只看最后一个 commit，漏跑浏览器检查仍判 ok | 已复现 |
| N7 | P1 | Handoff Drop | 同一幂等键、不同内容，第二条被丢弃 | 已复现 |
| N8 | P2 | Handoff Drop | 入库后、通知前重启 serve，通知永久丢失 | 已复现 |
| N9 | P2 | Output-Chain Drop | Lead 暂时不在时，排队通知被删 | 已复现，有意设计 |
| N10 | P2 | Handoff Drop | `observe_timeout` 不通知 Lead | 已复现 |
| N11 | P2 | Valid-Format Wrong Output | `--exit 1` 的 evidence 仍通知 “evidence ready” | 已复现 |
| N12 | P2 | Silent Failure | `serve.pid` 被别的进程复用时，通知入队却无人发送 | 已复现 |
| S1 | P2 | Silent Failure | observer 启动失败后不再重试 | 静态追踪，未复现（行为有现成测试） |
| S2 | P2 | Valid-Format Wrong Output | `hc send` 返回 0 但输出不可解析时算已送达 | 静态追踪，未复现 |

### N1 · P0 · 被拒的 draft 静默删除

**链路**
1. CLI 允许 `decision`：`cli/commands.js:271`。
2. 有 outbox 时不做事件校验，直接写 draft 并返回：`cli/commands.js:313-318`；CLI 打印成功：`cli/feed.js:559`。
3. 入库端只收 `progress|evidence|blocked|reply`：`cli/confine.js:5`、`:187`。
4. 拒绝原因放进 `out.refused`，随后删除文件：`cli/confine.js:215`、`:217-218`。
5. `postOutboxes` 丢弃返回值，`refused` 到此消失：`cli/serve-loop.js:66`。

**触发**：受限 worker 执行 `loomr reply <T> --kind decision "use Y"`。

**实测**：CLI exit 0；drain 后 draft 0 个、事件 0 条、发送 0 次、stderr 为空。直接调用 `drainOutboxes` 能看到原因 `kind "decision" is not one of progress|evidence|blocked|reply`。同一命令不经 outbox 则正常入库。

**第二个入口**：`--kind blocked --blocked-kind awaiting_approval --head ""`（例如 `--head "$(...)"` 展开为空）。直写时 exit 2；走 outbox 时 exit 0，然后审批请求消失，线程不会变成 BLOCKED。

**现有测试的缺口**：`tests/confine.test.js:141` 证明 `refused` 有值，没有测试要求有人看到它。

### N2 · P0 · `hc` 挂起一次，serve 主循环停住

**链路**：`spawnExec` 没有超时（`cli/runtime.js:57-61`），且 serve 实际用的就是它（`cli/main.js:11,15`）。watchdog、outbox、flush 串在同一个任务里（`cli/serve-loop.js:86-90`），`busy` 要等该任务结束才释放（`:77-84`）。第一步 watchdog 就会调 `hc ls`（`cli/notify-queue.js:264`）。

**触发**：有 watchdog arm 或待发通知时，`hc` 子进程不退出。

**实测**：50 ms 一个周期跑 3 秒，用不退出的 `hc` 时只调用了 1 次，worker 的 `blocked` draft 始终留在 outbox；对照组正常入库。另一次实测中，draft 滞留期间 `/api/health` 返回 200、`ok: true`、`errors_5xx: 0`。

**影响**：所有线程同时失联。draft 仍在磁盘上，子进程退出或 serve 重启后能继续入库，所以是停摆而非删除。`/api/health`（`cli/serve.js:369-380`）没有任何循环健康字段，`scripts/observe.sh` 因此也发现不了。

### N3 · P1 · 入库持续出错无人知晓

**链路**：`append` 的存储错误带字符串 `code`（`cli/commands.js:149`），`drainOutbox` 见到就中止整轮（`cli/confine.js:217`），外层 `catch {}` 吞掉（`cli/serve-loop.js:88`）。保留 draft 是对的，问题在于不出声，而且一条坏 draft 会挡住后面所有 draft。

**实测**：用 trigger 让其中一条 INSERT 失败。30 个周期后，坏 draft 和它后面健康的 `blocked` 都还在，事件 0 条，stderr 为空，`/api/health` 为 `ok: true`。

### N4 · P1 · 网页把「未送达」说成 “Delivered”

**链路**：服务端返回 `sent: r.delivered`（可为 `null`），并丢弃写有原因的 `r.notes`（`cli/serve.js:627-631`）。前端用 `j.sent || thread` 补上线程名（`web/src/App.jsx:139`）。

**触发**：线程在等人回答，worker 和 Lead 都离线，人在网页上回复。

**实测**：响应 `{"ok":true,"thread":"T1","sent":null}`，发送 0 次；同一行前端代码生成 `Delivered → T1 · logged as your reply`；线程从 `BLOCKED:needs_input` 变为 `STALE`。回答已入账，但没有通知任何人，提问卡片也关了。

### N5 · P1 · 「`hc` 没答复」被当成「没有终端」

**链路**：`liveStatus` 出错返回空 `Map`（`cli/runtime.js:76-80`）；`hcTerminals` 返回 `[]`（`cli/terminals.js:13-17`）；`queryHc` 返回空列表（`cli/serve.js:40-44`）。`216ca43` 引入的 `silent` 标记（`cli/notify-queue.js:56-58,209`）只保护了通知队列。

**实测**

| 条件 | 输出 |
|---|---|
| `hc ls` exit 1，`loomr ls` | exit 0，`live 1` 变成 `live 0`，`LIVE:W1` 变成 `STALE` |
| `hc ls` exit 1，`loomr brief` | exit 0，`LIVE 0`、`stale 1` |
| `hc ls` exit 1，Lead 回复 worker | `recorded only, worker W1 is offline`，实际未知 |
| `hc ls` exit 0 但不是 JSON | watchdog 误报 `worker W1 is offline` 并撤掉 arm |

最后一行是因为 watchdog 只检查退出码（`cli/notify-queue.js:265-266`）。**影响**：Lead 可能据此重复派工，或放弃一个仍在干活的 worker。

### N6 · P1 · `observe.sh` 漏跑浏览器检查

**链路**：`hasWebSrcDiff` 只对 `targetHead` 这一个 commit 跑 `git diff-tree`，git 失败也返回 `false`（`scripts/observe.sh:295-302`）；结果为 `false` 时 L2 记为 `skipped`，照样判绿（`:377-386`）。

**触发**：分支有两个 commit，前一个改 `web/src/App.jsx`，后一个只改 README，evidence head 是后者。

**实测**：对前一个 commit，脚本尝试跑 L2（因环境缺 `playwright-core` 报 drift，说明确实进入了 L2）；对分支末端，脚本写出 `observe ok` 且 `"l2":"skipped"`，而整段 diff 含 `web/src/App.jsx`。**影响**：`observe_ok` 会让线程变成 VERIFIED 并解锁下游。

### N7 · P1 · 幂等键相同、内容不同，第二条被丢

**链路**：`appendEvent` 命中旧键就返回旧事件，不比对内容（`cli/ledger.js:266-273`）；outbox 的键为 `outbox:<thread>:<attempt>:<key>`（`cli/confine.js:190`），命中后按已入库处理并删除 draft（`:216-218`）。`/api/reply` 同样只看键（`cli/serve.js:614-615`，静态追踪）。`f94afbd` 只修了 `observe`。

**实测**：先发 `progress "first"`，再用同一个 `--idempotency-key k1` 发 `blocked`。两次 CLI 都 exit 0，`drained: 2, refused: 0`，账本只有第一条。直写时至少会打印 `dup`，outbox 路径连这个提示都没有。

### N8 · P2 · 入库与通知之间重启

`state.seen` 只在内存里，首次运行直接跳到账本末尾（`cli/serve-loop.js:65`），并且在发通知之前就前移（`:68-69`）。**实测**：`blocked` 入库后换一个新的 `state` 模拟重启，新 serve 不发任何通知。窗口很窄，提问仍显示在页面上。DST 只在未崩溃时检查这一项（`tests/dst.test.js:202,227`）。

### N9 · P2 · Lead 不在场时删除排队通知

`hc` 正常但找不到 Lead 时计入 `dropped`（`cli/notify-queue.js:209`）。**这是有意设计**，由 `tests/notify-queue.test.js:85` 起的测试固化。代价是 Lead 重启期间的通知不会补发。**实测**：`queued L1 (working)` → Lead 离开 `dropped: 1` → Lead 回来 `sent: 0`。线程仍为 BLOCKED，新 Lead 可从 `brief` 看到。

### N10 · P2 · `observe_timeout` 不通知 Lead

`tickObserveTimeouts` 只写事件（`cli/commands.js:440-445`），循环也不处理返回值（`cli/serve-loop.js:93`）；对比之下 `observe_drift` 会通知（`cli/commands.js:431-435`）。**实测**：线程变为 `BLOCKED:observe_timeout`，发送 0 次，队列为空。

### N11 · P2 · 失败的 evidence 看起来像就绪

`routeReply` 不看 exit（`cli/commands.js:135-137`），`foldEvent` 照样更新 `evidence_head` 和 `delivered_at`（`core/ledger.js:95,100`）。**实测**：`--exit 1` 的 evidence 让 Lead 收到 `T1 evidence ready (suite ran)`。真正的 `verify` 仍会独立跑命令，所以不会误判 VERIFIED，代价是多一轮无效验收。

### N12 · P2 · `serve.pid` 被复用

`serveAlive` 只检查 pid 是否存在（`cli/notify-queue.js:13-16`）。serve 异常退出留下 pid 文件、该 pid 又分给别的进程时，通知改为入队（`cli/commands.js:167-169`）。**实测**：pid 指向无关进程，CLI 报 `queued L1 (working)`，发送 0 次，队列剩 1 条。serve 重新启动后会继续处理队列。

### S1、S2 · 静态追踪，未复现

- **S1**：`tickObserveLaunch` 先占位再启动（`cli/commands.js:486-487`），失败只写 `console.error`（`:453-460`）。没有设 `observe_window_s` 时也不会超时（`:439`），线程会一直 OBSERVING 并挡住下游。「失败后不重试」由 `tests/observe.test.js:495-500` 固化；「因此永久 OBSERVING」是静态推断。
- **S2**：`sendOutcome` 在 exit 0 且解析失败时返回 `ok: true`（`cli/runtime.js:46-55`）。未确认真实 `hc` 会不会这样输出。

## 5. Already Tracked / Fixed

| 事项 | 状态 | 与本文的关系 |
|---|---|---|
| C2 approval-by-channel（`tmy05rm9u2b`） | 进行中，提交 `141a481` 未合入 | 见下 |
| C3：`noticeToLead` 直接发送失败后不入队（`cli/commands.js:165,171`） | `tmxzznowec9` 已标记，未修 | 不重复立项 |
| C3：`observe_timeout` 后来了新 evidence 仍显示 BLOCKED | 同上 | 与 N10 是两件事 |
| `hc ls` 失败时丢排队通知 | `216ca43` 已修 | 只覆盖队列，其余读者见 N5 |
| `observe` 幂等键被另一事件占用 | `f94afbd` 已修 | 只覆盖 observe，其余写入见 N7 |
| AGY compaction hook、`disable-model-invocation: true` path guard、`--owns` strictness | 按任务说明已排队，未查到单独线程 | 未审 |

**C2 会顺带修掉的两处**（把同一套脚本指向 `141a481` 实测）：
- **中文拒绝被当成批准**。`main` 的拒绝词只有英文（`core/ledger.js:6-7`）。实测对审批卡回复「不行，先别合」，事件带上了 `approval_of` 和正确的 `approved_head`，也就是记成了批准。C2 改为只认明确的批准词，「不行」「不同意」「先别合」「拒绝」「等一下」均不再算批准。在 C2 合入前，这个问题在 `main` 上仍然存在。
- **N1 的空 `--head` 入口**。C2 会在写 draft 前 exit 2。`decision` 入口仍会丢。

C2 上重跑后仍存在：N1（`decision`）、N2、N3、N5、N7、N8、N9、N10、N11、N12。N4 所在行 C2 只追加了批准说明，“Delivered” 仍在（静态对比）。C2 没有改 `scripts/observe.sh`，N6 不变。

## 6. 查过，不列为问题

- 缺 `cmd`/`head` 的 evidence、空白 body 会不会在 outbox 被拒：实测都会入库，与直写一致。
- 两个线程使用相同 draft 键：键含线程名，`tests/confine.test.js:235` 已覆盖。
- 伪造身份、symlink、hard link、超大文件：会被拒，`tests/confine.test.js:149` 已覆盖。它们被拒后同样无声，归入 N1。
- `ship` 不带 `--merge` 时只按 `HEAD~1..HEAD` 分级（`scripts/harness.sh:267-274`）：注释写明是设计。main 上连续提交多个 commit 时，前面的 critical 改动不会被分级，建议 C2 的负责人确认。

## 7. 修复表（按优先级）

测试名和 DST invariant 名都是提议，仓库里还没有。**`tests/dst.test.js`、`cli/confine.js`、`core/ledger.js` 在 critical 列表里（`.loomr/contract.json`），改到它们的修复需要人工确认才能 ship。**

| 顺序 | 修什么 | 最小补丁 | 能杀死该类 bug 的检查 |
|---|---|---|---|
| 1 | N1 | ① `executeReply` 的 outbox 分支在写 draft 前用 `OUTBOX_KINDS` 和 `makeEvent` 校验，不合格 exit 2。② `postOutboxes` 接住 `refused`：给对应线程写一条 system `progress`，含拒绝原因，再删文件 | DST `refused_draft_told_nobody`：每个被删的 draft，账本里必有它的事件或拒绝记录。`workerHand` 加入 `decision` 和空 `--head`；`BROKEN` 加一个丢弃 `refused` 的 outbox |
| 2 | N2 | 所有 `hc`/`rex` 调用走同一个带超时的入口，超时杀掉子进程并返回非 0。不要给 `spawnExec` 设全局超时，`verify` 会用它跑长命令 | DST `hung_runtime_stalls_the_loop`：`hc` 模拟增加「永不返回」，限定时间内 draft 必须入库 |
| 3 | N3 | ① 循环把每步最近的成功时间和错误写进 `telemetry`，`/api/health` 输出 `loops`，连续失败时 `ok: false`。② 单条 draft 失败时保留它，继续处理其他 draft | `serve` 测试 `health_red_when_a_loop_fails`；DST `one_bad_draft_blocks_another` |
| 4 | N5 | 「不知道」成为独立结果：`liveStatus`、`hcTerminals`、`queryHc` 返回 `{ok, list}`，坏 JSON 也算 `ok: false`。`ls`/`brief` 显示 `terminals unknown`；watchdog 归入 waiting | DST `silent_runtime_reported_offline`：`hc` 失败或吐坏 JSON 时，任何输出不得出现 offline，也不得撤 arm |
| 5 | N7 | `appendEvent` 命中旧键时比对 kind、body、evidence 等调用方字段：相同才算 dup，不同就报错；outbox 侧走 N1 的拒绝记录 | DST `key_reused_with_other_body`：同键不同内容必须报错或留下拒绝记录，且重试相同内容仍为 dup |
| 6 | N4 | `/api/reply` 返回 `notes`；`sent` 为 `null` 时前端显示 “Logged, not delivered” 和原因 | `web/smoke.js` 增加离线用例：`sent: null` 时页面不得出现 “Delivered” |
| 7 | N6 | 用 `git diff --name-only <merge-base>..<head>` 判断，基线由 observer 启动时传入（head 合入 main 后不能再现算 merge-base）；git 失败判 drift | `tests/observe-script.test.js` 增加两 commit 用例和 git 失败用例 |
| 8 | N8 | 把 `seen` 存入 `kv`，通知送出或入队之后再前移；接受重启后可能重复一次 | DST `crash_between_append_and_notice`：崩溃恢复后，每条 `blocked`/`evidence` 至少通知一次 |
| 9 | N10 | 超时事件写入后调用 `noticeToLead` | DST `observe_timeout_told_nobody` |
| 10 | S1 | 启动失败写一条 `BLOCKED` 或 system 记录；未设窗口时给默认窗口 | `tests/observe.test.js`：spawn 抛错后线程不得无声停在 OBSERVING |
| 11 | N11 | `routeReply` 在 exit 非 0 时写 `evidence RED (exit n)` | `tests/notify-queue.test.js`：非 0 exit 的通知不得含 “ready” |
| 12 | N12 | `serve.pid` 同时记录启动标识，`serveAlive` 核对；或改用持有中的锁 | `tests/notify-queue.test.js`：pid 属于无关进程时必须直接发送 |
| 13 | N9 | 先定产品取舍。若要补发：无 Lead 时保留，设数量和时间上限 | 改写现有 “offline target dropped” 测试，加上限用例 |
| 14 | S2 | 先确认 `hc send` 的输出约定，再把不可解析判为未知 | `sendOutcome` 单测：exit 0 且输出不可解析 |

**建议拆分**：1 和 3 一起做，都在 outbox 链路；2 和 4 一起做，都是 runtime 的答复语义。其余各自独立。

## 8. 复现

下面的脚本覆盖 N1、N2、N5、N7。在仓库根目录运行，只写临时目录。把它存为 `$TMPDIR/silent.js`，然后执行：

```sh
env -u FEED_FILE -u FEED_THREAD -u FEED_AUTHOR -u FEED_TERMINAL -u LOOMR_OUTBOX -u HC_TERMINAL_ID -u REX_BLOCK bun "$TMPDIR/silent.js"
```

在 `cb4b4a8` 上的真实输出：

```text
N1 0 {"drafts":0,"events":[]}
N2 {"drafts":1,"events":[]}
N5a 0 "1 threads · blocked 0 · live 0 · open 1\nT1 STALE app @W1 now goal\n"
N5b {"kicked":[],"escalated":["T1"],"disarmed":[],"waiting":[]}
N7 {"drafts":0,"events":["progress:first"]}
```

- `N1`：exit 0，draft 没了，事件也没有。
- `N2`：约 20 个周期后 draft 仍未入库。
- `N7`：两条 draft 都删了，只有第一条入账。

其余复现（N3、N4、N6、N8 至 N12）用一次性脚本跑过，脚本没有入库，条件和结果写在各条的「实测」里。引用的现有测试也跑过：`bun test tests/observe.test.js tests/notify-queue.test.js tests/bus-watchdog.test.js`，118 pass，0 fail。

<details>
<summary>silent.js</summary>

```js
import { mkdtempSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
const from = (p) => import(join(process.cwd(), p));
const { run } = await from("cli/feed.js"), { prepareOutbox, outboxRoot } = await from("cli/confine.js"), { readEvents } = await from("cli/ledger.js");
const { startLoops } = await from("cli/serve-loop.js"), { armWatchdog, tickWorkerWatchdog } = await from("cli/notify-queue.js");

async function rig() {
  const file = join(mkdtempSync(join(tmpdir(), "silent-")), "loomr.db"), env = { FEED_FILE: file }, hc = { mode: "ok" };
  const exec = async (cmd) => {
    if (hc.mode === "hang") return new Promise(() => {});
    if (cmd[1] !== "ls") return { code: 0, stdout: "{}", stderr: "" };
    const terminals = ["L1", "W1"].map((address) => ({ address, state: "live", status: "working", turn: 1 }));
    return hc.mode === "down" ? { code: 1, stdout: "", stderr: "down" } : { code: 0, stdout: hc.mode === "garbage" ? "not json" : JSON.stringify({ terminals }), stderr: "" };
  };
  const as = (who) => (...args) => run(args, { env: { ...env, ...who }, exec, stdin: () => "" });
  const lead = as({ FEED_AUTHOR: "lead", FEED_TERMINAL: "L1" });
  await lead("post", "--repo", "app", "--title", "goal", "--thread", "T1");
  await lead("dispatch", "T1", "--worker", "w", "--terminal", "W1", "--runtime", "hc", "--accept", "go");
  const box = prepareOutbox(outboxRoot(file), "t1", { thread: "T1", attempt: "launch", author: "w", repo: "app" });
  const worker = as({ FEED_AUTHOR: "w", FEED_THREAD: "T1", LOOMR_OUTBOX: box });
  const loops = () => startLoops({ file, env, exec, chat: { watch() {} }, notifyFlushMs: 50, nudgeEveryMs: 0, outlineFlushMs: 0, observeMs: 0, updateMs: 0 });
  const seen = () => ({ drafts: readdirSync(box).length, events: readEvents(file).slice(2).map((e) => e.kind + ":" + e.body) });
  return { file, env, exec, hc, lead, worker, loops, seen, arm: () => armWatchdog(file, { thread: "T1", repo: "app", terminal: "W1", eventId: readEvents(file)[1].id }) };
}
const after = async (r, ms = 1000) => { const l = r.loops(); await Bun.sleep(ms); l.stop(); return r.seen(); };

let r = await rig(), said = await r.worker("reply", "T1", "--kind", "decision", "use Y");
console.log("N1", said.code, JSON.stringify(await after(r)));
r = await rig(); r.arm(); r.hc.mode = "hang"; await r.worker("reply", "T1", "--kind", "progress", "x");
console.log("N2", JSON.stringify(await after(r)));
r = await rig(); r.hc.mode = "down"; said = await r.lead("ls");
console.log("N5a", said.code, JSON.stringify(said.out));
r = await rig(); r.arm(); r.hc.mode = "garbage";
console.log("N5b", JSON.stringify(await tickWorkerWatchdog(r)));
r = await rig();
await r.worker("reply", "T1", "--idempotency-key", "k1", "--kind", "progress", "first");
await r.worker("reply", "T1", "--idempotency-key", "k1", "--kind", "blocked", "--blocked-kind", "needs_input", "need you");
console.log("N7", JSON.stringify(await after(r)));
process.exit(0);
```

</details>
