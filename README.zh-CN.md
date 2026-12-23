<p align="right"><a href="README.md">English</a> · <b>简体中文</b></p>

<p align="center"><img src="assets/loomr-logo.svg" width="160" alt="Loomr"></p>
<h2 align="center">给编码 Agent 铺设的高铁轨道——正因为每一毫米轨距、道岔和闭塞信号都提前锁死，四个模型才能把油门踩到底全速飞奔。</h2>
<p align="center">高铁能跑到 320 公里，不是靠司机小心慢开，而是靠脚下精密到毫米的轨道与自动闭塞信号。Loomr 用纯 JavaScript 铺好这套轨道：Claude、Codex、AGY 与 Pi 在各自沙箱股道里全速飞奔，真实测试信号灯自动放行下一区间，线上探针核验到站，你只需在手机上决定下一站去哪。</p>

<p align="center"><img src="assets/readme-hero.png" width="960" alt="Loomr 工作台：左侧是工作区与运行中的 worker，中间是与 Lead 的对话和待决卡片，右侧是线程列表"></p>

<p align="center">Loomr 把 <strong>Lauren Tan（<code>@poteto</code> / 土豆姐）</strong>的 <strong><code>pstack</code></strong> 纪律——<em>把教训写进结构，而非散文；先扎深，再并行</em>——落成你本机上 8,762 行纯 JavaScript。没有服务器集群，没有 Docker 堆栈，也没有靠大语言模型猜前方区间是否净空的监工。每个 worker 锁在独立 worktree 的 OS 沙箱股道里全速推进，一份单文件内嵌 SQLite WAL 数据库（<code>loomr.db</code>）把每项任务与 commit SHA、实测退出码和通道绑定的人工裁决逐一联锁。</p>

<p align="center">基于 <a href="https://herdr.dev">Herdr</a>（<a href="https://github.com/herdrdev/herdr-core"><code>hc</code></a>）构建 · 桌面 mod fork 自 <a href="https://github.com/minchenlee/flockbook">Flockbook</a>（MIT）· 内联 Mermaid 由 <a href="https://github.com/obsidianmd/pele">Pele</a> 渲染</p>

<p align="center"><a href="#实战走查"><b>实战走查</b></a> · <a href="#三分钟上手"><b>快速上手</b></a> · <a href="#工作原理"><b>工作原理</b></a> · <a href="#硬数字"><b>硬数字</b></a> · <a href="#常用命令"><b>常用命令</b></a> · <a href="#零残留卸载"><b>卸载</b></a></p>

<a id="实战走查"></a>
## 看一项任务怎么跑完

**1. 你只跟一位 Lead 对话，每个 worker 走各自的沙箱股道。** 打开桌面 Herdr 或手机 Web 驾驶舱，把目标告诉当前仓库的 Lead。守卫钩子拦住 Lead 改源码，也把单次读源码卡在 80 行以内。Lead 转而开一条 **thread**（带明确 `OWNS:` 路径清单的任务线程），在禁写隔离的独立 clone（macOS 用 `sandbox-exec`，Linux 用 `bwrap`）里拉起编码 Agent。worker 碰不到你的主工作区，也不能直写账本；它的回复落进本地 outbox，由宿主统一收割进 `loomr.db`。

<p align="center"><img src="assets/readme-mobile.png" width="320" alt="手机上的 Loomr：一张待决卡片，两个选项，其中一个标为推荐，下方是输入框"></p>

