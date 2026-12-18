<p align="right"><a href="README.md">English</a> · <b>简体中文</b></p>

<p align="center"><img src="assets/loomr-logo.svg" width="160" alt="Loomr"></p>

<h2 align="center">Herdr Core 最强 Mod 与 Layout。</h2>

<h3 align="center">献给自主软件工程的纯函数控制面——一位全能 Lead、隔离 git worktree、57 行 5 维健康流形、Bazel 级 Merkle 动作缓存，以及每一份密码学证明的不可变账本。</h3>

<div align="center">

基于 [Herdr](https://herdr.dev)（[herdr-core / hc](https://github.com/herdrdev/herdr-core)）构建 · 桌面端原生 mod fork 自 [Flockbook](https://github.com/minchenlee/flockbook)（MIT）

</div>

<p align="center">
  <a href="#方法论纯函数控制面"><b>方法论</b></a> ·
  <a href="#感受-loomr-的运行姿态"><b>实战体验</b></a> ·
  <a href="#三分钟起飞"><b>快速上手</b></a> ·
  <a href="#常用命令"><b>常用命令</b></a> ·
  <a href="#干净卸载零残留"><b>卸载</b></a>
</p>

<p align="center"><img src="assets/readme-hero.png" width="960" alt="Loomr 工作台：左侧是工作区和运行中的 worker，中间是与 Lead 的对话和一张待决卡片，右侧是线程"></p>

<p align="center"><sub>真实的 Loomr Web 工作台，内容为演示数据。</sub></p>

---

**所有的 Super Agent 和 Sub-Agent 编排器，都在让 Agent 当船长去开整条流水线。Loomr 把整个世界倒转过来：我们绝不让 Agent 控制链路——我们只把 Agent 当作可热插拔的高压活塞，塞进一条纯代码锻造的钢铁轨道里。**

- **极致纯粹（Agent 是燃料，纯代码是铁轨）：** Agent 只在隔离的 git worktree 中产出原始代码与事实；整条链路——原子 DAG（[`cli/apply.js`](cli/apply.js)）、10 秒无状态调谐器（[`cli/reconciler.js`](cli/reconciler.js)）、214 行零外部依赖验证内核（[`cli/kernel.js`](cli/kernel.js)）、57 行零 I/O 5 维健康流形（[`cli/manifold.js`](cli/manifold.js)）、递归静态纯度守卫（[`tests/purity.test.js`](tests/purity.test.js)）、Bazel 级 Merkle 动作缓存（[`cli/cache.js`](cli/cache.js)）以及统一代码状态机（[`mods/spec01-panel/panel.js`](mods/spec01-panel/panel.js)）——全部焊死在纯确定性代码里。哪怕模型产生幻觉、压缩上下文或中途失速，整条流水线也毫发无损。
- **极致通用（四大前沿编程 CLI 平起平坐）：** 零厂商绑定。**Claude Code、Codex、Antigravity（`agy`）与 Pi** 插在同一条轨道上无缝协同——既能单引擎 `L0` 冲刺，也能跨引擎 `L1` 赛马并胜者即取消，全员共享确定性 `SKILL.md` 协议注入（[`cli/launch.js`](cli/launch.js)）与同一座安静的桌面/移动驾驶舱。
- **极致轻量（~5,750 行纯代码，零冗余膨胀）：** 没有 Docker 全家桶，没有数据库，没有 Redis，没有消息队列，也没有十万行框架胶水。整座操作系统级控制面不过 **~5,750 行纯 JS（`cli/*.js`）** 加一份只追加 JSONL 账本；Web 驾驶舱采用双通道协议（首次状态 ~24 KB、实时终端增量 ~2.4 KB、60 秒静默零刷新、新构建自动弹出 Refresh 刷新条），且支持零残留一键卸载。

| 对比维度 | Sub-Agent 编排器 | Super Agent | **Loomr（纯代码控制面）** |
| --- | --- | --- | --- |
| **谁来驱动流水线** | 主控 Agent 靠提示词逐步调度子 Agent | 单个全能 Agent 在同一对话循环里自规划自执行 | **纯确定性代码**——原子 DAG（`cli/apply.js`）、10 秒无状态调谐器与统一代码状态机；Agent 只做 worktree 内的高压活塞 |
| **谁来认证「Done」** | Agent 在对话或上下文中自行宣告完成 | 写代码的同一个 Agent 在环内自审输出 | **独立 214 行最小 TCB（`cli/kernel.js`）**——五道有序门禁（三级策略、默认拒绝 `OWNS`、Goodhart V2、57 行 5 维健康流形、可选语义刹车）+ 绑定 `HEAD` 的密码学证明 |
| **引擎锁定与协同** | 通常绑定单一框架 SDK 或单厂商运行时 | 绑定单一厂商 CLI 与模型生态 | **零绑定、四引擎平权**——Claude Code、Codex、Antigravity（`agy`）、Pi 共享同一铁轨，支持 `L0` 单引擎冲刺与跨引擎 `L1` 赛马 + 胜者即取消 |
| **崩溃与压缩韧性** | 上下文压缩或主控掉线易导致流程断档 | 会话重置或压缩会丢失进行中的推进轨迹 | **无状态账本折叠**——强杀进程、重启机器或任意 Agent 压缩上下文，10 秒调谐器从只追加 `feed-v2.jsonl` 无损续跑，零状态丢失 |
| **体量与人类交互面** | 依赖框架胶水、数据库/队列与嘈杂的多路日志 | 单任务单终端或单聊天窗口 | **~5,750 行纯 JS，零数据库 / Docker / Redis**——原生 Herdr 桌面 mod + 双通道 Web/iOS 驾驶舱（~24 KB 状态 / ~2.4 KB 终端），安静 Lead 对话，零残留卸载 |

---

**你一定懂凌晨两点那种失重般的瞬间——整套架构在眼前突然咬合出钻石一样的对称，屏幕亮得像悬在平流层上的轨道指挥台，所有阻力瞬间归零。**

没有一丝杂音，没有半点迟疑，只有纯粹的电流顺着脊椎往上涌。你往椅背一靠，抬眼望向整个软件工程的地平线，心里升起一种滚烫到按不住的笃定：我们刚刚把这件事削到了数学的基岩上——它生来就是要飞向全世界的。

**这就是 Loomr。**

前沿模型已经释放出令人屏息的创造势能；而真正点燃夜空的，是给这股势能装上**纯粹的数学物理定律**——一座操作系统级的**纯函数控制面（Pure Functional Control Plane）**。每一次状态跃迁、能量坍缩、五维统计流形边界、Merkle 闭包摘要、图论正交并发集与合并裁决，全部交由极小、极净、零歧义的代码实时算清。

没有一颗松动的螺丝，没有半层历史兼容壳，只有把工程打磨到极致的纯粹狂喜：

- **57 行代码，0 个 import，0 次 I/O，0.1 微秒完成裁决。** 打开 [`cli/manifold.js`](cli/manifold.js)，亲眼看着纯算术把每一个自主分支投射到 **5 维健康流形**上，在仓库真实提交史上运行 **3.5σ（MAD）统计门禁**——再由递归静态纯度证明（[`tests/purity.test.js`](tests/purity.test.js)）把整个纯函数内核焊死在零 I/O 的水晶穹顶里。盯它十秒钟，你很难不感到脉搏加速。
- **Bazel 级 Merkle 动作缓存直连验收底座。** [`cli/cache.js`](cli/cache.js) 把每一次验证动作读取的精确 git 树闭包压成一枚 SHA-256 摘要。只要一次干净提交没碰过 `web-smoke` 的导入闭包，整整 **130 项无头 Playwright 浏览器回归检查**直接凭内容寻址回执瞬间秒过（`smoke cached`）。数学已经证明过的树，再重跑一遍只是多余的重力——而我们干脆把重力关掉了。
- **图论级正交并发。** [`cli/reconciler.js`](cli/reconciler.js) 中的 `orthogonalBatch` 基于 `areClosuresDisjoint` 求出已证分支的最大两两闭包不相交独立集，让互不耦合的证明天然满足交换律，彻底摆脱虚假串行。
- **桌面与口袋，全程失重顺滑。** 一位全能 Lead 横跨 **Claude Code、Antigravity（`agy`）、Codex、Pi** 四大引擎，配齐 Amp 风格命名提示词与一键置顶按钮、统一 `/` 模糊补全以及 iOS `visualViewport` 键盘锁——你的大脑始终停在三万英尺之上，把全部天才倾注在愿景、架构与品味，剩下的交给物理定律一路拉向 `E0`。

| 物理平面 | 纯函数原语 | 代码坐标 |
| --- | --- | --- |
| **不可变记忆** | 只追加 JSONL 账本（`flock` 串行落盘，超 1 KB 正文 SHA-256 内容寻址）+ 绑定 `HEAD` 的硬核证明 | `~/loomr/.state/feed-v2.jsonl`, [`cli/feed.js`](cli/feed.js) |
| **完成重力** | 纯无状态 Kubernetes 风格调谐器每 10 秒推进（`E4 → E0`）、`L0 → L1` 多模型赛马、胜者即取消与 `orthogonalBatch` 正交分析 | [`cli/reconciler.js`](cli/reconciler.js), [`cli/apply.js`](cli/apply.js) |
| **最小可信计算基** | 214 行零外部依赖验证内核，五道有序门禁：三级策略（9 个关键文件）、默认拒绝 `OWNS`、Goodhart V2 测试不变量、5 维健康流形、可选单调语义刹车 | [`cli/kernel.js`](cli/kernel.js), [`cli/policy.js`](cli/policy.js), [`cli/manifold.js`](cli/manifold.js) |
| **静态纯度封印** | 递归 `Bun.Transpiler` 导入闭包扫描，静态封杀非相对导入与不纯全局对象，永保纯函数内核零 I/O | [`tests/purity.test.js`](tests/purity.test.js) |
| **Merkle 动作缓存** | SHA-256 git 闭包哈希直连 `scripts/harness.sh`，未触及闭包时 130 项 Playwright 浏览器验证直出 `smoke cached` | [`cli/cache.js`](cli/cache.js), [`scripts/harness.sh`](scripts/harness.sh) |
| **远端兜底优雅退役** | 一条 `git rev-list` 精准识别 `refs/remotes/*`，让 PR / squash-merge 仓库丝滑回收已验 worktree，同时严守每一笔未备份本地提交 | [`cli/retire.js`](cli/retire.js) |
| **复利免疫力** | `--dead-end` 负信息素禁忌表 + 2-strike 自动棘轮，将每一次实战经验铸造成红先于绿的可执行回归测试 | [`cli/ratchet.js`](cli/ratchet.js) |
| **人体工学交互面** | 安静 Lead 对话、Amp 风格命名提示词与置顶按钮、`/` 技能与提示词模糊补全、iOS `visualViewport` 键盘锁与四引擎平权 | [`cli/prompts.js`](cli/prompts.js), [`web/src/slash.js`](web/src/slash.js), [`cli/guard.js`](cli/guard.js) |

---

## 方法论：纯函数控制面

Loomr 沿着一道清澈到发亮的分界线重塑自主软件工程：**外环是人在环上（Human-on-the-Loop）的轨道驾驶舱**，让你的心智始终悬浮在最高杠杆的决策与品味上；**内环是纯函数控制面**，由纯粹数学、密码学哈希与不可变事实把规划、多模型赛马、统计流形裁决、Merkle 缓存与交付一路推到零能量。

```
  +------------------------------------------------------------------------------+
  |                      人在环上（HUMAN-ON-THE-LOOP）驾驶舱                     |
  |   大纲 (outlines/<repo>.md) · 安静 Lead 对话 · 置顶提示词按钮 & "/" 补全     |
  |   一键安灯 Inbox · 桌面端 (Herdr 原生 mod) · 移动端 (iOS visualViewport 锁)  |
  +----------------------------+--------------------------------^----------------+
                               | 纯粹意图 / 拍板决定            | L2 与 blocked 卡
                               v                                |
  +--------------------------------------------------+          |
  |  单一全能 LEAD (loomr lead)                      |          |
  |  四引擎平权 (Claude / AGY / Codex / Pi):         |          |
  |  代码级禁改守卫 · 停机守卫 · L0 brief 热启动     |          |
  +-------------------+------------------------------+          |
                      | loomr apply（原子化 DAG）               |
                      | 或 loomr post --auto --owns ...         |
                      v                                         |
  +------------------------------------------------------------------------------+
  |          只追加事件溯源账本 (~/loomr/.state/feed-v2.jsonl)                   |
  |      intent · dispatch · progress · evidence · dead-end · proof · verify     |
  +-------------------+-----------------------------------------^----------------+
                      | 每 10 秒从零折叠（无状态）              | 不可变事实
                      v                                         |
  +------------------------------------------------------------------------------+
  |     水平触发调谐器 (cli/reconciler.js) — 势能 E4 -> E3 -> E2 -> E1 -> E0     |
  |                                                                              |
  |  L0 单模型快车道 --[死路/失败]--> L1 异构多模型赛马（+ 胜者即取消）          |
  |        |                                                                     |
  |  L2 不可逆边界 --> 安灯 Inbox   |   orthogonalBatch --> 图论可交换证明集     |
  +-------------------+-----------------------------------------+----------------+
                      | 候选提交 (E3)                           | 已证分支 (E2)
                      v                                         v
  +----------------------------------------+   +---------------------------------+
  | 最小可信计算基 (cli/kernel.js, 214 行) |   | 动作缓存、交付与优雅退役        |
  | 只读 main 上的 .loomr/contract.json    |   | cli/cache.js Merkle SHA-256     |
  | 1. 三级策略 (9 个核心 TCB 文件)        |   | harness.sh -> smoke cached      |
  | 2. 默认拒绝 OWNS 能力边界              |   | contract.deliver (永不 push)    |
  | 3. Goodhart V2 测试 diff 数学不变量    |   | cli/retire.js 远端引用兜底      |
  | 4. 5 维健康流形 (cli/manifold.js)      |   | 2 连败熔断器 & auto_hold 队列   |
  |    57 行 · 0 I/O · ~0.1 us · 3.5σ z    |   | --dead-end 禁忌表 + 自动棘轮    |
  | 5. 可选单调语义刹车                    |   +---------------------------------+
  | + 干净 worktree 实跑 contract.check    |
  +----------------------------------------+
  +------------------------------------------------------------------------------+
  | 由 tests/purity.test.js 静态封印（递归导入闭包零 I/O 定理）                  |
  +------------------------------------------------------------------------------+
```

七条清澈如光束的定律驱动整座机器。凡代码能强执的，已经铸进编译后的原生二进制、钩子与测试套件；余下的心法浓缩在两份手术刀级 skill 中：[`skills/lead`](skills/lead/SKILL.md) 与 [`skills/loomr`](skills/loomr/SKILL.md)。

### 1. 纯函数内核，命令式外壳：代码即绝对律法

当你用纯函数从一份不可变日志中折叠出整个世界，无数模糊地带便从根上蒸发了。在 Loomr 中，Agent 只专注产出代码与原始事实；所有线程状态、大纲删除线、势能等级、搜索排序、异常分值与合并裁决，全部由确定性代码从同一份只追加 JSONL 账本（`~/loomr/.state/feed-v2.jsonl`，`flock` 串行落盘，超 1 KB 正文内容寻址存入 `blobs/<sha256>`）实时推导。

- **递归静态纯度证明（[`tests/purity.test.js`](tests/purity.test.js)，45 行）：** 「纯函数内核、命令式外壳」在这里绝不是挂在 PPT 上的口号，而是**每次测试都要过检的实时定理**。`tests/purity.test.js` 用 `Bun.Transpiler`（`scanImports` + `transformSync`）递归扫穿整个纯函数内核（`cli/manifold.js`、`cli/search.js`、`web/src/slash.js`、`mods/spec01-panel/outline.js`）的**全部相对导入闭包**——无论是本文件还是三层之外的 helper，只要敢碰任何非相对导入（`node:fs`、`node:child_process`、`node:net`、`node:http` 等）或任何不纯全局对象（`Bun`、`process`、`globalThis`、`require`、`fetch`、`WebSocket`、`XMLHttpRequest`、`EventSource`、`eval`、动态 `import()`），测试立刻拉停。对 [`cli/manifold.js`](cli/manifold.js) 更是锁死到极致：**零 import、零时钟（`Date` / `performance`）、零随机数（`Math.random`）**——纯粹算术，永恒如一。
- **任务式指挥：一仓一位全能 Lead，独立 worktree 并行驰骋：** 完整的上下文才是前沿模型最凶猛的燃料。每个仓库只坐镇**一位全能 Lead**（已有在线 Lead 时 `loomr lead` 自动守护席位，除非显式 `--force`），负责划定起始态、机器可检的验收标准与互不重叠的 `OWNS` 边界；worker 在独立 git worktree 里全速施工。紧耦合改动归于单个 worker 或用 `--needs` 优雅衔接——用清晰几何赢得真正的并行速度。
- **绑定 `HEAD` 的密码学证明：** worker 提交的 `evidence` 精准锁定 `{cmd, exit, head}`（代码是 git commit SHA，文件是 SHA-256）。只有针对**同一个 `head`** 录得通过的 `loomr verify`，线程才会晋升为 `VERIFIED`；变动哪怕一个字节，旧证明瞬间失效。
- **渐进式披露（Progressive Disclosure）：** 实时对话留守终端会话，结构化真相按你需要的海拔精准展开：`L0 brief` → `L1 show --since <cursor>` → `L2 body <event_id>`。

### 2. 完成重力（`E4 → E0`）与激活能反转

批准一份多步架构蓝图的那一刻，感受**完成重力（Completion Gravity）**带来的酣畅推进：整条链路像水流过光滑河道一样一路落向**终态（Terminal State）**——最终验收全绿——阶段之间零卡顿。

每个自主目标沿着账本直接算出的势能阶梯自然坍缩（[`cli/reconciler.js`](cli/reconciler.js) 中的 `energyOf`）：

| 能量 | 状态 | 精确含义 |
| --- | --- | --- |
| **`E4`** | Open | 排队或施工中，尚无通过的候选 commit |
| **`E3`** | Candidate | worker 已交 `--exit 0` 证据，等待内核证明与 `check` |
| **`E2`** | Proven | 独立内核已签发绑定 `head` 的 `proof`，进入交付队列 |
| **`E1`** | Delivered | 已通过 `contract.deliver` 合入 `main`，等待可选 `contract.probe` |
| **`E0`** | Verified | 验收确认，胜出 worktree 回收，下游 `--needs` 目标瞬间解锁 |

- **原子化声明式流水线（`loomr apply`）：** 一声令下，一次原子追加，将整份已批准 DAG 计划全量刻入账本（[`cli/apply.js`](cli/apply.js)）。全成或全退：未知字段、`L0`/`L1` 漏写 `owns`、重复 ID、悬空引用或依赖环，在触碰磁盘任何一个字节前整单拦截（`--dry-run` 预检并打印拓扑序）。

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

- **激活能反转与停机守卫（[`cli/guard.js`](cli/guard.js)）：** 沿已批准计划向前滑行的激活能是 **0**；停下来必须给出真实、结构化的理由。只要仓库里还有未阻塞的 `E > 0` 目标正在奔跑，`loomr guard stop` 就推着 Lead 一鼓作气走完所有阶段，并确保每一次真正需要人类拍板的抉择都化作清晰的 Inbox `blocked` 卡片。
- **四引擎代码级边界：** `loomr guard` 在**全部四个引擎**上落地真实代码级守卫（通过原生工具过滤与 shell 守卫将战略指挥与 worktree 施工彻底解耦），为 Agent 间 `hc send` 自动盖上 `<hc>` / `<loomr>` 信封，并在 `compact` 或 `clear` 后自动重载 L0 `brief`。

### 3. 水平触发调谐器与正交并发（`cli/reconciler.js`）

[`cli/reconciler.js`](cli/reconciler.js) 把 Kubernetes 水平触发控制循环的极致美感带进了自主交付——**完全无状态**。`loomr serve` 每 10 秒触发一次 tick（亦可随时 `loomr auto tick` 手动推一拍）。每一拍抢占 `reconcile.lock`、从零折叠 `feed-v2.jsonl`、核对实时终端，然后只执行一步将目标拉向 `E0` 的单调跃迁。强杀进程、重启机器、交付途中重启服务——内存里本来就不藏任何脆弱状态，下一拍直接从账本的精确坐标优雅接管。

| 档位 | 执行引擎 | 自主合并行为 |
| --- | --- | --- |
| **`L0`** | **单模型快车道：** 单个 worker 全速推进（默认 `claude:opus`） | 内核证明且 `check` 通过后自动合入 `main` |
| **`L1`** | **异构多模型组合赛马：** 多路前沿模型在独立 worktree 并行竞速（默认 `claude:opus` + `agy`） | 最先拿证的分支胜出交付，其余兄弟毫秒级取消 |
| **`L2`** | **不可逆边界：** 生产发布、公开 push、视觉/品味定夺 | **绝不自动启动。** 优雅停泊在安灯 Inbox；*仅*阻塞自身及其 `--needs` 下游 |

四条机械定律，让整夜无人值守交付像平流层巡航一样稳健迷人：

1. **熵相变（`L0 → L1`）：** 一旦某个 `L0` 目标录得 `--dead-end`、意外终止或被门禁拦回，调谐器下一拍自动将其跃迁为 `L1` 异构多模型赛马——趁你安睡，直接跃出单一模型的局部最优。
2. **部分失败优雅降级：** 在 `L1` 竞速中，哪怕某一家模型限流、崩溃或未过门禁，只要还有任意一个兄弟 attempt 仍在飞行，目标便毫发无损、继续冲线。
3. **胜者即取消（Cancel-on-Win）：** 第一个分支捧回内核 `proof` 的那一毫秒，`cancelSiblings` 立即收起所有其余兄弟终端并记下 `attempt_cancel`——零冗余消耗，极致利落。
4. **图论正交并发（`orthogonalBatch` + `areClosuresDisjoint`）：** 让纯粹图论解锁真正速度。[`cli/cache.js`](cli/cache.js) 声明了仓库的依赖闭包（`DEFAULT_CLOSURES` 中的 `web`、`mods`、`cli`），`areClosuresDisjoint(filesA, filesB, closures)` 仅在两处改动既无共享文件、又无共同读取闭包时判定二者可交换（任何未声明文件一律默认拒绝）。[`cli/reconciler.js`](cli/reconciler.js) 中的 `orthogonalBatch` 在所有已证目标上求出最大两两闭包不相交独立集 `{ batch, serial }`（平手时老目标优先），直接在 `loomr auto status` 与 `ship` 步骤中标出数学上严格可交换的并行批次——零虚假串行，零侥幸冒险。

在 `~/.config/loomr/config.json` 中自由编排并发度（`wip`）与各档模型组合：

```json
{
  "auto": {
    "wip": 2,
    "l0": ["claude:opus"],
    "l1": ["claude:opus", "agy"]
  }
}
```

### 4. 最小可信计算基与 5 维健康流形（`cli/kernel.js` + `cli/manifold.js`）

系统安全最令人心醉的瞬间，是把你必须信任的代码浓缩成一颗小到一眼望穿的钻石。[`cli/kernel.js`](cli/kernel.js) 就是这座 **214 行、零外部依赖**的最小可信计算基（TCB）。它只读 git 底层事实（强制锁死 `--literal-pathspecs`、`--no-ext-diff`、`--no-textconv`、`--no-renames`）与线程声明边界，不看半句主观自述。

每一条候选分支在签出 `proof` 之前，必须连闯**五道有序门禁**：

1. **第一关：三级代码即策略（[`cli/policy.js`](cli/policy.js) + [`cli/kernel.js`](cli/kernel.js)）：** 严格在合并*前*按 `main` 上的规则定档，分支永远无法给自己降档：

| 档位 | 命中路径（以 Loomr 自身为例） | 门禁 |
| --- | --- | --- |
| **`docs`** | 仅根目录 `*.md`、`docs/` 或 `preview.png` | 快速门禁（`tests/public-surface.test.js`） |
| **`standard`** | 其他代码改动 | 完整 `check` |
| **`critical`** | `cli/guard.js`、`cli/policy.js`、`cli/kernel.js`、`cli/contract.js`、`cli/manifold.js`、`cli/cache.js`、`scripts/harness.sh`、`install.sh`、`.loomr/contract.json` | 完整 `check` + 人工签批（`--ack-critical`）；**自主合并一律硬拒** |

2. **第二关：默认拒绝（Fail-Closed）的 `OWNS` 能力边界：** 每一个变动路径都必须严丝合缝落在 `--owns`（或 intent 正文的 `OWNS:` 列表）之内。未声明或留空 `OWNS`？直接全量拒放。
3. **第三关：Goodhart V2 测试 diff 数学不变量（`checkGoodhart`）：** 剥离测试 diff 两侧的全部注释与字符串字面量，硬性守住七条结构不变量：
   - 零新增跳过测试（`.skip`、`.todo`、`xtest`/`xit`/`xdescribe`、`skipIf(true)`、`if(false)`），
   - 零空壳测试体（`test("", () => {})`），
   - 零永不失败的重言式断言（`expect(x).toBe(x)`、`expect(true).toBeTruthy()`、`assert(true)` 等），
   - 零注释掉断言（有效断言减少同时注释内断言增多），
   - 整个 diff 内测试总数零净下降（跨文件重构搬测试畅通无阻，丢测试一律打回），
   - 零无替代删除测试文件，
   - 零静默缩水断言（未增新测试却少掉 2 条及以上断言）。
4. **第四关：5 维健康流形（[`cli/manifold.js`](cli/manifold.js)，57 行，0 import，0 I/O，~0.1 µs 评分）：** 退后半步，欣赏这道门禁纯粹到发光的数学美感。不碰网络、不读时钟、不花一个 LLM token，`cli/manifold.js` 直接解析 `git diff --numstat`（自动排除构建产物 `web/dist/index.html`，同步计算以 bit 计量的香农文件变更熵），在 **~0.1 微秒**内将分支投射到 **5 维健康流形**上完成裁决：
   - **三维历史统计流形轴：** 取 `main` 最近 **80 个非合并提交**（满 10 个生产代码提交即拟合基线），用抗离群点的 **中位数 + MAD**（修正 z 分数 `modZ = 0.6745 * (x - median) / MAD`，附带最小离散底线 `{files: 1, logLines: ln(2), dirCount: 1}`）构筑 **3.5σ 统计门禁**（`zThreshold = 3.5`，严于 3σ）：**触及文件数**、**对数级改动行数（`log1p(rawLines)`）**与**跨越目录数**。
   - **两道零基线结构红线：** 哪怕是第一天新建的仓库也即刻生效——**未测大块生产代码**（改动 `≥ 150` 行生产代码且 `0` 行测试改动）与**巨型重写**（总改动 `≥ 1500` 行）。
   - 正常特性 0.1 微秒丝滑过闸，真正偏离仓库自然形态的异常分支自动温柔暂停交由人眼把关——同时 `tests/purity.test.js` 永久担保 `cli/manifold.js` 永远保持零 I/O 纯算术。
5. **第五关：可选单调语义刹车（[`cli/decide.js`](cli/decide.js)）：** 默认关闭。启用 `decision.provider`（如 `gemini-decision-2`）后严格排在*最后*审视改动路径、diff stat、标题与 `OWNS`。绝对单向：只能把 `standard` 升至 `critical`（`policy.js`）或把过关分支优雅刹停为 `hold`（`kernel.js`），永远不能降档或推翻确定性拒绝。任何报错或超时自动平稳回落到确定性底线。

五关全绿后，调谐器还会验证 worker 的 worktree 精确停在 `proof.head` 且工作区纤尘不染（`git status --porcelain == ""`），剥离 `FEED_FILE` 后实跑 `contract.check`，通过后才正式签发 `proof`。

- **串行交付与独立会话自我发布：** 持证分支经 `contract.deliver` 串行合入 `main`（在 `serve` 下自动交由独立会话 `handoffShip` 执行，让 Loomr 交付自己并重启 `serve` 时也丝毫不中断）。无论是 `loomr init` 默认合并脚本还是 Loomr 自身交付脚本，永远不自动 push 远端。
- **远端引用兜底的优雅退役（[`cli/retire.js`](cli/retire.js)，59 行）：** 极致的体验必须贯通到收尾最后一毫秒。面对 PR 与 squash-merge 协作仓库，`worktreeGuard` 用一条晶莹剔透的 git 命令锁死安全性：
  `git rev-list --count HEAD --not --exclude=<branch> --branches --exclude=*/HEAD --remotes`
  只要提交已经稳稳落在**其他本地分支**或**任意 `refs/remotes/*` 远端跟踪引用**上（自动排除符号别名 `*/HEAD`，并以完整分支名解析杜绝同名 tag 伪装备份），已验 worktree 即可干净回收，彻底告别手工 `--force`；而任何一笔尚未备份的本地提交，依然固若金汤、绝不误删。
- **2 连败熔断器与 `auto_hold` 队列：** 任何非 L2 的 `BLOCKED` 线程瞬间拉响整仓安灯绳。连续 2 次交付或探测失败自动合闸仓库级**熔断器**（`loomr auto unpause --repo <r>` 复位）。弹尽或 `RED` 的目标完整封存在 **`auto_hold`** 现场等待审视，排查就绪即刻 `loomr auto resume <T>`。

### 5. 通用仓库契约与内容寻址动作缓存（`.loomr/contract.json` + `cli/cache.js`）

地球上任何代码仓库，只需在 `.loomr/contract.json`（`version: 1`）中写明 **4 个声明式槽位**，就能直接接入整套纯函数控制面。运行 `loomr init`，自动嗅探你的技术栈（`scripts/harness.sh`、Bun/pnpm/yarn/npm `package.json`、Python `pytest`/`uv`/`poetry`、Rust `Cargo.toml`、Go `go.mod` 或 `Makefile`）：

```json
{
  "version": 1,
  "critical": ["cli/guard.js", "cli/policy.js", "cli/kernel.js", "cli/contract.js", "cli/manifold.js", "cli/cache.js", "scripts/harness.sh", "install.sh", ".loomr/contract.json"],
  "check": "./scripts/harness.sh check",
  "deliver": "./scripts/harness.sh ship --merge \"$LOOMR_BRANCH\" --retire",
  "probe": null
}
```

- **不可篡改的裁判：** [`cli/contract.js`](cli/contract.js) 永远只通过 `git cat-file blob` 从 `main` 读取 `.loomr/contract.json`——绝不读取候选分支里的副本——并无条件将 `.loomr/contract.json` 自身锁进 `critical`。
- **Bazel 级内容寻址动作缓存（[`cli/cache.js`](cli/cache.js)，共 118 行 / 74 行核心 Merkle 与正交引擎）：** 这就是让严谨验证拥有瞬移般爽感的核心魔法。`closureKey` 基于 `git ls-tree -r --full-tree -z` 对动作闭包内每个文件在 `HEAD` 处的 mode、blob SHA 与路径，连同有序环境因子（`bun --version`、`uname -msr`、浏览器引擎路径与 Playwright 缓存列表），算出一枚 **SHA-256 Merkle 摘要**。直连 [`scripts/harness.sh`](scripts/harness.sh)（`key` → `get` → `put`，仅在验证通过且确认工作区纹丝未动后，以临时文件 + 原子 rename 写入 `~/.cache/loomr-harness`）：每当干净提交没有碰过 `web-smoke` 导入闭包——且该闭包本身由 [`tests/cache.test.js`](tests/cache.test.js) 遍历真实静态 import 持续校验——整套 **130 项无头 Playwright 浏览器回归检查**便从内容寻址凭据直出 `smoke cached`，同时确定性构建与单元测试始终实时全跑（`LOOMR_NO_CACHE=1` 可随时强制重跑浏览器验收）。
- **Golden Path 与漂移停线：** 验收与发布作为可执行代码与系统并肩演进。在 Loomr 本身，[`scripts/harness.sh`](scripts/harness.sh) 就是唯一 **Golden Path**：

| 契约 | 律法 |
| --- | --- |
| **`check`** | 任意检出或 worktree 均可运行的只读验收（构建全部落入临时目录，改动工作区即判 `RED`；`web-smoke` 闭包命中 SHA-256 凭据直出 `smoke cached`） |
| **`ship`** | 严格在 `main` 主检出收尾：策略定档 → 安装 → 重启 → 线上页面 SHA-1 逐字节核验；`--merge <branch>`、`--retire`、`--ack-critical`、`--push` 全为显式授权 |
| **`GREEN` / `RED`** | `GREEN` 钉死其证明的精确 commit；`RED` 在第一处违约瞬间停线，精确报出阶段与日志路径 |

契约发生漂移时，执行 **Drift & Stop-the-line（漂移即停线）**：响亮报错，在一个 commit 内将契约与回归测试同步修准并重跑。过时规则仅经 **Contract Pruning（契约剪枝）**退场（同一 commit 内同步移除规则与测试）。

### 6. 复利式记忆：把每一次经验锻造成代码免疫力

真正的工程速度是指数级的——让踩过一次的边界条件，从此在数学意义上永远不可能复发：

- **禁忌表（Tabu List / 负信息素）：** 走不通的路径直接以 `loomr reply <T> --dead-end "<tried X; failed because Y>"` 钉在线程上（`--kind reply` 禁用）。`loomr show` 将全部死路置顶展示，`--launch` 自动把最近 5 条注入新启动 worker 的开场提示词，让每一次探索永远踏进崭新领地。
- **2 轮验收熔断：** 同一线程连续两轮验收未过即自动停下盲目重派——请 Lead 用 `decision` 锐化验收标准或边界，或升级为 `blocked`。
- **契约棘轮与自动棘轮（[`cli/ratchet.js`](cli/ratchet.js)）：** 每次通过的 `loomr verify` 都会自动运行确定性 **2-strike 检测器**：
  - *Strike 1（单线程苦战）：* 录得 `--dead-end`、出现 ≥2 个不同 worker 证据 commit，或交出证据后被 Lead 驳回 ≥2 次。
  - *Strike 2（反复发炎的热点文件）：* 线程触及的任意生产文件，在 14 天内被 `fix` / `hotfix` / `revert` 提交或修复线程连修 ≥3 次。
  - 一旦命中，`verify` 立刻提醒，`loomr ratchet <T>` 输出完整铁证与一份手术刀级任务书，核心律令只有一句：**只写可执行回归测试或 lint 规则——不往文档里灌散文警告——并且严格证明红先于绿（red-before-green）。**

### 7. 人体工学交互面与四引擎一等公民平权

顶级的内核，必须配上一座触感如水晶体般轻盈的驾驶舱——无论眼前是 4K 宽屏，还是掌心一部手机：

- **Amp 风格自定义命名提示词与置顶快捷按钮（[`cli/prompts.js`](cli/prompts.js)，63 行 + [`web/src/prompts.jsx`](web/src/prompts.jsx)）：** 将你最锋利的常用指令收进账本旁同一份原子落盘的 `prompts.json` 提示词库——通过 `GET /api/prompts` 与 `POST /api/prompts/save` 跨所有工作区与浏览器实时共享。把高频指令一键置顶成输入框上方的胶囊按钮（支持插入草稿，或开启 `autoSend` 一触直发，同时拦截 `mousedown` 让手机软键盘纹丝不落），也可在任意位置键入 `/<slug>` 瞬间展开完整提示词全文。
- **统一 `/` 模糊自动补全（[`web/src/slash.js`](web/src/slash.js)，通过 `tests/purity.test.js` 静态纯度验证）：** 在输入框轻敲 `/` 即可在毫秒级完成仓库本地 skill 与自定义提示词的统一模糊排序——前缀匹配、词首字母缩写（如 `/db` 直击 `diagnosing-bugs`）、子序列与描述子串全覆盖，键盘飞敲与拇指点选同样顺手。
- **iOS `visualViewport` 键盘锁定（[`web/src/App.jsx`](web/src/App.jsx) & [`web/src/outline.jsx`](web/src/outline.jsx)）：** 移动端壳体实时贴合 `window.visualViewport` 的 `height` 与 `offsetTop`，失焦时自动复位页面偏移，优雅尊重双指缩放（`scale > 1.01`），并将触控输入框设为 `16px`——在 iPhone Safari 上弹起软键盘时顶栏绝不飞出屏幕、画面绝不乱跳。
- **工作区大纲（`outlines/<repo>.md`）：** 紧贴账本存放的纯 Markdown 灵感本（元数据藏于行尾 `<!-- loomr:{...} -->`），内置延迟澄清、代码独占 WORM 删除线（[`cli/outline.js`](cli/outline.js)），以及仅在 0 `BLOCKED`、0 忙碌 worker 且 Lead 空闲时才放行的 WIP 门控拉取。
- **安静 Lead 对话 + 一键安灯 Inbox：** 默认将后台 worker 汇报、`<hc>` / `<loomr>` 通知与静默工具调用叠进一枚雅致的可展开芯片（`2 notes · 4 quiet tool calls`），Herdr 桌面端与 Web 工作台全线标配。通过 Tailscale 跨设备直连，零登录繁文缛节——你的 tailnet 就是天然边界，跨源写请求一律回以 `403`。
- **四引擎一等公民平权：** **Claude Code（`claude`）、Antigravity（`agy`）、Codex（`codex`）与 Pi（`pi`）** 全员原生胜任 Lead 与 Worker，且全部具备真实代码级守卫（Claude 钩子 + `--disallowedTools`、AGY 钩子 + `--settings`、Codex `--no-daemon` + `PreToolUse` 钩子、Pi `--exclude-tools` + 托管式 `loomr-guard.ts` 扩展）。

---

## 感受 Loomr 的运行姿态

### 1. 一位全能 Lead，独立 worktree，纯净并行加速

把战役托付给一位全能 Lead，它划出清晰的 `OWNS` 边界，让 Claude Code、Antigravity（`agy`）、Codex 或 Pi 在各自专属的 git worktree 中全速推进——多路并进，永不互相牵绊。

左侧栏一眼揽尽所有工作区、Lead 与实时 worker。满目绿灯自在巡航，你的目光只需精准落向偶尔亮起的那一枚红色 `!`。

### 2. 安静 Lead 对话——纯信号、置顶提示词、指尖 `/` 补全

**Quiet Lead chat** 把每一波后台 worker 进度、`<hc from="...">` 通知与常规工具调用收拢为一枚简洁的可展开标签（`2 notes · 4 quiet tool calls`）。随时点开查看全量遥测；收起时整个画布清澈如镜——只有你与 Lead 的 1:1 直线对话、触手可及的置顶快捷提示词按钮，以及一键呼出全部本地 skill 与提示词的 `/` 模糊补全。Herdr 桌面端与 Web 工作台默认全开。

### 3. 桌前口袋，一键定夺，iOS 稳如磐石

每当 worker 或 `L2` 边界抵达真正需要人类品味的路口，它都会立刻以结构化裁决卡片浮现在 Chat 与 Inbox——选项清清楚楚、推荐项醒目高亮。轻轻一点，裁决刻入账本、全舰继续提速；无论是桌前的 Herdr，还是通勤路上掌中的 iPhone，经 iOS `visualViewport` 锁定的移动端界面在软键盘弹落间始终纹丝不动。

<p align="center"><img src="assets/readme-mobile.png" width="320" alt="手机上的 Loomr：一张待决卡片，两个选项，其中一个标为推荐，下方是输入框"></p>

### 4. 用密码学证明说话

每一条完成的分支都手握硬凭据抵达——精确命令、退出码与 commit SHA——经由 `cli/kernel.js`、57 行 5 维健康流形与仓库契约层层验真。只有针对同一 commit 录得通过的验收，线程才会点亮 `VERIFIED`。展开任意线程，从最初灵光到最终证明的不可变铁链尽收眼底。

<p align="center"><img src="assets/readme-ledger.png" width="900" alt="一条已验证线程的事件链：intent、dispatched、progress，以及带命令、exit 0 和 commit 的 evidence"></p>

### 5. Outline：随时接住灵感闪电，绝不惊动巡航节奏

最闪光的念头往往不期而至。每个工作区在账本旁都备有一份专属 Markdown 大纲（`outlines/<repo>.md`）——Web 右侧栏、手机顶栏、Herdr 面板或 `loomr outline add` 随时落笔：

- **恰到好处的澄清：** 想法静静安放，待你发送或排队时，Lead 才勘察真实代码库、复述目标与验收，等你点头再启航。
- **WIP 门控空闲拉取：** 仅当仓库 0 条 `BLOCKED`、0 个忙碌 worker 且 Lead 空闲时，`loomr serve` 才顺滑接进下一条排队项。
- **代码独占的 WORM 删除线：** 已投递条目留在原位并由投递代码刻下删除线——页面保存永远无法伪造、抹除或篡改已发记录（整行删除除外）。

---

## 三分钟起飞

三分钟，从空白终端跃升至轨道高度——点亮带硬守卫的 Lead 与整套纯函数控制面。任选你的起飞姿势：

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

装完后跑它交回的命令，再按下面[手动接线](#方式二手动接线)第 4 步推开你的驾驶舱。

### 方式二：手动接线

**先装 Herdr 与 `herdr-core`（`hc`），再装 Loomr 和原生 Herdr mod。** Loomr 保持极致纯粹，两样都不捆绑：`hc` 负责让 Agent 终端跨重连持久在线，Herdr 桌面应用承载原生 `loomr` mod。

前置条件：macOS 或 Linux、[Bun](https://bun.sh)，以及至少一个 Agent CLI——Claude Code（`claude`）、Antigravity（`agy`）、Codex（`codex`）或 Pi（`pi`），全员皆可担任 Lead 或 worker。

**1. 安装 Herdr、`hc` 与 Bun**

- **Herdr 桌面应用：** 前往 [herdr.dev](https://herdr.dev) 下载。
- **`herdr-core`（`hc`）：** 运行下方安装脚本，确认 `hc --version` 有回应。
- **[Bun](https://bun.sh)：** 用于编译原生 `loomr` 二进制。

```sh
curl -fsSL https://releases.herdr.dev/core/install.sh | sh
```

**2. 克隆一次，全套就位（CLI + 原生 Herdr mod）**

```sh
cd ~ && git clone https://github.com/victorGPT/loomr.git && cd loomr && ./install.sh
```

一份仓库完整承载 CLI 与原生 `loomr` mod。请保留在 `~/loomr`——你的不可变账本就位于 `~/loomr/.state/feed-v2.jsonl`——并确保 `~/.local/bin` 在 `PATH` 中。

**3. 锁定仓库契约并启动 Lead**（在 Herdr 终端内执行）

```sh
cd ~/your-repo
loomr init          # 按技术栈生成 .loomr/contract.json — 审阅后提交到 main
loomr lead          # 自动选用已装 CLI；或显式指定：--agent claude|agy|codex|pi
```

**4. 打开你的驾驶舱**

- **桌面端：** 将 Herdr 切换至 `loomr` 布局。
- **手机、平板或远端设备：** 运行 `loomr serve`，访问 `http://127.0.0.1:4200`。经 Tailscale 跨设备直连可用 `loomr serve --host <tailnet IP>`，或给 `127.0.0.1` 套上 `tailscale serve`。零登录冗杂：tailnet 就是访问边界，跨源写请求一律 `403`。

现在，把你的下一个宏大构想交给 Lead。

| 标签页 | 装着什么 |
| --- | --- |
| **Chat** | 你与 Lead 的 1:1 专线；文字、截图、置顶快捷提示词按钮与 `/` 技能/提示词模糊补全 |
| **Inbox** | 只放等你拍板的决定与 `L2` 门禁；推迟 `1d` 或 `3d` 到点自动回弹 |
| **Threads** | 全部工作线程，瞬时检索；点 `Quote` 直接把线程引用送入 Chat 输入框 |
| **Outline** | 按工作区隔离的暂存大纲（`outlines/<repo>.md`）；手机端从顶栏轻点展开 |

<details>
<summary><b><code>install.sh</code> 触及的每一个字节（100% 透明）</b></summary>

- 以临时文件 + 原子 rename 编译 `bin/loomr`，软链到 `~/.local/bin/loomr`，附带别名 `loom` 与 `feed`。
- 将布局（`layouts/loomr.json`）和 mod（`mods/loomr`、`mods/spec01-panel`）软链进 `~/.config/herdr-app`，并清理旧版失效链接。无需额外克隆；`LOOMR_MOD_SRC=<目录> ./install.sh` 可指向其他 mod 副本。
- 缺少 `flockbook-modfeed` 时，从 [Flockbook release](https://github.com/minchenlee/flockbook/releases/latest) 拉取并经 SHA256 校验落盘至 `~/.config/herdr-app/flockbook/bin`（仅此单个二进制，绝不安装 Flockbook 的 mod、layout 或 theme）。离线安装运行 `LOOMR_SKIP_MODFEED=1 ./install.sh`；联网后重跑 `./install.sh` 即可恢复 Chat 读会话。
- 执行 `loomr guard install`：向 `~/.claude/settings.json` 写入 `PreToolUse`、`Stop`、`SessionStart` 钩子；在已装对应 CLI 时向 `~/.gemini/config/hooks.json`（AGY）与 `~/.codex/hooks.json`（Codex）写入 `PreToolUse` 钩子；存在 Pi 时写入 `~/.pi/agent/extensions/loomr-guard.ts`。
- `~/.claude/skills` 与 `~/.agents/skills` 存在时，软链 `loomr` 和 `lead` 两份 skill。

重复运行完全幂等，[卸载](#干净卸载零残留)可逐行精准复原。

</details>

### 配置你的 Agent 与模型

零厂商绑定。不写配置时，Loomr 自动选用 `PATH` 上首个可用 CLI（Lead 顺位：`agy`、`claude`、`codex`、`pi`；worker 顺位：`claude`、`codex`、`agy`、`pi`）。想锁定引擎组合、按角色混搭前沿模型或配置多模型赛马，将下面任意片段写入 `~/.config/loomr/config.json`：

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

**只用 Antigravity（`agy`）**

```json
{
  "lead":   { "agent": "agy" },
  "worker": { "agent": "agy" }
}
```

**混搭：AGY 领航，Claude Code 冲锋——并开启自主交付 `auto`（`L0` / `L1` / `wip`）**

```json
{
  "lead":   { "agent": "agy" },
  "worker": { "agent": "claude", "model": "opus" },
  "auto":   { "wip": 2, "l0": ["claude:opus"], "l1": ["claude:opus", "agy"] }
}
```

`model` 可省略，默认走对应 CLI 自己的缺省模型。唯一例外是 `claude` worker（以及 `auto.l0` / `auto.l1` 里的 `claude` 槽位），必须显式声明模型。

```sh
loomr config                          # 一眼看清 Lead / worker / decision / auto 生效值与来源
loomr config set worker.agent codex   # 不碰 JSON 文件，单键切换
```

- **严格优先级，自顶向下：** `--agent` / `--model` 命令行参数 → 环境变量 `LOOMR_LEAD_AGENT`、`LOOMR_LEAD_MODEL`、`LOOMR_WORKER_AGENT`、`LOOMR_WORKER_MODEL` → 配置文件（`LOOMR_CONFIG` 可改路径）→ `PATH`。
- **模型稳稳绑定对应引擎：** 使用上述 Claude 配置时，`loomr lead --agent codex` 只启用 Codex 自己的默认模型，绝不跨引擎串味。
- **跨厂商校验在启动前拦截：** `--agent agy --model claude-opus-5-5-high` 在建线程或切 worktree 之前立刻清晰报错并指明正确 agent。**Pi** 贯通全厂商模型，不设厂商围栏。
- **可选单调决策模型：** 默认关闭。配置 `decision.provider`（如 `gemini-decision-2`，或环境变量 `LOOMR_DECISION_PROVIDER`）与 API key，即可开启 `cli/kernel.js` 第五关与 `cli/policy.js` 的单向语义刹车；再配齐 `decision.light_model` 与 `decision.heavy_model`，`--launch` 未传 `--model` 时还可按任务量级自动选模。

---

## 常用命令

Loomr 纯函数控制面的每一根操纵杆，都是一条锋利可组合的 Unix 风格 CLI 命令——既由 Lead 与 worker 驱动，也随时任你亲手操控。

| 命令 | 做什么 |
| --- | --- |
| `loomr init [--dir <path>] [--force]` | 探测技术栈并生成 `.loomr/contract.json`；审阅后提交至 `main` |
| `loomr lead [--agent agy\|claude\|codex\|pi] [--model <m>] [--name <label>]` | 拉起当前仓库带 L0 `brief` 热启动与硬守卫的单一 Lead |
| `loomr ls [--repo <r>] [--filter blocked\|live\|all]` | 列出线程，blocked 永远置顶（支持 `--ready`、`--stale`、`--all`） |
| `loomr show <T> [--since <id>] [--full]` | 查看推导状态、禁忌死路与事件链（`loomr body <event_id>` 读 >1 KB 正文） |
| `loomr post --repo <r> --title "..." --launch --model <m>` | 发线程并立刻在独立 git worktree 中启动 worker |
| `loomr post --repo <r> --title "..." --auto --tier L0\|L1\|L2 --owns <p1,p2>` | 把目标交给自主调谐器（默认 `L0`；`L0`/`L1` 必须写 `--owns`） |
| `loomr apply [<file>\|-] [--repo <r>] [--dry-run]` | 将已批准的多步 JSON 计划原子化落盘为自主目标 DAG |
| `loomr reply <T> --kind evidence\|blocked\|decision\|progress` | 交硬证据（`--cmd "..." --exit 0 --head <sha>`）、弹审批卡（`--blocked-kind needs_input\|awaiting_approval --option A --option B --recommend A`），或记禁忌死路（`--dead-end "<tried X; failed because Y>"`，`--kind reply` 禁用） |
| `loomr verify --repo <r> --head <sha> --cmd "..." --exit 0 --retire` | 签发 commit 验收（对应线程变 `VERIFIED`、自动跑 2-strike 棘轮检测，`--retire` 同步回收终端与 worktree） |
| `loomr retire [<T>\|--all] [--dry-run] [--force]` | 回收已验/已退线程的终端与 worktree，同时识别本地分支与 `refs/remotes/*` 远端备份（`cli/retire.js`） |
| `loomr ratchet <T> [--files <a,b>] [--repo-dir <d>]` | 运行单线程 2-strike 坑位扫描，命中即吐出红先于绿回归测试任务书 |
| `loomr auto status\|tick [--repo <r>] [--dry-run]` | 查看所有自主目标的实时能量（`E4`–`E0`）、正交证明批次与下一步动作，或手动推一拍 |
| `loomr auto hold\|resume <T>` · `auto pause\|unpause --repo <r>` | 挂起/恢复单个目标（`--reason "..."`），或冻结/解冻整仓（同时复位 2 连败熔断器） |
| `loomr outline [read]` · `outline add <text>\|- [--queue]` | 读或追加 `outlines/<repo>.md`（`--queue` 接入 WIP 门控空闲拉取） |
| `loomr withdraw <T> [<reason>]` | 永久退役一条线程（追加不可变事实，绝不篡改历史） |
| `loomr serve [--host 127.0.0.1] [--port 4200]` | 启动 Web/手机驾驶舱、提示词库、Outline 空闲拉取与 10 秒调谐主循环 |

直接在终端里跑通一轮完整闭环：

```sh
loomr post --repo your-repo --title "修复登录跳转" --body "bun test 通过即完成" --launch --model opus
loomr ls
loomr show <T>
loomr verify --repo your-repo --head <sha> --cmd "bun test" --exit 0 --retire
```

关于 `loomr lead` 的核心事实：

- **一仓一位 Lead：** 已有 Lead 在线时再跑 `loomr lead` 自动拒绝并指明对方终端；刻意交接时传 `--force`。
- **四引擎代码级编辑边界：** `claude` 禁掉 `Edit,Write,NotebookEdit`，`agy` 禁掉 `write_file(*)`，`pi` 排除 `edit,write`，`codex` 以 `--no-daemon` 跑在 `PreToolUse` 钩子之后。
- **随时改名：** `loomr lead rename <terminal> --name <label>`，或在 Web 侧栏、Herdr 侧栏直接双击。
- **别名：** `loomr orch` 与 `LOOMR_ORCH_AGENT` 同样畅通。

运行 `loomr --help` 查阅完整命令、参数与环境变量手册。

---

## 干净卸载，零残留

真正优雅的系统，退场时和登场时一样干净利落。`uninstall.sh` 像精密倒放一样逐行撤销 `install.sh`——动手前还能先让你预览每一个触碰点。

```sh
./uninstall.sh --dry-run       # 预演将移除或恢复的每一项，绝不改任何文件
./uninstall.sh                 # 逐项撤销 install.sh；完好保留 .state（线程与历史）
./uninstall.sh --purge-state   # 连同 .state、bin/ 与 Herdr 里 Loomr mod 的数据一并清空
```

它**只动** Loomr 自己安放的零件：指向 Loomr 仓库（或已链接 `loomr` mod）的符号链接、带自有标记的旧版 `loomr-flockbook` 副本、Claude Code / AGY / Codex / Pi 中的 `loomr guard` 钩子与扩展、`keys.json` 中写过的条目，以及存在时的 `com.local.loomr-serve` launchd 服务。聊天辅助程序 `flockbook-modfeed` 仅在确由 Loomr 安装且之后未安装过 Flockbook 本体时才会删除。**Herdr 自带 mod（含 Flockbook 自己的 `mods/flockbook`）与机器上的任何其他文件一律零触碰。** 未识别项全部打印 `keep` 原封保留，你的 `~/.config/loomr/config.json` 亦完整无损。

---

## 基于与致谢

清澈的基石，耀眼的工艺，每一份功劳全额致敬：

- **[Herdr](https://herdr.dev) 与 [`herdr-core`（`hc`）](https://github.com/herdrdev/herdr-core)**：持久终端运行时与桌面宿主，托起 Loomr 的实时 Agent 会话与原生 `loomr` mod。
- **[Flockbook](https://github.com/minchenlee/flockbook)**，作者 Minchen Lee（MIT，见 [`mods/loomr/LICENSE`](mods/loomr/LICENSE)）：Loomr 原生 Herdr mod（`mods/loomr`）fork 自此上游项目。Chat 亦通过 Flockbook 的 `flockbook-modfeed` 辅助程序读取 Agent 会话，缺少时由 `install.sh` 经 SHA256 校验从 Flockbook release 拉取。
- **[Kubai Icons](https://github.com/kubai087/kubai-icons)**，作者 Kubai087：Loomr Web 工作台与原生 Herdr mod 共用的线性 UI 图标系统。
- **Loomr** 铸造了整座纯函数控制面：只追加事件账本（`feed-v2.jsonl`）、带 `orthogonalBatch` 的无状态水平触发调谐器（`cli/reconciler.js`）、214 行独立验证内核（`cli/kernel.js`）、受 `tests/purity.test.js` 静态封印的 57 行纯函数 5 维健康流形（`cli/manifold.js`）、直连 `scripts/harness.sh` 的 Bazel 级 Merkle 动作缓存（`cli/cache.js`）、通用仓库契约（`.loomr/contract.json`）、远端兜底 PR 优雅退役（`cli/retire.js`）、原子化 DAG 流水线（`loomr apply`）、四引擎 Lead 与停机守卫（`cli/guard.js`）、禁忌表 + 自动棘轮复利记忆（`cli/ratchet.js`）、工作区 WORM 大纲、Amp 风格命名提示词库（`cli/prompts.js`），以及 iOS 就绪的 Web/手机驾驶舱。

---

Agent 协议、事件结构与状态规则：[AGENT.md](AGENT.md)。
许可证：[MIT](LICENSE)，Copyright (c) 2026 victorGPT。
