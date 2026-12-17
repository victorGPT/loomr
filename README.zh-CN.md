<p align="right"><a href="README.md">English</a> · <b>简体中文</b></p>

<p align="center"><img src="assets/loomr-logo.svg" width="160" alt="Loomr"></p>

<h2 align="center">Herdr Core 最强 Mod 与 Layout。</h2>

<h3 align="center">别再给编码 Agent 当保姆了。把它们关进操作系统级控制面——单一 Lead、隔离 worker、200 行零依赖验证内核，以及每一份证明的不可变账本。</h3>

<div align="center">

基于 [Herdr](https://herdr.dev)（[herdr-core / hc](https://github.com/herdrdev/herdr-core)）构建 · 桌面端原生 mod fork 自 [Flockbook](https://github.com/minchenlee/flockbook)（MIT）

</div>

<p align="center">
  <a href="#方法论面向编码-agent-的操作系统级控制面"><b>方法论</b></a> ·
  <a href="#看看-loomr-怎么干活"><b>实战效果</b></a> ·
  <a href="#三分钟上手"><b>快速上手</b></a> ·
  <a href="#常用命令"><b>常用命令</b></a> ·
  <a href="#干净卸载零残留"><b>卸载</b></a>
</p>

<p align="center"><img src="assets/readme-hero.png" width="960" alt="Loomr 工作台：左侧是工作区和运行中的 worker，中间是与 Lead 的对话和一张待决卡片，右侧是线程"></p>

<p align="center"><sub>真实的 Loomr Web 工作台，内容为演示数据。</sub></p>

---

**你引入 AI 编码 Agent，不是为了把自己降级成它们的专职秘书。**

跑一个编码 Agent 只是杂技。同时跑五个，你立刻沦为一台在熵增里挣扎的人形 `cron` 调度器：

- **滚屏肉搏：** worker 进度回报、`<hc>` 通知和工具调用洪流地毯式轰炸协调窗口，真正需要你动脑拍板的那一条早被冲进三屏之外的垃圾堆。
- **自证清白的「已完成」：** worker 喜气洋洋地宣告 *「测试全过！」*——就在它悄悄给挂掉的用例贴上 `.skip`、掏空一条断言、或者顺手改了越权文件之后。
- **计划中途的伪确认：** 你明明签批了四步计划，转身去倒杯咖啡，一小时后回来看到的却是 *「第 1 步完成了，请问要不要继续第 2 步？」*
- **提示词剧场：** 每次踩坑都往两千行 `AGENTS.md` 里再塞一段歇斯底里的 *「请务必千万不要弄坏 X」*，再把一个前沿模型拆成 PM / 前端 / 后端三个假角色演戏——上下文碎了一地，边界一条没守住。

**提示词只是礼貌的建议。代码才是法律。**

Loomr 不是提示词合集，不是套壳聊天框，更不是又一个多 Agent 马戏团。它是面向自主软件工程的**确定性控制面**：Agent 只产出原始代码与事实；**唯有代码**掌控每一次状态跃迁、能量衰减、能力边界、测试不变量与合并裁决。

| 破碎的现状 | Loomr 控制面 |
| --- | --- |
| 守着五个终端标签页来回切屏当人形调度器 | 无状态 Kubernetes 风格调谐器（`cli/reconciler.js`），每 10 秒自动推进 |
| Agent 凭感觉口头宣称「已完成」 | 绑定 `HEAD` 的硬核证明 + 200 行零依赖独立验证内核（`cli/kernel.js`） |
| 假 PM / 前端 / 后端角色扮演割裂上下文 | 一仓一全能 Lead（`loomr lead`），每个 worker 独占隔离 git worktree |
| 计划跑到一半停下问 *「要不要继续第 3 步？」* | 原子化声明式 DAG（`loomr apply`）+ 停机守卫（`cli/guard.js`） |
| Agent 偷偷 `.skip`、写永真断言或删测试糊弄 CI | Goodhart V2 diff 数学不变量 + 默认拒绝 `OWNS` + `main` 上的 `.loomr/contract.json` |
| 两千行没人看的 Markdown 复盘散文 | `--dead-end` 禁忌表 + 自动棘轮（`cli/ratchet.js`）红先于绿回归测试 |

---

## 方法论：面向编码 Agent 的操作系统级控制面

Loomr 用一条硬断层劈开 AI 软件工程：**外环的人在环上（Human-on-the-Loop）交互面**让你只按例外指挥一个 Lead；**内环的自主控制面**由确定性代码——绝不由 LLM 的自我汇报——把规划、多模型赛马、独立验证与串行交付一路压到零能量。

```
  +----------------------------------------------------------------------------+
  |                    人在环上（HUMAN-ON-THE-LOOP）交互面                     |
  |     大纲 (outlines/<repo>.md) · 安静 Lead 对话 · 一键安灯 Inbox 审批       |
  |           桌面端 (Herdr 原生 mod)   ·   手机与 Web (loomr serve)           |
  +--------------------------+------------------------------^------------------+
                             | 原始意图 / 拍板决定          | L2 与 blocked 卡片
                             v                              |
  +----------------------------------------------+          |
  |  单一全能 LEAD (loomr lead)                  |          |
  |  全引擎守卫 (Claude / AGY / Codex / Pi):     |          |
  |  禁改业务代码 · 禁发计划中途伪确认           |          |
  +---------------+------------------------------+          |
                  | loomr apply（原子化 DAG）               |
                  | 或 loomr post --auto --owns ...         |
                  v                                         |
  +----------------------------------------------------------------------------+
  |          只追加事件溯源账本 (~/loomr/.state/feed-v2.jsonl)                 |
  |    intent · dispatch · progress · evidence · dead-end · proof · verify     |
  +---------------+-----------------------------------------^------------------+
                  | 每 10 秒折叠一次（无状态）              | 不可变事实
                  v                                         |
  +----------------------------------------------------------------------------+
  |      水平触发调谐器 (cli/reconciler.js) — 能量 E4 -> E3 -> E2 -> E1 -> E0  |
  |                                                                            |
  |  L0 单模型快车道 --[死路/失败]--> L1 异构多模型赛马（+ 胜者取消其余）      |
  |        |                                                                   |
  |  L2 不可逆边界 --> 停泊进安灯 Inbox（绝不阻塞无关的 L0/L1 夜间自主任务）   |
  +---------------+-----------------------------------------+------------------+
                  | 候选提交 (E3)                           | 已证分支 (E2)
                  v                                         v
  +--------------------------------------+   +---------------------------------+
  | 最小可信计算基 (cli/kernel.js, 200行)|   | 串行合并队列与复利记忆          |
  | 只读 main 上的 .loomr/contract.json  |   | contract.deliver（永不 push）   |
  | 1. 三级策略 (docs/standard/critical) |   | 可选 contract.probe (E1 -> E0)  |
  | 2. 默认拒绝 OWNS 能力边界            |   | 2 连败熔断器 & auto_hold 队列   |
  | 3. Goodhart V2 测试 diff 数学不变量  |   | --dead-end 禁忌表 + 自动棘轮    |
  | 4. 可选单调语义刹车                  |   +---------------------------------+
  | + 干净 worktree 运行 contract.check  |
  +--------------------------------------+
```

七条不可妥协的铁律驱动整台机器。凡代码能强制执行的，已经写死在本仓库的二进制与钩子里；余下规则收敛在两份手术刀级 skill 中：[`skills/lead`](skills/lead/SKILL.md) 与 [`skills/loomr`](skills/loomr/SKILL.md)。

### 1. 代码即唯一事实源：永远不信 LLM 的自我汇报

Loomr 里没有任何 Agent 有权把状态位翻成 `DONE`、`VERIFIED`、`SENT` 或 `PAUSED`。Agent 只吐出原始事实与代码制品；所有线程状态、大纲删除线、能量等级与合并裁决，全部由确定性代码从同一份只追加 JSONL 账本（`~/loomr/.state/feed-v2.jsonl`，`flock` 串行落盘，超 1 KB 正文自动内容寻址存入 `blobs/<sha256>`）实时推导并强执。

- **任务式指挥，彻底告别角色扮演马戏团：** 把一个前沿模型切碎去演 PM、前端、后端，纯粹是在给上下文做额叶切除。每个仓库只允许**一个全能 Lead**（已有在线 Lead 时 `loomr lead` 直接拒启，除非显式 `--force`）。Lead 只定义起始态、机器可检验验收标准以及互不重叠的 `OWNS` / `MUST NOT TOUCH` 边界；worker 在独立 git worktree 中全权施工。紧耦合改动留在单个 worker 内或用 `--needs` 串行——并行是解耦换来的，不是盲目乱撒的。
- **证明死绑 `HEAD`：** worker 上交的 `evidence` 必须写死 `{cmd, exit, head}`（代码是 git commit SHA，文件是 SHA-256）。只有针对**同一个 `head`** 记录了通过的 `loomr verify`，线程才会变为 `VERIFIED`。多改一个字节，旧证明立刻作废。
- **Chat 是对讲机，Thread 是账本：** 原始对话隔离在终端会话里作冷存档，被枪毙的草稿绝不会污染下游 worker。Agent 按**渐进式披露（Progressive Disclosure）**只读所需深度：`L0 brief` → `L1 show --since <cursor>` → `L2 body <event_id>`。

### 2. 完成重力（`E4 → E0`）与激活能反转

批准一份多步计划，授权的是把任务一路推到**终态（Terminal State）**——最终验收全绿——不是做完第一步就停下来问你能不能喘下一口气。

每个自主目标沿着账本直接算出的确定性势能阶梯向下坍缩（[`cli/reconciler.js`](cli/reconciler.js) 中的 `energyOf`）：

| 能量 | 状态 | 精确含义 |
| --- | --- | --- |
| **`E4`** | Open | 排队或施工中，尚无通过的候选 commit |
| **`E3`** | Candidate | worker 已交 `--exit 0` 证据，等待内核证明与 `check` |
| **`E2`** | Proven | 独立内核已签发绑定 `head` 的 `proof`，进入串行合并队列 |
| **`E1`** | Delivered | 已通过 `contract.deliver` 合入 `main`，等待可选 `contract.probe` |
| **`E0`** | Verified | 验收确认，胜出 worktree 回收，下游 `--needs` 目标瞬间解锁 |

- **原子化声明式流水线（`loomr apply`）：** 一条命令、一次原子追加，将整份已批准 DAG 计划全量物化为自主目标（[`cli/apply.js`](cli/apply.js)）。全成或全拒：未知字段、`L0`/`L1` 漏写 `owns`、重复 ID、悬空依赖或依赖环，在写入任何一个字节前整单打回（`--dry-run` 预检并打印拓扑序）。

```sh
loomr apply --dry-run <<'EOF'
{
  "repo": "app",
  "steps": [
    { "id": "schema", "title": "Add token table", "tier": "L0", "owns": ["src/db/"], "needs": [] },
    { "id": "auth",   "title": "Wire token middleware", "tier": "L1", "owns": ["src/auth/", "tests/auth.test.js"], "needs": ["schema"] },
    { "id": "deploy", "title": "Roll out to production", "tier": "L2", "owns": [], "needs": ["auth"] }
  ]
}
EOF
```

- **激活能反转与停机守卫（[`cli/guard.js`](cli/guard.js)）：** 沿已批准计划向前推进的激活能为 **0**；停下来必须给出真实异常。只要仓库里还有未阻塞的 `E > 0` 目标在动，`loomr guard stop` 就会正面截杀试图以*「要不要继续第 3 步？」*、*「准备好进下一阶段了吗？」*摸鱼停机的 Lead，并截杀在原始对话里空口让人拍板却不发 Inbox `blocked` 卡片的偷懒行为。
- **四引擎硬隔离：** `loomr guard` 在**全部四个引擎**上硬禁 Lead 改业务代码（同时封杀文件编辑工具以及 shell 重定向、`tee`、`sed -i`、`apply_patch`），强制 Agent 间 `hc send` 带上 `<hc>` / `<loomr>` 信封，并在 `compact` 或 `clear` 后自动重载 L0 `brief`。

### 3. 水平触发调谐器（`cli/reconciler.js`）

编排器就不该在内存里藏任何脆弱状态。[`cli/reconciler.js`](cli/reconciler.js) 是面向编码 Agent 的 Kubernetes：纯无状态控制循环，`loomr serve` 每 10 秒 tick 一次（也可手动 `loomr auto tick`）。每次 tick 抢占 `reconcile.lock`、从零折叠 `feed-v2.jsonl`、核对在线终端，然后只执行一步把目标推向 `E0` 的单调动作。强杀进程、重启电脑、合并到一半断电——内存零状态丢失，下一次 tick 从账本的精确位置无缝接管。

| 档位 | 执行引擎 | 自主合并行为 |
| --- | --- | --- |
| **`L0`** | **单模型快车道：** 单个 worker 冲锋（默认 `claude:opus`） | 内核证明且 `check` 通过后自动合入 `main` |
| **`L1`** | **异构多模型组合赛马：** 多路模型在隔离 worktree 并行竞速（默认 `claude:opus` + `agy`） | 最先拿证的分支胜出合并，其余兄弟当场斩杀 |
| **`L2`** | **不可逆边界：** 生产部署、公开 push、视觉/品味拍板 | **绝不自动启动。** 安静停泊在安灯 Inbox；*只*卡自己和显式 `--needs` 它的目标 |

三条硬核机械韧性法则，让整夜无人值守交付真正稳如磐石：

1. **熵相变（Entropy Phase Transition，`L0 → L1`）：** 只要某个 `L0` 目标撞上 `--dead-end`、崩溃或被门禁打回，调谐器下一次启动会自动将其升档为 `L1` 异构多模型赛马——不叫醒你，直接冲出单模型的局部最优陷阱。
2. **部分失败优雅降级：** 在 `L1` 赛马中，就算某家供应商宕机、限流、启动失败或没过门禁，只要还有哪怕一个兄弟 attempt 活着，目标就不死，幸存者照样冲线。
3. **胜者即取消（Cancel-on-Win）：** 一旦某个分支拿到内核 `proof`，`cancelSiblings` 毫秒级关闭所有其余兄弟终端并写下 `attempt_cancel`——绝不多烧一个废 token。

在 `~/.config/loomr/config.json` 中调节并发上限（`wip`）与各档模型组合：

```json
{
  "auto": {
    "wip": 2,
    "l0": ["claude:opus"],
    "l1": ["claude:opus", "agy"]
  }
}
```

### 4. 最小可信计算基（Minimal TCB）：挡在自主代码与 `main` 之间的 200 行防线

绝不让 worker 自己给自己批卷子。[`cli/kernel.js`](cli/kernel.js) 是一个刻意压到极致的 **200 行、零外部依赖**可信计算基（TCB）。它只认 git（强制带上 `--literal-pathspecs`、`--no-ext-diff`、`--no-textconv`、`--no-renames`，彻底封死用 `.gitattributes` 或重命名藏匿改动的歪路）与线程声明的边界——worker 嘴里吹得再天花乱坠，内核一个字不信。

任何候选分支拿到 `proof` 之前，必须连闯四道鬼门关：

1. **三级代码即策略（[`cli/policy.js`](cli/policy.js) + [`cli/kernel.js`](cli/kernel.js)）：** 严格在合并*前*按 `main` 上的规则定档，候选分支休想替自己降档：

| 档位 | 命中路径（以 Loomr 自身为例） | 门禁 |
| --- | --- | --- |
| **`docs`** | 仅根目录 `*.md`、`docs/` 或 `preview.png` | 快速门禁（`tests/public-surface.test.js`） |
| **`standard`** | 其他代码改动 | 完整 `check` |
| **`critical`** | `cli/guard.js`、`cli/policy.js`、`cli/kernel.js`、`cli/contract.js`、`cli/manifold.js`、`cli/cache.js`、`scripts/harness.sh`、`install.sh`、`.loomr/contract.json` | 完整 `check` + 人工签批（`--ack-critical`）；**自主合并一律硬拒** |

2. **默认拒绝（Fail-Closed）的 `OWNS` 能力边界：** 每一个改动文件都必须落在 `--owns`（或 intent 正文的 `OWNS:` 列表）之内。漏写或留空 `OWNS`？默认拒绝全部文件，一个不放。
3. **Goodhart V2 数学不变量（`checkGoodhart`）：** 剥离测试 diff 两侧的全部注释与字符串字面量，专杀 AI 糊弄 CI 的全部老伎俩：
   - 新增跳过测试（`.skip`、`.todo`、`xtest`/`xit`/`xdescribe`、`skipIf(true)`、`if(false)`），
   - 空壳测试体（`test("", () => {})`），
   - 永不失败的重言式断言（`expect(x).toBe(x)`、`expect(true).toBeTruthy()`、`assert(true)` 等），
   - 注释掉断言（有效断言减少且注释里冒出断言），
   - 整个 diff 内测试总数净下降（跨文件重构搬测试免费，删测试直接枪毙），
   - 删除测试文件却没有替代测试，
   - 没加新测试却凭空少了 2 条及以上断言。
4. **可选单调语义刹车（[`cli/decide.js`](cli/decide.js)）：** 默认关闭。配置 `decision.provider`（如 `gemini-decision-2`）后在最后一道关口审视改动路径、diff stat、标题与 `OWNS`。严格单向：只能把 `standard` 升成 `critical`（`policy.js`）或把过关分支踩刹成 `hold`（`kernel.js`），绝不能降档或赦免确定性失败。任何超时或报错自动回退到确定性底线。

内核签字后，调谐器还会验明候选 worktree 精确停在 `proof.head` 且工作区一尘不染（`git status --porcelain == ""`），摘掉环境变量里的 `FEED_FILE` 再实跑 `contract.check`，全绿才落盘 `proof`。

- **串行合并队列（硬编码永不自动 push）：** 持证分支经 `contract.deliver` 排队串行合入 `main`（在 `serve` 下由独立会话 `handoffShip` 接管，哪怕 Loomr 自己交付自己并重启 `serve` 也绝不自杀中断）。无论是 `loomr init` 的默认合并命令还是 Loomr 自己的交付脚本，永远不自动 `push` 到远端。
- **2 连败熔断器与 `auto_hold` 死信队列（DLQ）：** 任何非 L2 的 `BLOCKED` 线程一秒拉响整仓安灯绳。连续 2 次交付或探测失败立刻触发仓库级**熔断器**（`loomr auto unpause --repo <r>` 复位）。弹尽粮绝或 `RED` 的目标落入 **`auto_hold` 死信队列**并通知 Lead，worktree 与账本现场完整封存，排查完毕再 `loomr auto resume <T>`。

### 5. 通用仓库契约（`.loomr/contract.json` 与 Golden Path）

零历史包袱，零兼容壳。地球上任何代码库只需在 `.loomr/contract.json`（`version: 1`）里填好 **4 个槽位**，即可接入整套验证内核与自主交付引擎。跑一下 `loomr init`，自动探测你的技术栈（`scripts/harness.sh`、Bun/pnpm/yarn/npm `package.json`、Python `pytest`/`uv`/`poetry`、Rust `Cargo.toml`、Go `go.mod` 或 `Makefile`）：

```json
{
  "version": 1,
  "critical": ["cli/guard.js", "cli/policy.js", "cli/kernel.js", "cli/contract.js", "cli/manifold.js", "cli/cache.js", "scripts/harness.sh", "install.sh", ".loomr/contract.json"],
  "check": "./scripts/harness.sh check",
  "deliver": "./scripts/harness.sh ship --merge \"$LOOMR_BRANCH\" --retire",
  "probe": null
}
```

- **不可篡改的裁判：** [`cli/contract.js`](cli/contract.js) 只通过 `git cat-file blob` 从 `main` 读 `.loomr/contract.json`——候选分支里的副本看都不看一眼——并无条件把 `.loomr/contract.json` 自身焊死在 `critical` 列表里。哪个分支敢动自己的裁判，内核当场毙掉。
- **Golden Path 与漂移停线：** 验收和发布就是与代码一同版本管理的可执行契约。在 Loomr 本身，`scripts/harness.sh` 就是唯一 **Golden Path**：

| 契约 | 铁律 |
| --- | --- |
| **`check`** | 任意检出或 worktree 都能跑的只读验收（构建全部写入临时目录，敢改工作区直接 `RED`）；worker 交的唯一硬证据 |
| **`ship`** | 死守 `main` 主检出收尾：策略定档 → 安装 → 重启 → 线上页面 SHA-1 逐字节验真；`--merge <branch>`、`--retire`、`--ack-critical`、`--push` 全需显式授权 |
| **`GREEN` / `RED`** | `GREEN` 钉死它所证明的精确 commit；`RED` 在第一处违约瞬间停线，报出阶段与完整日志 |

契约一旦漂移，立刻执行 **Drift & Stop-the-line（漂移即停线）**：响亮报错，在一个 commit 内把契约和回归测试一并修好重跑，绝不绕闸。过时规则只准走 **Contract Pruning（契约剪枝）**（同一 commit 内同步移除规则与测试）。

### 6. 复利式记忆：把每一次踩坑编译成代码免疫力

Markdown 事故报告合进去那天就开始发霉。Loomr 把每一次血泪教训锻造成永久的机器免疫力：

- **禁忌表（Tabu List / 负信息素）：** 走不通的死胡同直接用 `loomr reply <T> --dead-end "<tried X; failed because Y>"` 钉在线程上（`--kind reply` 禁用）。`loomr show` 把全部死路顶在最上方，`--launch` 自动把最近 5 条硬塞进下一个 worker 的开场提示词——绝不让第二个 Agent 再花五万 token 往同一堵南墙上撞。
- **2 轮验收熔断：** 同一线程连挂两轮验收立刻掐断盲目重派——Lead 必须在 `decision` 里修正验收标准或边界，否则直接发起 `blocked`。
- **契约棘轮（Contract Ratcheting）与自动棘轮（[`cli/ratchet.js`](cli/ratchet.js)）：** 每次通过的 `loomr verify` 自动触发确定性 **2-strike 检测器**：
  - *Strike 1（单线程挣扎）：* 踩过 `--dead-end`、交过 ≥2 个不同 worker 证据 commit，或交完证据被 Lead 驳回 ≥2 次。
  - *Strike 2（反复发炎的热点文件）：* 线程触及的任何生产文件，在 14 天内被 `fix` / `hotfix` / `revert` 提交或修复线程连修 ≥3 次。
  - 触发即刻告警，`loomr ratchet <T>` 吐出铁证和一份手术刀级 worker 任务书，只有一条死命令：**只许写可执行回归测试或 lint 规则——严禁往 `AGENT.md` 或 `SKILL.md` 灌散文警告——并且必须证明红先于绿（red-before-green）。**

### 7. 人在环上（Human-on-the-Loop）交互面与四引擎平权

把脏活全交给控制面，只在真正需要人类品味和不可逆拍板的关口出手——而且不管这季度哪家前沿模型称王，随时无痛切换：

- **工作区大纲（`outlines/<repo>.md`）：** 紧贴账本存放的纯 Markdown（元数据安静藏在行尾 `<!-- loomr:{...} -->` 注释里）。
  - *延迟澄清（Lazy Clarification）：* 零散想法先躺着，绝不贸然惊动 worker；送达 Lead 时强令其先勘察真实代码库、复述目标/范围/完成标准，等你点头才开工。
  - *代码独占的 WORM 删除线：* 唯有投递代码（[`cli/outline.js`](cli/outline.js)）能刻下 `promoted` 墓碑；前端保存永远无法伪造、擦除或篡改已发送行（仍可整行删除）。
  - *WIP 门控空闲拉取：* 仅当目标仓库 0 条 `BLOCKED`、0 个忙碌 worker 且 Lead 空闲时，`loomr serve` 才放下一条排队项进场。
- **安静的 Lead 对话（Quiet Lead Chat）：** 默认把后台 worker 碎碎念、`<hc>` / `<loomr>` 通知和静默工具调用碾成可展开的小标签（`2 notes · 4 quiet tool calls`），Herdr 桌面端与 Web 工作台全系默认开启。
- **一键安灯审批 + `/` 技能模糊补全：** 坐在桌前用 Herdr，走在路上掏手机（`loomr serve` + Tailscale，零登录废话、tailnet 即访问边界、跨源写请求一律吃 `403`），点一下就拍板 `blocked` 与 `L2` 卡片；输入框里敲 `/` 瞬间模糊补全当前仓库的全部本地 skill 与斜杠命令。
- **零厂商绑定——四引擎一等公民平权：** **Claude Code（`claude`）、AGY（`agy`）、Codex（`codex`）与 Pi（`pi`）** 全员原生胜任 Lead 与 Worker，而且全部落有真实代码级守卫（Claude 钩子 + `--disallowedTools`、AGY 钩子 + `--settings`、Codex `--no-daemon` + `PreToolUse` 钩子、Pi `--exclude-tools` + 托管式 `loomr-guard.ts` 扩展）。

---

## 看看 Loomr 怎么干活

### 1. 一个 Lead，隔离 worker，零文件互踩

别再祈祷两个并行终端别把同一个文件改炸。把战役交给一个 Lead，它劈好清晰边界，把 Claude Code、AGY、Codex 或 Pi 分别放进独立 git worktree——并行施工从不共享同一份检出。

左侧栏一眼看穿全部工作区、Lead 与在线 worker。一片绿灯全不用管，只需盯住唯一亮起红色 `!` 等你拍板的那一个。

### 2. 安静 Lead 对话——干掉滚屏洪水

拿裸 `hc`（`herdr-core`）搞多 Agent 编排，协调窗口秒变高压水枪：worker 汇报、`<hc from="...">` 通知和工具调用铺天盖地，你自己的对话三秒消失。

**Quiet Lead chat** 把每一波后台流量压成一枚干净的可展开标签（`2 notes · 4 quiet tool calls`）。想查原始遥测就点开；不想看时屏幕上只剩纯信号——你与 Lead 的 1:1 直线沟通、高杠杆审批卡片，以及输入框敲 `/` 呼出的本地 skill 模糊补全。Herdr 桌面端和 Web 工作台默认全开。

### 3. 桌前口袋，一键拍板

卡住的 worker 和 `L2` 门禁绝不会在遗忘的终端标签页里静默发臭。问题第一时间变成结构化裁决卡，同步亮在 Chat 和 Inbox——选项白纸黑字、推荐项高亮、零废话。无论在电脑前的 Herdr 还是掏出手机划 Web 工作台，点一下立刻记入账本、全舰继续前进。

<p align="center"><img src="assets/readme-mobile.png" width="320" alt="手机上的 Loomr：一张待决卡片，两个选项，其中一个标为推荐，下方是输入框"></p>

### 4. 没有证明，就没有「完成」

Loomr 直接砍掉了「完成」按钮。worker 不配口头宣称胜利，必须掏出硬凭据：精确命令、退出码与 commit SHA。只有针对同一个 commit 录下通过的验收，线程才会亮起 `VERIFIED`。点开任意一条线程，从原始意图到硬核证明的不可变铁链一览无余。

<p align="center"><img src="assets/readme-ledger.png" width="900" alt="一条已验证线程的事件链：intent、dispatched、progress，以及带命令、exit 0 和 commit 的 evidence"></p>

### 5. Outline：接住灵光一闪，绝不打断全舰节奏

半成品脑洞不该冲进正在施工的 worker 队列。每个仓库在账本旁都有一份专属 Markdown 暂存大纲（`outlines/<repo>.md`）——Web 右侧栏、手机、Herdr 面板或 `loomr outline add` 随时记一笔：

- **晚点再澄清：** 笔记在发送或排队前纹丝不动；交到 Lead 手上时会先勘察仓库现状、复述目标与验收，等你点头才敢派 worker。
- **有余量才放行：** 只有仓库里 0 条 `BLOCKED`、0 个在干活的 worker 且 Lead 空闲时，`loomr serve` 才会拉取下一条排队项。
- **发出去就刻进石头：** 已送达行原地划上代码独占的 WORM 删除线——保存页面永远无法伪造、取消或篡改已发内容（整行删除除外）。

---

## 三分钟上手

三分钟，从光杆终端跑起带硬守卫的 Lead 与整套确定性控制面。选你的装法：

### 方式一：直接让 AI Agent 给自己装上控制面

把下面这段原封不动贴给 Claude Code、Codex、AGY 或 Pi：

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

装完后跑它给你的命令，然后按下面[手动接线](#方式二手动接线)第 4 步打开你的指挥桥。

### 方式二：手动接线

**先装 Herdr 与 `herdr-core`（`hc`），再装 Loomr 和原生 Herdr mod。** Loomr 两样都不捆绑：`hc` 负责让 Agent 终端跨重连持久存活，Herdr 桌面应用承载原生 `loomr` mod。

前置条件：macOS 或 Linux、[Bun](https://bun.sh)，以及至少一个 Agent CLI——Claude Code（`claude`）、AGY（`agy`）、Codex（`codex`）或 Pi（`pi`），全员皆可当 Lead 或 worker。

**1. 安装 Herdr、`hc` 与 Bun**

- **Herdr 桌面应用：** 到 [herdr.dev](https://herdr.dev) 下载。
- **`herdr-core`（`hc`）：** 跑下面安装脚本，确认 `hc --version` 有回应。
- **[Bun](https://bun.sh)：** 用来编译原生 `loomr` 二进制。

```sh
curl -fsSL https://releases.herdr.dev/core/install.sh | sh
```

**2. 克隆一次，全套到位（CLI + 原生 Herdr mod）**

```sh
cd ~ && git clone https://github.com/victorGPT/loomr.git && cd loomr && ./install.sh
```

一份仓库包揽 CLI 与原生 `loomr` mod。请留在 `~/loomr`——你的不可变账本就落在 `~/loomr/.state/feed-v2.jsonl`——并确保 `~/.local/bin` 在 `PATH` 中。

**3. 锁定仓库契约并拉起 Lead**（在 Herdr 终端内执行）

```sh
cd ~/your-repo
loomr init          # 按技术栈生成 .loomr/contract.json — 审阅后提交到 main
loomr lead          # 自动选用已装 CLI；或显式指定：--agent claude|agy|codex|pi
```

**4. 打开你的指挥桥**

- **桌面端：** 将 Herdr 切到 `loomr` 布局。
- **手机、平板或远端机器：** 跑 `loomr serve`，访问 `http://127.0.0.1:4200`。经 Tailscale 跨设备直连用 `loomr serve --host <tailnet IP>`，或给 `127.0.0.1` 套 `tailscale serve`。零登录废话：tailnet 就是访问边界，跨源写请求一律 `403`。

现在，直接告诉 Lead 要交付什么。

| 标签页 | 装着什么 |
| --- | --- |
| **Chat** | 你与 Lead 的 1:1 专线；文字、截图与 `/` 技能模糊补全 |
| **Inbox** | 只放等你拍板的决定与 `L2` 门禁；推迟 `1d` 或 `3d` 到点自动回来 |
| **Threads** | 全部工作线程，秒级搜索；点 `Quote` 直接丢进 Chat 输入框 |
| **Outline** | 按工作区隔离的暂存大纲（`outlines/<repo>.md`）；手机端从顶栏拉开 |

<details>
<summary><b><code>install.sh</code> 动过的每一个字节（零暗箱操作）</b></summary>

- 原子编译 `bin/loomr`，软链到 `~/.local/bin/loomr`，附带别名 `loom` 与 `feed`。
- 将布局（`layouts/loomr.json`）和 mod（`mods/loomr`、`mods/spec01-panel`）软链进 `~/.config/herdr-app`，并清理旧版失效链接。无需再克隆第二份仓库；`LOOMR_MOD_SRC=<目录> ./install.sh` 可指向其他 mod 副本。
- 缺少 `flockbook-modfeed` 时，从 [Flockbook release](https://github.com/minchenlee/flockbook/releases/latest) 拉取并经 SHA256 校验落盘至 `~/.config/herdr-app/flockbook/bin`（仅此单个二进制，绝不装 Flockbook 的 mod、layout 或 theme）。离线安装跑 `LOOMR_SKIP_MODFEED=1 ./install.sh`；之后联网重跑 `./install.sh` 即可恢复 Chat 读会话。
- 执行 `loomr guard install`：往 `~/.claude/settings.json` 写入 `PreToolUse`、`Stop`、`SessionStart` 钩子；在已装对应 CLI 时往 `~/.gemini/config/hooks.json`（AGY）与 `~/.codex/hooks.json`（Codex）写入 `PreToolUse` 钩子；在存在 Pi 时写入 `~/.pi/agent/extensions/loomr-guard.ts`。
- `~/.claude/skills` 与 `~/.agents/skills` 存在时，软链 `loomr` 和 `lead` 两份 skill。

重复跑完全幂等，[卸载](#干净卸载零残留)逐行精准回滚。

</details>

### 配置你的 Agent 与模型

零厂商绑定。不写配置时，Loomr 自动抓 `PATH` 上首个可用 CLI（Lead 顺位：`agy`、`claude`、`codex`、`pi`；worker 顺位：`claude`、`codex`、`agy`、`pi`）。想钉死引擎组合、按角色混搭前沿模型或配置多模型赛马，把下面任意一段丢进 `~/.config/loomr/config.json`：

**只用 Claude Code**

```json
{
  "lead":   { "agent": "claude", "model": "opus" },
  "worker": { "agent": "claude", "model": "opus" }
}
```

**只用 Codex**

```json
{
  "lead":   { "agent": "codex" },
  "worker": { "agent": "codex" }
}
```

**只用 AGY**

```json
{
  "lead":   { "agent": "agy" },
  "worker": { "agent": "agy" }
}
```

**混用：AGY 当 Lead，Claude Code 当 worker——外加自主交付 `auto`（L0 / L1 / WIP）**

```json
{
  "lead":   { "agent": "agy" },
  "worker": { "agent": "claude", "model": "opus" },
  "auto":   { "wip": 2, "l0": ["claude:opus"], "l1": ["claude:opus", "agy"] }
}
```

`model` 可省略，默认走对应 CLI 自己的缺省模型。唯一例外是 `claude` worker（以及 `auto.l0` / `auto.l1` 里的 `claude` 项），必须明牌写清模型。

```sh
loomr config                          # 一眼看清 Lead / worker / decision / auto 生效值与来源
loomr config set worker.agent codex   # 不碰 JSON 文件，单键热改
```

- **严格优先级，从上到下：** `--agent` / `--model` 命令行参数 → 环境变量 `LOOMR_LEAD_AGENT`、`LOOMR_LEAD_MODEL`、`LOOMR_WORKER_AGENT`、`LOOMR_WORKER_MODEL` → 配置文件（`LOOMR_CONFIG` 换路径）→ `PATH`。
- **模型焊死在对应引擎上：** 用上面的 Claude 配置时，`loomr lead --agent codex` 只跑 Codex 自己的默认模型，绝不把 `opus` 串味带过去。
- **跨厂商手滑启动前即毙：** `--agent agy --model claude-opus-5-5-high` 在建线程或切 worktree 前当场报错并指明正确 agent。**Pi** 通吃全厂商模型，不设厂商围栏。
- **可选单调决策模型：** 默认关闭。填上 `decision.provider`（如 `gemini-decision-2`，或环境变量 `LOOMR_DECISION_PROVIDER`）与 API key，即开启 `cli/kernel.js` 与 `cli/policy.js` 的单向语义刹车；再配齐 `decision.light_model` 与 `decision.heavy_model`，`--launch` 没传 `--model` 时还能按任务难度自动路由。

---

## 常用命令

没有躲在私有 RPC 后面的黑盒守护进程。Loomr 控制面的每一根杠杆都是锋利可组合的 Unix 风格 CLI 命令——既由 Lead 与 worker 驱动，也随时供你亲手扣扳机。

| 命令 | 干什么用 |
| --- | --- |
| `loomr init [--dir <path>] [--force]` | 探测技术栈并生成 `.loomr/contract.json`；审阅后提交至 `main` |
| `loomr lead [--agent agy\|claude\|codex\|pi] [--model <m>] [--name <label>]` | 拉起当前仓库带 L0 `brief` 热启动与硬守卫的单一 Lead |
| `loomr ls [--repo <r>] [--filter blocked\|live\|all]` | 列出线程，blocked 永远置顶（支持 `--ready`、`--stale`、`--all`） |
| `loomr show <T> [--since <id>] [--full]` | 查看推导状态、禁忌死路与事件链（`loomr body <event_id>` 读 >1 KB 正文） |
| `loomr post --repo <r> --title "..." --launch --model <m>` | 发线程并立刻在独立 git worktree 中启动 worker |
| `loomr post --repo <r> --title "..." --auto --tier L0\|L1\|L2 --owns <p1,p2>` | 把目标交给自主调谐器（默认 `L0`；`L0`/`L1` 必须写 `--owns`） |
| `loomr apply [<file>\|-] [--repo <r>] [--dry-run]` | 将已批准的多步 JSON 计划原子化落盘为自主目标 DAG |
| `loomr reply <T> --kind evidence\|blocked\|decision\|progress` | 交硬证据（`--cmd "..." --exit 0 --head <sha>`）、弹审批卡（`--blocked-kind needs_input\|awaiting_approval --option A --option B --recommend A`），或记禁忌死路（`--dead-end "<tried X; failed because Y>"`，`--kind reply` 禁用） |
| `loomr verify --repo <r> --head <sha> --cmd "..." --exit 0 --retire` | 签发 commit 验收（对应线程变 `VERIFIED`、自动跑 2-strike 棘轮检测，`--retire` 顺手回收终端与 worktree） |
| `loomr ratchet <T> [--files <a,b>] [--repo-dir <d>]` | 跑单线程 2-strike 坑位扫描，命中直接吐出红先于绿回归测试任务书 |
| `loomr auto status\|tick [--repo <r>] [--dry-run]` | 查所有自主目标的实时能量（`E4`–`E0`）与下一步动作，或手动推一拍 |
| `loomr auto hold\|resume <T>` · `auto pause\|unpause --repo <r>` | 挂起/恢复单个目标（`--reason "..."`），或冻结/解冻整仓（同时复位 2 连败熔断器） |
| `loomr outline [read]` · `outline add <text>\|- [--queue]` | 读或追加 `outlines/<repo>.md`（`--queue` 挂入 WIP 门控空闲拉取） |
| `loomr withdraw <T> [<reason>]` | 永久退役一条线程（追加不可变事实，绝不篡改历史） |
| `loomr serve [--host 127.0.0.1] [--port 4200]` | 启动 Web/手机工作台、Outline 空闲拉取与 10 秒调谐主循环 |

亲手跑通完整一轮：

```sh
loomr post --repo your-repo --title "修复登录跳转" --body "bun test 通过即完成" --launch --model opus
loomr ls
loomr show <T>
loomr verify --repo your-repo --head <sha> --cmd "bun test" --exit 0 --retire
```

关于 `loomr lead` 的硬事实：

- **严守一仓一 Lead：** 已有 Lead 在线时再跑 `loomr lead` 当场拒启并点出对方终端；只有刻意交接才传 `--force`。
- **四引擎全线硬禁改代码：** `claude` 禁掉 `Edit,Write,NotebookEdit`，`agy` 禁掉 `write_file(*)`，`pi` 排除 `edit,write`，`codex` 以 `--no-daemon` 跑在 `PreToolUse` 钩子后面。
- **随时改名：** `loomr lead rename <terminal> --name <label>`，或者直接在 Web 侧栏、Herdr 侧栏双击。
- **兼容别名：** 旧命令 `loomr orch` 与 `LOOMR_ORCH_AGENT` 依然畅通。

跑 `loomr --help` 查阅完整命令、参数与环境变量手册。

---

## 干净卸载，零残留

赖在你机器上死活卸不干净的控制面，压根不配进你的工具链。`uninstall.sh` 像手术刀一样把 `install.sh` 逐行倒放——动手前还能先让你验清每一个字节。

```sh
./uninstall.sh --dry-run       # 预演将删除或恢复的每一项，绝不改任何文件
./uninstall.sh                 # 逐项撤销 install.sh；完好保留 .state（线程与历史）
./uninstall.sh --purge-state   # 连同 .state、bin/ 与 Herdr 里 Loomr mod 的数据一并清空
```

它**只拆** Loomr 自己装上去的零件：指向 Loomr 仓库（或已链接 `loomr` mod）的符号链接、带自有标记的旧版 `loomr-flockbook` 副本、Claude Code / AGY / Codex / Pi 中的 `loomr guard` 钩子与扩展、`keys.json` 中添过的条目，以及存在时的 `com.local.loomr-serve` launchd 服务。聊天辅助程序 `flockbook-modfeed` 只有确由 Loomr 安装且之后未装过 Flockbook 本体时才会删除。**Herdr 自带 mod（含 Flockbook 自己的 `mods/flockbook`）以及你机器上的任何其他文件一律禁碰。** 认不出的项目统统打印 `keep` 原封不动。你的 `~/.config/loomr/config.json` 也完整保留。

---

## 基于与致谢

干净的基石，零隐性债务，功劳一分不扣：

- **[Herdr](https://herdr.dev) 与 [`herdr-core`（`hc`）](https://github.com/herdrdev/herdr-core)**：持久终端运行时与桌面宿主，撑起 Loomr 的实时 Agent 会话与原生 `loomr` mod。
- **[Flockbook](https://github.com/minchenlee/flockbook)**，作者 Minchen Lee（MIT，见 [`mods/loomr/LICENSE`](mods/loomr/LICENSE)）：Loomr 原生 Herdr mod（`mods/loomr`）fork 自此上游项目。Chat 亦通过 Flockbook 的 `flockbook-modfeed` 辅助程序读取 Agent 会话，缺少时由 `install.sh` 经 SHA256 校验从 Flockbook release 拉取。
- **[Kubai Icons](https://github.com/kubai087/kubai-icons)**，作者 Kubai087：Loomr Web 工作台与原生 Herdr mod 统一采用的线性 UI 图标系统。
- **Loomr** 在此之上构筑了只追加事件账本（`feed-v2.jsonl`）、无状态水平触发调谐器（`cli/reconciler.js`）、200 行独立验证内核（`cli/kernel.js`）、通用仓库契约（`.loomr/contract.json`）、原子化 DAG 流水线（`loomr apply`）、四引擎 Lead 与停机守卫（`cli/guard.js`）、禁忌表 + 自动棘轮复利记忆（`cli/ratchet.js`）、工作区 WORM 大纲、Web/手机工作台，以及 `scripts/harness.sh` Golden Path 契约。

---

Agent 协议、事件结构与状态规则：[AGENT.md](AGENT.md)。
许可证：[MIT](LICENSE)，Copyright (c) 2026 victorGPT。
