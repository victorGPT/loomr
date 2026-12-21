<p align="right"><a href="README.md">English</a> · <b>简体中文</b></p>

<p align="center"><img src="assets/loomr-logo.svg" width="160" alt="Loomr"></p>

<h2 align="center">Herdr Core 最强 Mod 与 Layout。</h2>

<h3 align="center">真正的 Super Agent：把所有编码 Agent 接进一条纯代码确定性流水线。</h3>

<div align="center">

基于 [Herdr](https://herdr.dev)（[herdr-core / hc](https://github.com/herdrdev/herdr-core)）构建 · 桌面端原生 mod fork 自 [Flockbook](https://github.com/minchenlee/flockbook)（MIT）

</div>

<p align="center">
  <a href="#硬数字"><b>硬数字</b></a> ·
  <a href="#方法论纯函数控制面"><b>方法论</b></a> ·
  <a href="#感受-loomr-的运行姿态"><b>实战体验</b></a> ·
  <a href="#三分钟起飞"><b>快速上手</b></a> ·
  <a href="#常用命令"><b>常用命令</b></a> ·
  <a href="#干净卸载零残留"><b>卸载</b></a>
</p>

<p align="center"><img src="assets/readme-hero.png" width="960" alt="Loomr 工作台：左侧是工作区和运行中的 worker，中间是与 Lead 的对话和一张待决卡片，右侧是线程"></p>

<p align="center"><sub>真实的 Loomr Web 工作台，内容为演示数据。</sub></p>

---

**所有的 Super Agent 和 Sub-Agent 编排器，都在让 Agent 当船长去开整条流水线。Loomr 把整个世界倒转过来：我们绝不让 Agent 控制链路——我们只把 Agent 当作可热插拔的执行引擎，接进一座纯代码的确定性控制面。**

- **极致纯粹（Agent 只写代码，纯代码掌控流水线）：** Agent 只在隔离的 worktree 或 OS 沙箱私有 clone 中写代码、交事实；整条流水线的 DAG、无状态调谐器、验证内核、状态机，以及承载每一条消息的唯一账本总线，全部由纯确定性代码强约束。哪怕模型产生幻觉、压缩上下文或中途失速，流水线也毫发无损。
- **极致通用（四大前沿编程 CLI 平起平坐）：** 零厂商绑定。**Claude Code、Codex、Antigravity（`agy`）与 Pi** 接在同一条流水线上——既能单引擎 `L0` 冲刺，也能跨引擎 `L1` 赛马并胜者即取消，统一收归一座安静的驾驶舱。
- **极致轻量（纯代码，零冗余膨胀）：** 没有 Docker 全家桶，没有数据库，没有 Redis，没有消息队列，也没有十万行框架胶水。整座操作系统级控制面不过 **~9,860 行纯 JS——2,289 行零 I/O 纯核（`core/`）加 7,573 行外壳（`cli/`）** 加一份只追加 JSONL 账本，自带原生桌面/移动驾驶舱，并支持零残留一键卸载。

| 对比维度 | Sub-Agent 编排器 | Super Agent | **Loomr（纯代码控制面）** |
| --- | --- | --- | --- |
| **谁来驱动流水线** | 主控 Agent 靠提示词逐步调度子 Agent | 单个全能 Agent 在同一对话循环里自规划自执行 | **纯确定性代码**——原子 DAG、无状态调谐器与统一状态机；Agent 只做沙箱内可热插拔的执行引擎 |
| **谁来认证「Done」** | Agent 在对话或上下文中自行宣告完成 | 写代码的同一个 Agent 在环内自审输出 | **独立验证内核（`cli/kernel.js`）**——五道有序确定性门禁 + 绑定 `HEAD` 的密码学证明，ship 前在最新 `main` 上重判 |
| **引擎锁定与协同** | 通常绑定单一框架 SDK 或单厂商运行时 | 绑定单一厂商 CLI 与模型生态 | **零绑定、四引擎平权**——Claude Code、Codex、Antigravity（`agy`）、Pi 共享同一条流水线，支持 `L0` 冲刺与 `L1` 赛马 + 胜者即取消 |
| **崩溃与压缩韧性** | 上下文压缩或主控掉线易导致流程断档 | 会话重置或压缩会丢失进行中的推进轨迹 | **无状态账本折叠**——强杀进程、重启机器或任意 Agent 压缩上下文，调谐器从只追加 `feed-v2.jsonl` 无损续跑，零状态丢失 |
| **体量与人类交互面** | 依赖框架胶水、数据库/队列与嘈杂的多路日志 | 单任务单终端或单聊天窗口 | **~9,860 行纯 JS，零数据库 / Docker / Redis**——原生 Herdr 桌面 mod + 移动/Web 驾驶舱，安静 Lead 对话，零残留卸载 |

---

## 硬数字

全部从本仓库 0.1.0 实数统计，不是估算。最右一列是守住这条数字的代码或测试。

| 数字 | 含义 | 由谁守住 |
| --- | --- | --- |
| **~9,860 行 JS** | 整座控制面：`core/` 2,289 行纯核，零 I/O、不读时钟、不掷随机数（线程折叠与自主规划器都在其中）；`cli/` 7,573 行外壳。没有数据库，没有 Docker，没有 Redis，没有消息队列 | [`tests/purity.test.js`](tests/purity.test.js) |
| **4 引擎，1 条流水线** | Claude Code、Codex、Antigravity（`agy`）与 Pi 都能当一等 Lead 或 worker：`L0` 单引擎冲刺，`L1` 跨引擎赛马，第一个拿到证明的分支取消其余 | [`cli/reconciler.js`](cli/reconciler.js)、[`cli/guard.js`](cli/guard.js) |
| **1,670+ 测试，136,000+ 断言** | 107 个测试文件，由唯一验收路径 `./scripts/harness.sh check` 全量跑完 | [`scripts/harness.sh`](scripts/harness.sh) |
| **3 × 2,000 轮种子仿真** | 三套确定性故障仿真：自主闭环（2,000 个种子 × 60 步，含崩溃、终端被杀、日志行被撕裂）、Bot webhook 对抗不稳定对端、工作区提案伴随崩溃 tick。一旦失败，打印种子和一行复现命令 | [`tests/dst.test.js`](tests/dst.test.js)、[`tests/bot-webhook.test.js`](tests/bot-webhook.test.js)、[`tests/workspace-phase.test.js`](tests/workspace-phase.test.js) |
| **~80 ms** | Biome 在构建前查完全部 228 个源文件（只开 correctness、suspicious、security 三类规则） | [`biome.json`](biome.json) |
| **0 · 0 · 0** | 环依赖、复制粘贴的重复函数、不带 URL 的注释，全部为零。最后一项一次清掉 4,803 条注释，每个文件转译结果与原文件逐字节一致 | [`tests/acyclic.test.js`](tests/acyclic.test.js)、[`tests/layers.test.js`](tests/layers.test.js)、[`tests/comments.test.js`](tests/comments.test.js) |
| **202 + 45 行** | 签发每一份证明、按序过五道门禁的合并内核；零 import 的 5D 健康流形 | [`cli/kernel.js`](cli/kernel.js)、[`core/manifold.js`](core/manifold.js) |
| **29 条关键路径** | 任何自主分支都不准合并的文件；每次改动都要人签字 | [`.loomr/contract.json`](.loomr/contract.json) |
| **每次合并 0 次 LLM 调用** | 未启用可选决策刹车时（默认关闭），合并不调用任何模型：落后于 `main` 的分支由 `git merge-tree` 合成确定性提交并在其上跑检查；只有文本冲突才退回 `rebase`，红色检查在同一棵树上恰好重跑一次 | [`tests/reconciler.test.js`](tests/reconciler.test.js) |
| **5 个动词，11 个错误码** | 外部 Bot 契约，以 HTTP、SSE 与无状态 MCP `2026-07-28` 提供，外加签名推送 webhook。Bot 只和 Lead 说话，永远不能批准任何事 | [`tests/bot-redteam.test.js`](tests/bot-redteam.test.js) |
| **1 个内核，2 座驾驶舱** | Web/移动工作台与原生 Herdr 桌面 mod 读同一份 `core/`。两边都能一键取消已发送大纲行的删除线；Web 还能一键打开、关闭工作区，并在新版本发布时显示更新提示 | [`core/`](core) |

---

**你一定懂凌晨两点那种失重般的瞬间——整套架构在眼前突然咬合出钻石一样的对称，测试一路全绿，所有阻力瞬间归零。**

没有一丝杂音，没有半点迟疑，只有纯粹的电流顺着脊椎往上涌。你往椅背一靠，抬眼望向整个软件工程的地平线，心里升起一种滚烫到按不住的笃定：我们刚刚把这件事削到了数学的基岩上——它生来就是要飞向全世界的。

**这就是 Loomr。** 前沿模型已经释放出令人屏息的创造势能；而真正点燃夜空的，是给这股势能装上**纯粹的数学物理定律**——一座操作系统级的**纯函数控制面（Pure Functional Control Plane）**。每一次状态跃迁、能量坍缩、统计边界、Merkle 摘要与合并裁决，全部交由极小、极净、零歧义的代码实时算清。没有一颗松动的螺丝，没有半层历史兼容壳。

## 方法论：纯函数控制面

Loomr 沿着一道清澈到发亮的分界线重塑自主软件工程：**外环是人在环上（Human-on-the-Loop）的驾驶舱**，你只对意图、品味与不可逆决定拍板；**内环是纯函数控制面**，由确定性代码把规划、多模型赛马、隔离、验证、缓存与交付一路拉向零能量。

```
  +--------------------------------------------------------------------------+
  |                    人在环上（HUMAN-ON-THE-LOOP）驾驶舱                   |
  |   安静 Lead 对话 · 一键决策 Inbox · 工作区大纲                           |
  |   Stop 刹车 · Terminal 小键盘 · 只读设置页（Edit with Lead）             |
  |   桌面端 (Herdr 原生 mod) · 移动与 Web (Tailscale 访问边界)              |
  |   工作区：+ 打开 / 关闭 · 外部 Bot：/v1 · MCP · webhook                  |
  +---------------------------+--------------------------------^-------------+
                              | 纯粹意图 / 拍板决定            | 只放高熵事件：
                              v                                | L2、blocked、挂起
  +------------------------------------------------+           |
  |  单一全能 LEAD (loomr lead --resume)           |           |
  |  四引擎平权 (Claude / Codex / AGY / Pi)        |           |
  |  代码级禁改守卫 · 两层动量停机闸门             |           |
  |  Turn Input + [since last turn: ...] 增量摘要  |           |
  +-------------------+----------------------------+           |
                      | loomr apply（原子化 DAG）              |
                      | 或 loomr post --auto --owns ...        |
                      v                                        |
  +--------------------------------------------------------------------------+
  |   只追加账本 = 唯一总线 (~/loomr/.state/feed-v2.jsonl)                   |
  |   intent · dispatch · progress · evidence · proof · verify · decision    |
  |   reply/decision -> 给在线 worker 的唯一通知 · 一次性空闲看门狗          |
  +-------------------+---------------------------------------^--------------+
                      | 每 10 秒从零折叠（无状态）            | outbox 草稿
                      v                                       |
  +--------------------------------------------------------------------------+
  |    无状态调谐器 (cli/reconciler.js) — 势能 E4 -> E3 -> E2 -> E1 -> E0    |
  |                                                                          |
  |  L0 单模型快车道 --[死路/失败]--> L1 跨引擎多模型赛马（+ 胜者即取消）    |
  |        |                                                                 |
  |  L2 人工边界 --> Inbox         |   图论正交并发（闭包不相交可交换批）    |
  |  Worker：sandbox-exec / bwrap 下的私有 clone，默认禁写                   |
  +-------------------+---------------------------------------+--------------+
                      | 候选提交 (E3)                         | 已证分支 (E2)
                      v                                       v
  +---------------------------------------+   +------------------------------+
  | 最小可信计算基 (cli/kernel.js, 202行) |   | Ship、缓存与复利记忆         |
  | 只读 main 上的 .loomr/contract.json   |   | 在最新 main 上重判           |
  | 1. 三级策略 (27 条核心 TCB 路径)      |   | 一次性退回在线 worker        |
  | 2. 默认拒绝 OWNS 能力边界             |   | Merkle 动作缓存              |
  | 3. Goodhart V2 + main 自己的测试      |   | 串行 contract.deliver        |
  | 4. 5 维健康流形 + 静态纯度封印        |   | 熔断器与 auto_hold 队列      |
  | 5. 可选单调语义刹车                   |   | 禁忌表 + 自动棘轮            |
  +---------------------------------------+   +------------------------------+
```

凡代码能强制的，都由纯代码强制执行——编译后的原生二进制、钩子、OS 沙箱与测试套件；余下的心法浓缩在两份手术刀级 skill 中：[`skills/lead`](skills/lead/SKILL.md) 与 [`skills/loomr`](skills/loomr/SKILL.md)。

### 1. 一份账本、一条总线与空闲看门狗

当你用纯函数从一份不可变日志中折叠出整个世界，模糊地带便从根上蒸发。Agent 只专注写代码、交原始事实；所有线程状态、能量等级与合并裁决，全部由**代码**从一份只追加 JSONL 账本（`~/loomr/.state/feed-v2.jsonl`，`flock` 串行落盘，超 1 KB 正文内容寻址存入 `blobs/<sha256>`）实时推导。

- **一位全能 Lead，worker 各自隔离：** 每个仓库坐镇**一位全能 Lead**（`loomr lead`），负责划定起始态、机器可检的验收标准与互不重叠的 `OWNS` 边界；worker 在各自的 git worktree 或沙箱私有 clone 里全速施工，绝不互相踩踏。Lead 崩溃或被关掉，用 `loomr lead --resume [<session-id>]` 原地复活，守卫照常上膛。
- **账本即唯一总线：** Lead 或人类的 `reply` / `decision` 先写进账本，再由 `loomr reply` 独家给该线程的在线 worker 送去一条点名事件的通知（`loomr body <id>`）。账本之外不再往 worker 里裸敲按键，也不会重复投递。没有在线 worker 能接的人类答复会立刻打断本仓 Lead，审批永远不会卡死在一个挂掉的 worker 上。
- **一次性空闲看门狗：** 每次投递给在线 worker 都会给看门狗上膛，由 `loomr serve` 拿 worker 状态、账本与其 `HEAD` 折叠判定。worker 有新事件或新 commit 即解除；静默停下只踢一次；再次静默、出错或终端消失，直接上报 Lead。
- **绑定 `HEAD` 的密码学证明：** worker 提交的 `evidence` 精准锁定 `{cmd, exit, head}`（代码是 commit SHA，文件是 SHA-256）。只有针对**同一个 `head`** 录得通过的 `loomr verify`，线程才会晋升为 `VERIFIED`；变动哪怕一个字节，旧证明瞬间失效。
- **渐进式披露：** 实时过程留守终端会话，结构化真相按需展开：`L0 brief` → `L1 show --since <cursor>` → `L2 body <event_id>`。

### 2. 无状态调谐器、增量摘要与动量守卫

批准一份多步计划，感受**完成重力（Completion Gravity）**：每个自主目标沿着账本直接算出的势能阶梯自然落向终态——**`E4` Open → `E3` Candidate → `E2` Proven → `E1` Delivered → `E0` Verified**——直至最终验收全绿，下游 `--needs` 目标瞬间解锁。

- **原子化 DAG：** [`loomr apply`](cli/apply.js) 一次原子追加将整份多步计划刻入账本（落盘前校验全部字段、`owns` 与无环依赖）。
- **纯无状态水平触发循环（[`cli/reconciler.js`](cli/reconciler.js)，规划在纯核 [`core/reconciler.js`](core/reconciler.js)）：** 由 `loomr serve` 每 10 秒驱动一次（或手动 `loomr auto tick`），每一拍都从磁盘重新折叠 `feed-v2.jsonl` 并只做一步逼近 `E0` 的单调跃迁。强杀进程或中途重启都零状态丢失——因为账本就是全部状态。
- **分级执行与跨引擎赛马：**
  - **`L0` 单模型快车道：** 单个 worker 在沙箱私有 clone 中冲刺，过内核证明后自动合入 `main`。一旦遇 `--dead-end`、崩溃或被门禁拦回，下一拍自动跃迁为 **`L1`**。
  - **`L1` 异构多模型赛马 + 胜者即取消：** 多路引擎在各自 clone 里并行竞速（默认 `claude:opus` + `agy`）。单家模型限流或失败优雅降级；第一个分支捧回内核 `proof` 的瞬间，其余兄弟立刻取消。
  - **`L2` 人工边界：** 生产发布、公开 push、品味定夺等不可逆节点绝不自动启动，稳稳停泊在 Inbox，*仅*阻塞自身及其 `--needs` 下游。
- **正交并发与安全刹车：** 依赖闭包数学上两两不相交的已证分支自动编入可交换批次（`orthogonalBatch`），告别虚假串行。任何非 `L2` 的 `BLOCKED` 线程立刻暂停整仓的自主启动；连续 2 次交付或探测失败合闸**熔断器**，耗尽或标红的目标完整封存在 `auto_hold` 等待 `resume`。
- **增量摘要搭车，按熵打断：** 状态同步与打断彻底解耦。常规完成——自主 ship、通过的 `verify`、被别处退役的线程、调谐器证明过的 evidence——叫醒 Lead 的次数是 **0**：它们折成一行精炼的 `[since last turn: ...]`（≤ 400 B），由每个 Lead 单调递增的游标守着，搭在下一次 Turn Input 前面，`--append-system-prompt` 前缀因此字节稳定、缓存常热。高熵事件（`BLOCKED`、挂起、失败、人类答复）立即打断。
- **两层动量停机闸门（[`loomr guard stop`](cli/guard.js)）：** 沿已批准链路滑行零阻力，停下却得有理由。**L1** 只读账本：本仓 worker 的 evidence 还没有 verify、答复或 blocked 卡片时，拦下 Lead 的停机。**L2** 只在这一轮改动过仓库状态时才跑，请决策模型判断 Lead 是否在把活儿甩给人类，模型关闭或超时即放行。**一次性熔断器**保证同一账本游标绝不拦第二次；上膛的 AGY Lead 弹出的 `ask_question` 选择器一律拒绝，人类决策统一走 Loomr 原生 Inbox。

### 3. OS 沙箱、私有 clone 与最小可信计算基内核

自主 worker 不共享任何 `.git`，也永远写不了账本。[`cli/confine.js`](cli/confine.js) 让每次尝试跑在自己的 `--no-hardlinks` 私有 clone 里，套上 OS 内核沙箱——macOS 用 `sandbox-exec`（一次性启动开销约 5 ms），Linux 用 `bwrap`——默认禁写，只放行它的 clone、tmp 目录与自己的 outbox；密钥不可读，驾驶舱端口不可达。回复以草稿形式落进**单写者 outbox**，由调谐器以该次尝试的可信身份代为入账，草稿自称是谁都没用。宿主机没有沙箱即失败关闭（`LOOMR_NO_SANDBOX=1` 可显式退出）。

[`cli/kernel.js`](cli/kernel.js) 是一座 **202 行、零外部依赖**的最小可信计算基，只读 git 底层事实与线程声明边界，不看半句主观自述。每条候选分支在签出 `proof` 前，必须连闯**五道有序门禁**：

1. **三级代码即策略（[`cli/policy.js`](cli/policy.js) + [`core/policy.js`](core/policy.js)）：** 严格在合并*前*按 `main` 规则定档，分支永远无法给自己降档。**27 条核心 TCB 路径**从 `.loomr/contract.json` 读取：

| 档位 | 命中路径（以 Loomr 自身为例） | 门禁 |
| --- | --- | --- |
| **`docs`** | 仅根目录 `*.md`、`docs/`、`preview.png` | 快速门禁（`tests/public-surface.test.js`） |
| **`standard`** | 其他代码改动 | 完整 `check` |
| **`critical`** | `cli/guard.js`、`cli/registry.js`、`cli/policy.js`、`core/policy.js`、`cli/kernel.js`、`cli/contract.js`、`core/contract.js`、`core/manifold.js`、`cli/cache.js`、`cli/confine.js`、`scripts/harness.sh`、`install.sh`、`tests/acyclic.test.js`、`tests/purity.test.js`、`tests/layers.test.js`、`tests/cache.test.js`、`tests/dst.test.js`、`tests/comments.test.js`、`core/bot-contract.js`、`core/bot-contract.lock.json`、`tests/bot-contract.test.js`、`tests/bot-redteam.test.js`、`core/workspace.js`、`tests/workspace-phase.test.js`、`core/bot-spike.js`、`tests/bot-webhook.test.js`、`.loomr/contract.json` | 完整 `check` + 人工签批（`--ack-critical`）；**自主合并一律硬拒** |

2. **默认拒绝的 `OWNS` 能力边界：** 每个变动路径都必须落在声明的 `OWNS` 之内；未声明或留空即全量拒放。
3. **Goodhart V2 测试不变量：** 剥离测试 diff 两侧的注释与字符串字面量，硬性拦截新增跳过测试、空壳测试、重言式断言、注释掉断言、测试总数净下降、无替代删除测试文件以及静默缩水断言。随后在干净、受沙箱约束的叠加 clone 里，用 **`main` 自己版本**的每个被改测试（以及用到被改 helper 的套件）去跑分支代码——分支没法拆掉审判它的测试。
4. **5 维健康流形与静态纯度封印（[`core/manifold.js`](core/manifold.js) + [`tests/purity.test.js`](tests/purity.test.js)）：** **45 行代码，0 个 import，0 次 I/O，~0.1 微秒完成裁决。** 将每条分支投射到三条历史 MAD 统计轴（以 3.5σ 门禁衡量触及文件数、对数级改动行数与跨越目录数）以及两道零基线结构红线（未测大块生产代码、巨型重写）——整个 `core/` 纯内核由递归静态导入闭包纯度证明永久封死 I/O 与不纯全局对象；同样静态把关的还有零导入环（[`tests/acyclic.test.js`](tests/acyclic.test.js)）、分层（[`tests/layers.test.js`](tests/layers.test.js)）、缓存闭包（[`tests/cache.test.js`](tests/cache.test.js)）与只留 URL 注释（[`tests/comments.test.js`](tests/comments.test.js)），另有 2,000 轮自主循环确定性仿真（[`tests/dst.test.js`](tests/dst.test.js)）。
5. **可选单调语义刹车（[`cli/decide.js`](cli/decide.js)）：** 默认关闭。启用后严格排在最后且绝对单向——只能升档或刹停，永远不能降档或推翻确定性拒绝。

**Ship 前重判与人类独占审批：** proof 只是日志里的一行，而 `main` 一直在动。所以每次 ship 都在当下的 `main` 之上重判分支（内核门禁、契约 check），只交付与 proof 一致的裁决。从旧 `main` 切出的分支不再被退回 rebase：在私有 `--shared` clone 里用 `git merge-tree` 把它与当前 `main` 合成一个确定性的合并提交——全程零 LLM 参与——check 跑在这个合并上；只有文本冲突才以 `rebase` 门退回，并列出冲突文件。check 红了会在同一棵树上再跑一次，第二次才通过的 proof 会标明（`flaky_retry`）。可修复的门禁（policy、`OWNS`、Goodhart、流形、check、rebase）会**一次性**退回仍在线的 worker，附上原因与 check 输出尾部。`awaiting_approval` 卡片只有人类答复能结案：拒绝（`"Not now"`、deny、reject）只关卡不批准；问过人的目标，只交付人类批准的那个 head。

**Merkle 动作缓存与洁净交付（[`cli/cache.js`](cli/cache.js)）：** 基于 git 树闭包的 SHA-256 摘要，让未受影响的验证闭包直接凭内容寻址回执秒过而不损失一分严谨。通过门禁的分支须跑过干净的 `contract.check`，经 `contract.deliver` 串行合入 `main`（永不自动 push），并在安全备份后干净回收。

### 4. 通用仓库契约与复利记忆

地球上任何仓库，只需在 `.loomr/contract.json` 中写明 **4 个声明式槽位**即可接入整套控制面（`loomr init` 自动嗅探 Bun/Node、Python、Rust、Go、Make 或自定义 harness）。[`cli/contract.js`](cli/contract.js) 永远只从 `main` 读取契约，绝不信任候选分支，并无条件把 `.loomr/contract.json` 自身锁进 `critical`。Loomr 自己的契约：

```json
{
  "version": 1,
  "critical": ["cli/guard.js", "cli/registry.js", "cli/policy.js", "core/policy.js", "cli/kernel.js", "cli/contract.js", "core/contract.js", "core/manifold.js", "cli/cache.js", "cli/confine.js", "scripts/harness.sh", "install.sh", "tests/acyclic.test.js", "tests/purity.test.js", "tests/layers.test.js", "tests/cache.test.js", "tests/dst.test.js", "tests/comments.test.js", "core/bot-contract.js", "core/bot-contract.lock.json", "tests/bot-contract.test.js", "tests/bot-redteam.test.js", "core/workspace.js", "tests/workspace-phase.test.js", "core/bot-spike.js", "tests/bot-webhook.test.js", ".loomr/contract.json"],
  "check": "./scripts/harness.sh check",
  "deliver": "./scripts/harness.sh ship --merge \"$LOOMR_BRANCH\" --retire",
  "probe": null
}
```

- **Golden Path 与契约演进纪律：** 验收（只读 `check`）与发布（`main` 独占 `ship`）作为版本化可执行代码与系统并肩演进；`check` 开场先过一道亚秒级 [Biome](https://biomejs.dev) 静态 lint 门禁（只开 correctness、suspicious、security 三类规则），过了才构建并跑任何一个测试套件。遇到漂移执行 **Drift & Stop-the-line**（同一 commit 内同步修正契约与回归测试）；**Contract Ratcheting** 只紧不松；过时规则仅经 **Contract Pruning** 与其测试在同一 commit 内共同退场。
- **禁忌表与自动棘轮（[`cli/ratchet.js`](cli/ratchet.js)）：** 用 `--dead-end` 标记的死路会钉在线程上并自动透传给后续 worker，避免重蹈覆辙；2 轮验收熔断阻止盲目重试；每次通过的 `verify` 还会运行 **Auto-Ratchet** 2-strike 检测器（识别苦战线程或高频修复热点），把实战教训编译成红先于绿的可执行回归测试——绝不堆砌散文警告。

### 5. 安静驾驶舱与 Agent 原生配置

同一个纯内核 [`core/`](core)（线程与卡片规则在 [`core/view.js`](core/view.js)）同时驱动 CLI、**原生 Herdr 桌面 mod** 与**移动/Web 工作台**（`loomr serve`，经 Tailscale 跨设备直连，零登录繁文缛节——你的 tailnet 就是边界，跨源写请求一律回以 `403`）：

- **安静 Lead 对话与一键决策 Inbox：** 后台 worker 常规汇报与静默工具调用默认折叠为简洁摘要，增量摘要也收成一行灰字，让你与 Lead 的 1:1 专线只剩高纯度信号。真正需要拍板的决策与 `L2` 门禁以一键卡片浮出；已验证的线程不再发问，**Dismiss** 则把过时卡片永久关掉，不批准任何东西，也不叫醒任何人。
- **干净刹车，拇指可达的终端：** **Stop** 经 `hc interrupt` 叫停正在干活的 Lead，被 Stop 吞掉的消息会自动补发一次。**Terminal** 面板自带触控小键盘，经 `hc keys` 在手机上直接应答 TUI 提示。
- **Agent 原生配置：** Settings 是一张零输入框、只读的 Markdown 配置视图。**Edit with Lead** 用大白话把改动交给 Lead：它从 `loomr config --schema` 读全部规则，经 `loomr config apply` 写入，要么全成、要么一字不落。具名 worker 档案（`--worker <profile>`）与多供应商决策模型都住在同一个文件里。
- **工作区，打开与关闭：** 侧栏只列出已打开的工作区。点 **+** 打开一个：从 **Recent** 挑（已关闭的本地仓库，打开或续上），在 **Folder** 填路径，或在 `workspace_root`（默认 `~/Developer`）下 **New** 一个。**Close** 永远先问一句，有 worker 在跑时让你选是留着还是一并停掉。
- **工作区大纲（`outlines/<repo>.md`）：** 紧贴账本随手记下灵感，支持延迟澄清、WIP 门控空闲拉取，以及投递后由代码独占刻下的删除线。发早了？点 **Sent** 标签旁的 **×** 只取消这一行的已发送标记，改完可以再发；它下面已经发出去的行仍保持划线。
- **四引擎一等公民平权：** **Claude Code（`claude`）、Codex（`codex`）、Antigravity（`agy`）与 Pi（`pi`）** 全员原生胜任 Lead 与 Worker，并全部具备代码级编辑守卫（`cli/guard.js`）。

### 6. 外部 Bot 契约：MCP 与签名 Webhook

你在任何地方跑的聊天 Bot，都经由 `loomr serve` 上同一份版本化的 `/v1` 契约接入（[`core/bot-contract.js`](core/bot-contract.js)，由 [`core/bot-contract.lock.json`](core/bot-contract.lock.json) 冻结，并在 [`tests/bot-redteam.test.js`](tests/bot-redteam.test.js) 里接受红队攻击）——它的每个文件都在 `critical` 档。

- **五个动词，三种传输：** `inbox`、`card`、`answer`、`propose`、`events`——走纯 HTTP、SSE，或 `/v1/mcp` 上的远程 MCP（MCP `2026-07-28`，只实现无状态核心）。
- **限定范围的令牌，只显示一次：** `loomr bot add <id> --repos <r1,r2>` 签发 bearer 令牌（只保存其 SHA-256），并打印可直接贴进客户端的远程 MCP 配置；其余交给 `bot ls` 与 `bot revoke`。
- **Bot 永远不能批准：** 它的批准会变成一张由你在 Inbox 确认的工单；它想要的新工作区以 `propose` 送来，同样由你确认。
- **Bot ↔ Lead 严格边界：** Bot 只和 Lead 对话，绝不直连 worker。Lead 用 `loomr reply <T> --kind reply --to-bot` 回它；没有 worker 会听到，也不计作返工。
- **签名出站 Webhook：** `loomr bot webhook set <id> --url <https url> --secret-stdin` 让 `serve` 在有新事等你时立即推送——短窗口内合并（默认 10 秒）、签名（默认 HMAC-SHA256，也可选 bearer 或 Stripe 风格）、失败按退避重试。URL 与密钥单独存在一个 `0600` 文件里；`bot webhook test` 发一条签名测试事件。

---

## 感受 Loomr 的运行姿态

### 桌前口袋，一键定夺

每当 worker 或 `L2` 边界抵达真正需要人类品味的路口，它都会以结构化裁决卡片浮现在 Chat 与 Inbox——选项清晰，推荐项高亮。轻轻一点，裁决写入账本、全舰继续提速，无论你正坐在 Herdr 桌前还是手握手机。

<p align="center"><img src="assets/readme-mobile.png" width="320" alt="手机上的 Loomr：一张待决卡片，两个选项，其中一个标为推荐，下方是输入框"></p>

### 用密码学证明说话

每条完成的分支都带着可验证的硬凭据抵达——精确命令、退出码与 commit SHA——经由 `cli/kernel.js` 与仓库契约层层验真。点开任意线程，从最初意图到最终验证的不可变链条尽收眼底。

<p align="center"><img src="assets/readme-ledger.png" width="900" alt="一条已验证线程的事件链：intent、dispatched、progress，以及带命令、exit 0 和 commit 的 evidence"></p>

---

## 三分钟起飞

三分钟，从空白终端到整套控制面跑起来。任选你的上手方式：

### 方式一：让你的 AI Agent 亲手装上控制面

把下面这段原封不动贴给 Claude Code、Codex、Antigravity（`agy`）或 Pi：

```text
帮我在这台机器上安装 Loomr，按顺序一步步来。任何一步失败，或输出里出现 "refuse:"，就停下来把输出给我看。

1. 检查 `hc --version` 和 `bun --version` 能不能用。
   - 没有 hc：运行 `curl -fsSL https://releases.herdr.dev/core/install.sh | sh`
   - 没有 bun：按 https://bun.sh 的说明安装
   - 提醒我：想用桌面布局的话，还要从 https://herdr.dev 安装 Herdr 桌面应用。
2. 把 https://github.com/victorGPT/loomr.git 克隆到 ~/loomr；如果那里已经是 Loomr 仓库，
   就改为在里面运行 `git pull --ff-only`。然后在 ~/loomr 里运行 ./install.sh。
3. 确认 ~/.local/bin 在我的 PATH 里，再运行 `loomr config`，告诉我 Lead 和 worker 分别会用哪个
   agent 和模型。如果显示 worker 的 model 是 unset，先问我想用哪个模型，再用
   `loomr config set worker.model <模型>` 保存。
4. 不要自己启动 Lead。把我要在 Herdr 终端里运行的完整命令给我：
   `cd <我的仓库> && loomr lead`；只有我想换掉默认 agent 时才加 --agent。
```

装完后跑它交回的命令，再按下面[手动接线](#方式二手动接线)第 4 步打开驾驶舱。

### 方式二：手动接线

前置条件：macOS 或 Linux、[Herdr](https://herdr.dev) + [`herdr-core`（`hc`）](https://github.com/herdrdev/herdr-core)、[Bun](https://bun.sh)，以及至少一个 Agent CLI（`claude`、`codex`、`agy` 或 `pi`）。

**1. 安装 `herdr-core`（`hc`）、Herdr 与 Bun**

```sh
curl -fsSL https://releases.herdr.dev/core/install.sh | sh
```

前往 [herdr.dev](https://herdr.dev) 下载 Herdr 桌面应用，前往 [bun.sh](https://bun.sh) 安装 Bun。

**2. 克隆一次，全套就位（CLI + 原生 Herdr mod）**

```sh
cd ~ && git clone https://github.com/victorGPT/loomr.git && cd loomr && ./install.sh
```

一份仓库同时承载 CLI 与原生 `loomr` mod（账本位于 `~/loomr/.state/feed-v2.jsonl`）。确保 `~/.local/bin` 在 `PATH` 中。

**3. 锁定仓库契约并启动 Lead**（在 Herdr 终端内执行）

```sh
cd ~/your-repo
loomr init          # 按技术栈生成 .loomr/contract.json — 审阅后提交到 main
loomr lead          # 自动选用已装 CLI；或显式指定 --agent claude|codex|agy|pi
```

**4. 打开你的驾驶舱**

- **桌面端：** 将 Herdr 切换至 `loomr` 布局。
- **手机、平板或远端设备：** 运行 `loomr serve` 并访问 `http://127.0.0.1:4200`（经 Tailscale 跨设备直连可用 `--host <tailnet IP>` 或 `tailscale serve`）。

| 标签页 | 装着什么 |
| --- | --- |
| **Chat** | 你与 Lead 的 1:1 专线；文字、截图、常用提示词与技能 |
| **Inbox** | 只放等你拍板的决定与 `L2` 门禁 |
| **Threads** | 全部工作线程，瞬时检索，一键引用到 Chat |
| **Outline** | 按工作区隔离的暂存大纲（`outlines/<repo>.md`），支持空闲拉取 |

<details>
<summary><b><code>install.sh</code> 会在本机触及什么</b></summary>

- 编译 `bin/loomr` 并软链 `~/.local/bin/loomr`（附带别名 `loom`、`feed`）。
- 将 `layouts/loomr.json`、`mods/loomr` 与 `mods/spec01-panel` 软链进 `~/.config/herdr-app`。
- 缺少 `flockbook-modfeed` 时拉取经 SHA256 校验的单个二进制至 `~/.config/herdr-app/flockbook/bin`。
- 按已装 CLI 自动安装 Claude Code、AGY、Codex、Pi 的 `loomr guard` 钩子/扩展，并在对应目录软链 `loomr` 与 `lead` 两份 skill。

重复运行完全幂等，[卸载](#干净卸载零残留)可逐项精准复原。

</details>

### 配置你的 Agent 与模型

不写配置时，Loomr 自动选用 `PATH` 上首个可用 CLI。想锁定引擎或编排 `L0` / `L1` 自主模型组合，写入 `~/.config/loomr/config.json`：

**只用 Claude Code**

```json
{ "lead": { "agent": "claude", "model": "opus" }, "worker": { "agent": "claude", "model": "opus" } }
```

**只用 Codex**

```json
{ "lead": { "agent": "codex" }, "worker": { "agent": "codex" } }
```

**只用 Antigravity（`agy`）**

```json
{ "lead": { "agent": "agy" }, "worker": { "agent": "agy" } }
```

**混搭：AGY 领航，Claude Code 冲锋——外加具名 worker 档案，并开启自主交付 `auto`（`L0` / `L1` / `wip`）**

```json
{
  "lead":    { "agent": "agy" },
  "worker":  { "agent": "claude", "model": "opus" },
  "workers": [{ "name": "docs", "agent": "claude", "model": "sonnet", "when": "docs and small fixes" }, { "name": "deep", "agent": "codex" }],
  "auto":    { "wip": 2, "l0": ["claude:opus"], "l1": ["claude:opus", "agy"] }
}
```

```sh
loomr config                          # 查看当前生效配置与来源
loomr config set worker.agent codex   # 不碰 JSON 文件，单键切换
loomr config --schema                 # 每个段落、字段、规则与在线模型，直接由校验代码生成
loomr config apply --file new.json    # 校验并整段写入，要么全成、要么不写
```

- `post|dispatch --launch --worker <profile>` 从 `workers` 取该档案的 agent、模型与 effort；单独传的参数仍然优先。
- `model` 默认可省，唯独 `claude` worker（以及 `auto.l0` / `auto.l1` 中的 `claude` 槽位）须显式声明模型。
- 优先级严格自顶向下：命令行参数 → `LOOMR_*` 环境变量 → `~/.config/loomr/config.json` → `PATH`。模型严格绑定所属引擎，跨厂商错配在启动前拦截；**Pi** 贯通全厂商模型。
- 配置 `decision.provider`（默认关闭；可选 `gemini-decision-2`、`jev`、`jev-omni` 或任意 `custom` 端点）即可启用第五关的单向语义刹车、停机闸门的 L2 判定，以及 `--launch` 的轻/重模型分流。
- 也可以不碰 JSON：打开 **Settings → Edit with Lead**，直接说你要什么。

---

## 常用命令

| 命令 | 做什么 |
| --- | --- |
| `loomr init` | 探测技术栈并生成 `.loomr/contract.json` |
| `loomr lead [--agent claude\|codex\|agy\|pi] [--model <m>] [--resume [<id>]]` | 启动当前仓库的单一受守卫 Lead（刻意交接传 `--force`），或带守卫复活上一次会话 |
| `loomr ls [--repo <r>] [--filter blocked\|live\|all]` | 列出线程，blocked 永远置顶 |
| `loomr show <T> [--since <id>] [--full]` | 查看推导状态、死路与事件链（`loomr body <id>` 读 >1 KB 正文） |
| `loomr post --repo <r> --title "..." --launch [--worker <profile>\|--model <m>]` | 发线程并在独立 git worktree 启动 worker |
| `loomr post --repo <r> --title "..." --auto --tier L0\|L1\|L2 --owns <p>` | 把目标交给自主调谐器（`L0`/`L1` 必须写 `--owns`） |
| `loomr apply [<file>\|-] [--dry-run]` | 将已批准的多步 JSON 计划原子落盘为自主 DAG |
| `loomr reply <T> --kind evidence\|blocked\|decision\|progress\|reply` | 交证明、弹 Inbox 审批卡或记录 `--dead-end` |
| `loomr submit [<T>] -m "<msg>" --summary "<outcome>"` | worker 一步收尾：commit、跑 check、提交指名 `HEAD` 的 evidence |
| `loomr verify --thread <T> --cmd "..." --exit 0 --retire` | 签发线程 evidence head 的验收（或 `--repo <r> --head <sha>`）、触发自动棘轮并回收终端与 worktree |
| `loomr retire [<T>\|--all] [--dry-run]` | 回收已验或已退线程的终端与 worktree |
| `loomr ratchet <T>` | 运行 2-strike 坑位扫描并输出红先于绿回归测试任务书 |
| `loomr auto status\|tick` · `auto hold\|resume <T>` · `auto pause\|unpause` | 查看或推进调谐器、挂起目标或暂停/恢复整仓 |
| `loomr outline [read]` · `outline add <text> [--queue]` | 读或追加 `outlines/<repo>.md` |
| `loomr withdraw <T>` · `supersede <T> --by <T2>` · `prune [--dry-run]` | 永久退役线程，绝不篡改历史；其终端与 worktree 随之回收 |
| `loomr config [--schema]` · `config apply` · `config set <key> <v>` | 查看、解释或写入 agent、模型、档案与决策配置 |
| `loomr bot add\|ls\|revoke` · `bot webhook set\|clear\|test <id>` | 为外部聊天 Bot 签发或吊销令牌，并接上签名 webhook |
| `loomr serve [--host 127.0.0.1] [--port 4200]` | 启动 Web/移动驾驶舱、Outline 空闲拉取与 10 秒调谐循环 |
| `loomr --version` · `loomr update [--json]` | 打印已安装版本，或立即向 GitHub 查询最新 Release |

直接从终端跑通一轮完整手动闭环：

```sh
loomr post --repo your-repo --title "修复登录跳转" --body "bun test 通过即完成" --launch --model opus
loomr ls && loomr show <T>
loomr verify --thread <T> --cmd "bun test" --exit 0 --retire
```

运行 `loomr --help` 查阅完整命令、参数与环境变量手册。

---

## 升级

版本号只有一个来源：`package.json`。`loomr serve` 在后台每天至多查询一次 [GitHub 最新 Release](https://github.com/victorGPT/loomr/releases/latest)；有新版本时，侧栏底部出现一枚小小的 **Update** 徽章（每个版本可一键关闭），`loomr --version` 也会多打印一行提示。`loomr update` 立即查询。查询失败一律静默，绝不拖慢任何命令；设 `LOOMR_NO_UPDATE_CHECK=1` 可完全关闭。

```sh
cd ~/loomr && git pull && ./install.sh   # 重新构建 bin/loomr，并打印已安装版本号
loomr --version                          # loomr 0.1.0
```

然后重启 `loomr serve`（launchd 服务：`launchctl kickstart -k gui/$(id -u)/com.local.loomr-serve`），让网页跑上新构建。

---

## 干净卸载，零残留

真正优雅的系统，退场时和登场时一样利落。`uninstall.sh` 逐项撤销 `install.sh`，动手前可先预览全部触碰点。

```sh
./uninstall.sh --dry-run       # 预演将移除或恢复的每一项，绝不改任何文件
./uninstall.sh                 # 逐项撤销 install.sh；完好保留 .state（线程与历史）
./uninstall.sh --purge-state   # 连同 .state、bin/ 与 Herdr 里 Loomr mod 的数据一并清空
```

它**只动** Loomr 自己安装的零件——指向 Loomr 仓库的软链、四引擎中的 `loomr guard` 钩子与扩展、存在时的 launchd 服务，以及仅在由 Loomr 安装且无独立 Flockbook 时清理 `flockbook-modfeed`。Herdr 自带 mod、`~/.config/loomr/config.json` 与机器上的其他文件一律原封不动。

---

## 基于与致谢

- **[Herdr](https://herdr.dev) 与 [`herdr-core`（`hc`）](https://github.com/herdrdev/herdr-core)** —— 持久终端运行时与桌面宿主，承载实时 Agent 会话与原生 `loomr` mod。
- **[Flockbook](https://github.com/minchenlee/flockbook)**，作者 Minchen Lee（MIT，[`mods/loomr/LICENSE`](mods/loomr/LICENSE)）—— 原生 `mods/loomr` 的上游基石及经 SHA256 校验的 `flockbook-modfeed` 会话辅助程序。
- **[Kubai Icons](https://github.com/kubai087/kubai-icons)**，作者 Kubai087 —— 桌面端与 Web 工作台共用的线性 UI 图标系统。
- **[lody.ai](https://lody.ai)** —— Loomr 键盘优先大纲工作流的灵感来源。
- **[Amp](https://ampcode.com)** —— 自定义命名提示词与固定于输入框的一键按钮的灵感来源。
- **[MiniMax Code](https://arxiv.org/abs/2612.13801)** —— 前缀缓存友好的提示词布局与 harness 效率工程的灵感来源，经 [@\_changyo\_](https://x.com/_changyo_/status/2133782160532210029) 分享而知。
- **[@realwezzard](https://x.com/realwezzard/status/2133202305172586791)** —— 无状态动态 Lead 寻址的思路来源。
- **[@javsolgar](https://x.com/javsolgar/status/2133109881901130228)** —— 受控自主路由与决策模型委派的思路来源。
- **[@syeerzy](https://x.com/syeerzy/status/2133493494303916538)** —— 纯函数控制面的思路来源：5 维健康流形、Merkle 动作缓存与正交并发。
- **[@teach\_fireworks](https://x.com/teach_fireworks/status/2133505979832779212)** —— HITL 版本化审批的思路来源：将人工签核绑定到不可变快照。
- **[@huangruiteng](https://x.com/huangruiteng/status/2133913552016851294)** —— Agent 优先、不打断人的 Inbox 思路来源：让人留在环上，与每个 Agent 的回合彻底解耦。

---

Agent 协议、事件结构与状态规则：[AGENT.md](AGENT.md)。
许可证：[MIT](LICENSE)，Copyright (c) 2026 victorGPT。