**2. 不可逆的取舍落进你的口袋，且只有该通道能批准。** 常规进度默认折叠。一旦改动碰上 8 个关键文件之一或需求互相冲突，Loomr 就在 **Inbox** 停泊一张卡片，列出具体选项与 commit SHA。你在 Web 页面或 Herdr 面板轻点 **Approve（批准）** 后，请求经 `POST /api/reply` 把裁决绑定到该卡片与确切提交（命令行 `loomr reply --role human` 直接以退出码 2 拒绝）。手机端右下角的双区 **Radial Ring（径向环）** 把各工作区扇形铺在拇指边，下方紧贴 Focus 静音开关与明暗主题切换；桌面端则把 Focus 放在 Chat 顶栏。Markdown 消息里的 Mermaid 代码块经 [`obsidianmd/pele`](https://github.com/obsidianmd/pele) 直接渲染为贴合主题的内联 SVG。

<p align="center"><img src="assets/readme-ledger.png" width="900" alt="已验证线程事件链：intent、dispatched、progress，以及带命令、exit 0 和 commit SHA 的 evidence"></p>

**3. 拿证据说话，落地后继续盯着线上。** worker 用 `loomr submit` 一步收尾：提交改动、运行仓库验收脚本，只要标红就回滚提交。`loomr verify --thread <T> -- <argv>` 在包含该提交的干净检出里亲自跑验收命令，把实测退出码与树状态记进 `loomr.db`（拒收 `--cmd`/`--exit` 自报结果）。[`scripts/harness.sh`](scripts/harness.sh) `ship` 在合入关键改动前从 `main` 调用 `loomr approved --head <sha>`，没有针对该确切提交的人工批准就绝不动 `main`。改动触及 `observe_paths` 或汇合 2 条及以上依赖时，线程留在 **OBSERVING**，等线上探针确认真实服务没出偏差才放行下游。

<a id="三分钟上手"></a>
## 三分钟上手

**方式一：让你的 Agent 亲手装。** 贴给 Claude Code、Codex、Antigravity（`agy`）或 Pi：

```text
帮我在这台机器上安装 Loomr，按顺序一步步来。任何一步失败或输出出现 "refuse:" 就停下来给我看输出。
1. 检查 `hc --version` 和 `bun --version`。缺少则安装：hc 用 `curl -fsSL https://releases.herdr.dev/core/install.sh | sh`，bun 按 https://bun.sh 安装，并提醒我若需桌面布局从 https://herdr.dev 装 Herdr 桌面应用。
2. 克隆 https://github.com/victorGPT/loomr.git 到 ~/loomr（若已是 Loomr 仓库则 `git pull --ff-only`），在 ~/loomr 里运行 `./install.sh`。
3. 确认 ~/.local/bin 在 PATH 中，运行 `loomr config` 并告诉我 Lead 和 worker 的 agent 与模型；若 worker 模型为 unset，先问我选哪个再用 `loomr config set worker.model <模型>` 保存。
4. 不要自己启动 Lead。把在 Herdr 终端里运行的完整命令给我：`cd <我的仓库> && loomr lead`（换默认 agent 时再加 --agent）。
```

**方式二：手动三步接线。** 需要 macOS/Linux、[Herdr](https://herdr.dev) + [`hc`](https://github.com/herdrdev/herdr-core)、[Bun](https://bun.sh)，以及 `claude`、`codex`、`agy`、`pi` 任一 CLI：

```sh
curl -fsSL https://releases.herdr.dev/core/install.sh | sh                                # 1. herdr-core（Herdr: herdr.dev，Bun: bun.sh）
cd ~ && git clone https://github.com/victorGPT/loomr.git && cd loomr && ./install.sh      # 2. CLI、Herdr mod、skills 与守卫钩子（~/.local/bin 在 PATH 中）
cd ~/your-repo && loomr init && loomr lead                                                # 3. 锁定 .loomr/contract.json 并在 Herdr 启动 Lead
```

桌面端在 Herdr 切到 `loomr` 布局；手机或浏览器运行 `loomr serve`（`http://127.0.0.1:4200` 或 `--host <tailnet IP>`）。

| 标签页 | 在这里做什么 |
| --- | --- |
| **Chat** | 与本仓 Lead 的 1:1 专线；常规回报与增量摘要默认折叠 |
| **Inbox** | 只放等你拍板的决策与关键变更审批卡 |
| **Threads** | 账本里的全部任务，经 SQLite FTS5 秒搜，一键引用进 Chat |
| **Outline** | 按工作区隔离的大纲（`outlines/<repo>.md`），Lead 空闲时按序拉取排队条目 |

<details>
<summary><b><code>install.sh</code> 会在本机触及什么</b></summary>

- 编译 `bin/loomr` 并软链 `~/.local/bin/loomr`（`loom`、`feed`）。
- 软链 `layouts/loomr.json`、`mods/loomr`、`mods/spec01-panel` 至 `~/.config/herdr-app`，缺少时下载 SHA256 校验的 `flockbook-modfeed`。
- 为已装 CLI（`claude`、`agy`、`codex`、`pi`）挂载 `loomr guard` 钩子或扩展，并软链 `loomr` 与 `lead` skills。可重复执行，`./uninstall.sh` 逐项复原。

</details>

<details>
<summary><b>配置 Agent 与具名 worker 档案（<code>~/.config/loomr/config.json</code>）</b></summary>

### 配置你的 Agent 与模型

无配置时自动选 `PATH` 上首个可用 CLI。可直接改文件、跑 `loomr config set|apply`，或在 **Settings → Edit with Lead** 口述修改：

```json
{ "lead": { "agent": "claude", "model": "opus" }, "worker": { "agent": "claude", "model": "opus" } }
```
```json
{ "lead": { "agent": "codex" }, "worker": { "agent": "codex" } }
```
```json
{ "lead": { "agent": "agy" }, "worker": { "agent": "agy" } }
```
```json
{ "lead": { "agent": "agy" }, "worker": { "agent": "claude", "model": "opus" },
  "workers": [{ "name": "docs", "agent": "claude", "model": "sonnet", "when": "docs and small fixes" }, { "name": "deep", "agent": "codex" }] }
```

优先级：CLI 参数 → `LOOMR_*` 环境变量 → `config.json` → `PATH`。`claude` worker 须指定 `model`；跨厂商错配启动前即拒绝（`pi` 通吃全厂商）；`decision.provider` 在 [`cli/policy.js`](cli/policy.js) 中开启可选的 `standard → critical` 单向升级及 `--launch` 轻/重模型路由。用 `loomr config --schema` 查看完整规则。

</details>

<a id="工作原理"></a>
## 工作原理

### 把 `pstack` 原则写成可执行代码

Loomr 把 Lauren Tan（`@poteto` / 土豆姐）的 `pstack` 铁律写成拦得住捷径的程序：

| `pstack` 原则 | Loomr 里的可执行代码 |
| --- | --- |
| **把教训写进结构，而非散文**（*Inverted Trust Pyramid*） | [`cli/guard.js`](cli/guard.js) 用 `PreToolUse` / `Stop` 硬钩子封死 Lead 改文件；[`tests/layers.test.js`](tests/layers.test.js)、[`tests/acyclic.test.js`](tests/acyclic.test.js)、[`tests/purity.test.js`](tests/purity.test.js) 守住分层与纯度；2-strike 自动棘轮（[`core/ratchet.js`](core/ratchet.js)）把反复踩坑压成回归测试。 |
| **拿证据说话，不看散文**（*Show Me Your Work*） | `loomr verify -- <argv>`（[`cli/commands.js`](cli/commands.js)）在干净检出里亲自跑验收并绑定 `head`、`tree` 与实测 `exit`；[`scripts/harness.sh`](scripts/harness.sh) 没有 `loomr approved --head <sha>` 拒绝合入关键提交；线上 `OBSERVING` 探针（[`scripts/observe.sh`](scripts/observe.sh)）验过真实运行态再放行下游。 |
| **省上下文，少废话**（`/no-prose`） | SQLite 原生渐进披露（`brief --after <seq>`、30 行上限 `ls`、`show` 信号折叠 + `OWNS:`、不存副本的 FTS5 `snippet()`）、Lead 80 行源码读片上限与前缀缓存友好的提示词。 |
| **先扎深，再并行**（*100x invariants & property testing*） | `sandbox-exec` 与 `bwrap` 把 worker 关进私有 clone；`OWNS:` 限定每条线程的改动范围（`loomr apply` 原子落库 DAG）；故障仿真（[`tests/dst.test.js`](tests/dst.test.js)：默认 100 轮 × 80 步、3,830 条事件、14 个故障注入检测器、0 不变量违背）直接锤炼真实的 Lead、worker、人工与 `serve` 路径。 |

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/architecture-dark.svg" />
    <img src="assets/architecture-light.svg" width="960" alt="Loomr 纯代码确定性控制面架构图" />
  </picture>
</p>

| 层级 | 它做什么 |
| --- | --- |
| **1. 单文件 SQLite WAL 账本（`loomr.db`）** | `meta`、`events`、`blobs`、物化 `threads_raw`/`threads`/`verifies`、`kv`、`notify_queue`、`locks` 与 `events_fts` 全部原子提交进单个 `bun:sqlite` WAL 文件——零 JSONL、零 `flock`、零 Docker 或 Redis。`FOLD_VERSION = "4"` 在折叠规则升级时自动重建投影，并拒绝旧版二进制回退。`HEAD` 绑定证明、一次性空闲看门狗与 ≤ 400 字节增量摘要（`[since last turn: ...]`）让 Lead 前缀缓存常热、不被琐事打断。 |
| **2. SQL 原生渐进披露** | **L0：** `loomr ls` 把过滤、排序与默认 30 行上限直接下推 SQL（`--limit 0` 或 `--json` 取全量）；`loomr brief --after <seq>` 只吐新行并附 `seq <N>` 游标（上限 3 KB）。**L1：** `loomr show <T>` 把 `OWNS:` 与 `Dead ends:` 钉在开头，折叠被覆盖的 `progress`（`--kind progress` 展开）。**L2：** `loomr body <id>` 直读 `blobs`，`loomr search <q>` 走不存副本的 FTS5（`content=''`），以 C 级 `bm25()` 对英文词与中文 2-gram 排序并输出干净 `snippet()`——零 JS 全表扫描。 |
| **3. 实测 `verify` 与通道绑定审批** | `loomr submit` 提交改动、跑仓库验收脚本，标红即回滚。`loomr verify --thread <T> -- <argv>` 在含 `head` 的干净检出里亲自跑命令，拒收 `--cmd`/`--exit` 自报结果，记录 `head`、`tree` 与实测 `exit`，同一提交连续失败 2 次即停直到 worker 重新提交证据。审批方面，`loomr reply --role human` 直接以退出码 2（`role_is_channel`）拒绝：只有 `POST /api/reply`（Web 页面或 Herdr 面板）能批准 `awaiting_approval` 卡片，并将 `approval_of` 与 `approved_head` 绑定到该卡片与确切提交（仅卡片上唯一的 `Approve`/`批准` 选项或单词本身有效；过期或未绑定请求返回 HTTP 409）。[`scripts/harness.sh`](scripts/harness.sh) `ship` 从 `main` 读 [`cli/policy.js`](cli/policy.js) 分类，合入 8 个关键文件前强制 `loomr approved --head <tip>`。 |
| **4. OS 沙箱与 Lead 守卫** | [`cli/confine.js`](cli/confine.js) 在私有 clone 里用 macOS `sandbox-exec` 或 Linux `bwrap`（无引擎 clone）约束 worker，只读访问 `.state`，回复经宿主 outbox 收割（[`cli/serve-loop.js`](cli/serve-loop.js) 每 2 秒刷写）。[`cli/guard.js`](cli/guard.js) 用 `PreToolUse`/`Stop` 钩子拦住 Lead 改代码、把单次源码读片卡在 80 行、拒掉裸 `hc send`，并禁止 Lead 自证 `loomr observe ok`。返工熔断器在 3 轮证据 → 返工后停机，除非附 `--rethink`（≥ 20 字符）重置。 |
| **5. 线上 `OBSERVING` 与 2-strike 自动棘轮** | [`.loomr/contract.json`](.loomr/contract.json) 的 `observe`、`observe_fanin`、`observe_paths` 把已验线程留在 `OBSERVING`，`loomr verify` 按真实 git diff 复核 `observe_paths`。`loomr serve` 每 10 秒检查一次并为每个进入观察的 head 启动一次 [`scripts/observe.sh`](scripts/observe.sh)：**Boot Gate** 等 `/api/health` 跑上目标提交（或其后代）；**L1** 验 HTTP 接口、拒掉伪造 `Host` 头、跑 SQLite `PRAGMA quick_check` 与 FTS5、收活 SSE 帧并执行 CLI 查询；**L2** 在 diff 动到 `web/src/` 时跑无头 Playwright；随后 **30 秒 soak** 盯住 `errors_5xx` 与前端 `client_errors` 信标，通过交 `loomr observe ok`，异常交 `drift`（二次 drift 触发 `observe_breaker` 进 Inbox）。反复受挫由 [`core/ratchet.js`](core/ratchet.js) 压成先红后绿的回归测试。 |
| **6. 一份纯核与两套驾驶舱** | 零 I/O 的 [`core/`](core)（1,617 行，10 文件）同驱 CLI、原生 Herdr 桌面 mod（[`mods/loomr`](mods/loomr)、[`mods/spec01-panel`](mods/spec01-panel)）与 Tailscale Web/移动台（Host 校验 + 跨源 403、双区 Radial Ring、Focus 模式、`obsidianmd/pele` 内联 Mermaid SVG、`Edit with Lead` 配置）。 |

<details>
<summary><b>仓库契约（<code>.loomr/contract.json</code> — 9 个字段、8 条关键路径、6 条观察路径）</b></summary>

[`cli/contract.js`](cli/contract.js) 永远只从 `main` 读这份文件，`.loomr/contract.json` 本身恒为 `critical`。`"require_setpoint": true` 要求每条线程都声明线上设定点；`"observe_fanin": true` 只约束依赖 2 个及以上线程的扇入任务；`"observe_paths"` 约束拥有或实际触及所列路径的线程（`loomr verify` 按真实 git diff 复核，`--setpoint` 把线程送入 `OBSERVING`）。`"observe": "./scripts/observe.sh"` 在每个已验 head 进入 `OBSERVING` 时自动启动一次。**Golden Path** 纪律：**Drift & Stop-the-line** 同提交修契约与测试，**Contract Ratcheting** 只紧不松，**Contract Pruning** 仅与测试同提交退场。

```json
{
  "version": 1,
  "critical": [
    ".loomr/contract.json",
    "cli/contract.js",
    "core/contract.js",
    "cli/policy.js",
    "core/policy.js",
    "cli/confine.js",
    "scripts/harness.sh",
    "install.sh"
  ],
  "check": "./scripts/harness.sh check",
  "deliver": "./scripts/harness.sh ship --merge \"$LOOMR_BRANCH\" --retire",
  "probe": null,
  "observe": "./scripts/observe.sh",
  "require_setpoint": false,
  "observe_fanin": true,
  "observe_paths": [
    "cli/serve.js",
    "cli/orch-bridge.js",
    "cli/db.js",
    "cli/migrate.js",
    "web/src/chat.jsx",
    "web/src/data.js"
  ]
}
```

</details>

<a id="硬数字"></a>
## 硬数字

| 数字 | 实测内容 | 由谁把关 |
| --- | --- | --- |
| **8,762 行纯 JS** | `core/`（1,617 行，10 文件，零 I/O/时钟/随机）+ `cli/`（7,145 行，35 文件）；全部状态落在一个内嵌 SQLite WAL 文件（`loomr.db`，`FOLD_VERSION = "4"`） | [`tests/purity.test.js`](tests/purity.test.js)、[`cli/db.js`](cli/db.js) |
| **4 引擎，1 套 Harness** | Claude Code、Codex、AGY、Pi 共享 Lead 禁改守卫、80 行源码读片上限与 `dispatch --launch` worker 档案 | [`cli/guard.js`](cli/guard.js)、[`cli/launch.js`](cli/launch.js) |
| **1,675 通过 · 189/189 冒烟** | 105 个测试文件（21 个环境门控跳过、17,833 条断言）、确定性 `web/dist/index.html` 构建与 189/189 浏览器冒烟，统一由 `./scripts/harness.sh check` 把关 | [`scripts/harness.sh`](scripts/harness.sh) |
| **100 × 80 轮 DST 仿真** | 默认种子仿真覆盖真实 Lead、worker、人工与 `serve` 路径（`3,830` 条事件、14 个故障注入检测器、0 不变量违背、5 tick 内收敛；8 个种子逆序确定性重放） | [`tests/dst.test.js`](tests/dst.test.js) |
| **不存副本的 FTS5 + CJK 2-gram** | 原生 C 级 `bm25()` + 干净 `snippet()` 检索 `events` 与 `blobs`，SQL 下推 `ls`（30 行上限）与无状态 `brief --after <seq>`（≤ 3 KB）——零 JS 全表扫描 | [`cli/db.js`](cli/db.js)、[`tests/search.test.js`](tests/search.test.js) |
| **79 ms Biome lint** | 每次构建前扫完全部 229 个源文件（仅 correctness、suspicious、security 规则） | [`biome.json`](biome.json) |
| **0 · 0 · 0** | 环依赖、重复辅助函数、不带 URL 的散文注释全为零 | [`tests/acyclic.test.js`](tests/acyclic.test.js)、[`tests/layers.test.js`](tests/layers.test.js)、[`tests/comments.test.js`](tests/comments.test.js) |
| **8 条关键 · 6 条观察路径** | 关键路径仅在通道绑定人工批准该确切完整 commit SHA 后才可合入（`loomr approved --head <sha>`，过期或未绑定返回 HTTP 409）；`observe_paths` 与 `observe_fanin` 按真实 git diff 强制线上设定点 | [`.loomr/contract.json`](.loomr/contract.json)、[`core/contract.js`](core/contract.js) |
| **2 次失败停验 · 3 轮熔断** | `loomr verify` 同一提交失败 2 次即停直到重交证据；返工熔断器 3 轮后拦截 Lead 返工（须附 `--rethink` ≥ 20 字符）；二次 drift 触发 `observe_breaker` | [`cli/commands.js`](cli/commands.js)、[`core/ratchet.js`](core/ratchet.js) |
| **1 份纯核 · 2 套驾驶舱** | 同一份零 I/O `core/` 驱动 CLI、原生 Herdr 桌面 mod 与 Tailscale 移动/Web 工作台 | [`core/`](core) |

<a id="常用命令"></a>
## 常用命令

| 命令 | 做什么 |
| --- | --- |
| `loomr init` · `loomr lead [--agent <cli>] [--resume [<id>]]` | 生成 `.loomr/contract.json`；启动或复活本仓带守卫的 Lead |
| `loomr brief [--repo <r>] [--after <seq>]` | L0 SQL 索引简报，带无状态增量游标（`seq <N>` 尾标） |
| `loomr ls [--filter blocked\|live\|all] [--limit N]` | L0 SQL 下推线程列表（blocked 置顶，默认 30 行；`--limit 0` 或 `--json` 取全量） |
| `loomr show <T> [--since <id>] [--kind <k>] [--full]` | L1 详情：显式 `OWNS:`、`Dead ends:` 与信号折叠（`--kind progress` 展开） |
| `loomr body <id>` · `loomr search <q> [--repo <r>] [--all]` | L2 完整正文读取与不存副本 FTS5 `bm25()` + CJK 2-gram `snippet()` 检索 |
| `loomr post --repo <r> --title "..." [--owns <p>] [--setpoint "..."] [--launch]` | 开线程（可选线上设定点与 `--observe-window`），并可在 OS 沙箱里拉起 worker |
| `loomr apply [<file>\|-] [--dry-run]` | 原子提交已批准的多步 JSON DAG |
| `loomr reply <T> --kind evidence\|blocked\|decision\|progress\|reply` | 交证明、发 Inbox 审批卡或钉 `--dead-end`（沙箱内经 outbox 回写；`--role human` 退出码 2） |
| `loomr submit [<T>] -m "<msg>" --summary "<outcome>"` | worker 一步收尾：commit、跑仓库验收脚本并提交 `HEAD` 证明 |
| `loomr verify --thread <T> [--setpoint "..."] [--retire] -- <argv>` | 在含 `head` 的干净检出里亲自跑验收命令并记下 `head`/`tree`/`exit`（按真实 diff 复核 `observe_paths`）、跑自动棘轮并回收 |
| `loomr approved --head <sha> [--summary <s>]` | 核验人工是否经 `POST /api/reply` 批准了该确切完整 commit SHA（退出码 0 或 2 `approval_missing`；由 `harness.sh ship` 调用） |
| `loomr observe ok\|drift <T> --head <sha>` | 裁决 `OBSERVING` 设定点（`ok` 须带 `--summary` 加 `--witness` 或 `--url`；`drift` 退回返工） |
| `loomr outline [read]` · `outline add <text> [--queue]` | 读或排队写入 `outlines/<repo>.md` |
| `loomr config [--schema]` · `config set <k> <v>` · `config apply` | 查看或原子更新 Agent、模型与档案配置 |
| `loomr serve [--host 127.0.0.1] [--port 4200]` | 启动 Web/移动驾驶舱、2 秒 outbox 收割/看门狗/通知刷写、大纲空闲拉取与 10 秒 `OBSERVING` 探针/超时循环 |

运行 `loomr --help` 查其余命令（`retire`、`ratchet`、`decide`、`withdraw`、`supersede`、`reparent`、`prune`、`update`、`migrate` 及环境变量）。

<a id="零残留卸载"></a>
## 升级与卸载

```sh
# 升级（设 LOOMR_NO_UPDATE_CHECK=1 关闭后台版本检查）
cd ~/loomr && git pull && ./install.sh && loomr --version
launchctl kickstart -k gui/$(id -u)/com.local.loomr-serve     # 重载 Web 驾驶舱（launchd 服务）

# 仅一次：.state 里还有 feed-v2.jsonl 时（Loomr 现仅读 loomr.db）
launchctl bootout gui/$(id -u)/com.local.loomr-serve          # 先停掉 loomr serve
loomr migrate                                                 # 复制、校验、换上 loomr.db；旧文件移进备份目录
launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/com.local.loomr-serve.plist
loomr migrate --rollback <backupDir>                          # 撤销：旧文件逐字节还原

# 零残留卸载（Herdr 自带 mod 与 ~/.config/loomr/config.json 原封不动）
./uninstall.sh --dry-run       # 预演将移除或恢复的每一项，不改文件
./uninstall.sh                 # 逐项撤销 install.sh；保留 .state
./uninstall.sh --purge-state   # 连同 .state、bin/ 与 Herdr 里 Loomr mod 数据一并清空
```

## 致谢

- **Lauren Tan（`@poteto` / 土豆姐）—— `pstack`** —— Loomr「教训写进结构、先扎深再并行」控制面背后的工程方法论。
- **[Herdr](https://herdr.dev) 与 [`herdr-core`（`hc`）](https://github.com/herdrdev/herdr-core)** —— 持久终端运行时与桌面宿主，承载实时 Agent 会话与原生 `loomr` mod。
- **[Flockbook](https://github.com/minchenlee/flockbook)**，作者 Minchen Lee（MIT，[`mods/loomr/LICENSE`](mods/loomr/LICENSE)）—— 原生 `mods/loomr` 的上游基石及 SHA256 校验的 `flockbook-modfeed` 辅助程序。
- **[Kubai Icons](https://github.com/kubai087/kubai-icons)**，作者 Kubai087 —— 桌面端与 Web 共用的线性图标系统。
- **[Pele（`obsidianmd/pele`）](https://github.com/obsidianmd/pele)** —— Web 驾驶舱里贴合主题的内联 Mermaid 转 SVG 渲染器。
- **[lody.ai](https://lody.ai)** —— 键盘优先大纲工作流的灵感来源。
- **[Amp](https://ampcode.com)** —— 具名提示词与固定一键按钮的灵感来源。
- **[MiniMax Code](https://arxiv.org/abs/2612.13801)** —— 前缀缓存友好的提示词布局与 harness 效率工程，经 [@\_changyo\_](https://x.com/_changyo_/status/2133782160532210029) 分享而知。
- **[@realwezzard](https://x.com/realwezzard/status/2133202305172586791)** —— 无状态动态 Lead 寻址思路。
- **[@javsolgar](https://x.com/javsolgar/status/2133109881901130228)** —— 可选决策模型路由与升级思路。
- **[@syeerzy](https://x.com/syeerzy/status/2133493494303916538)** —— Merkle 内容寻址动作缓存（[`cli/cache.js`](cli/cache.js)）思路。
- **[@teach\_fireworks](https://x.com/teach_fireworks/status/2133505979832779212)** —— HITL 版本化审批：把人工签核绑定到不可变快照。
- **[@huangruiteng](https://x.com/huangruiteng/status/2133913552016851294)** —— Agent 优先、不打断人的 Inbox 思路。

Agent 协议与不变量：[AGENT.md](AGENT.md) · 许可证：[MIT](LICENSE)，Copyright (c) 2026 victorGPT。
