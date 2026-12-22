<p align="right"><a href="README.md">English</a> · <b>简体中文</b></p>

<p align="center"><img src="assets/loomr-logo.svg" width="160" alt="Loomr"></p>
<h2 align="center">一套纯代码驱动的多 Agent 编程 Harness。</h2>
<p align="center">让 Claude Code、Codex、AGY 和 Pi 只管在沙箱里写代码——任务编排、跑测防作弊、人工审批与合并全由纯代码把关。</p>

<p align="center"><img src="assets/readme-hero.png" width="960" alt="Loomr 工作台：左侧是工作区和运行中的 worker，中间是与 Lead 的对话和待决卡片，右侧是线程"></p>

<p align="center"><strong>纯 JS Harness · 4 引擎（Claude / Codex / AGY / Pi）· 202 行合并内核 · OS 沙箱 · 线上 OBSERVING 反馈 · 零数据库/Docker · 原生桌面 + 移动驾驶舱</strong></p>
<p align="center">基于 <a href="https://herdr.dev">Herdr</a>（<a href="https://github.com/herdrdev/herdr-core"><code>hc</code></a>）构建 · 桌面端原生 mod fork 自 <a href="https://github.com/minchenlee/flockbook">Flockbook</a>（MIT）</p>

<p align="center"><a href="#实战预览"><b>实战预览</b></a> · <a href="#三分钟上手"><b>快速上手</b></a> · <a href="#工作原理"><b>架构原理</b></a> · <a href="#硬数字"><b>硬数字</b></a> · <a href="#常用命令"><b>常用命令</b></a> · <a href="#零残留卸载"><b>卸载</b></a></p>

## 实战预览

<p align="center"><img src="assets/readme-mobile.png" width="320" alt="手机上的 Loomr：一张待决卡片，两个选项，其中一个标为推荐，下方是输入框"></p>
<p align="center"><b>桌前口袋，一键定夺。</b> 不可逆决断化作 Inbox 卡片；轻点即写入账本并推进全舰。</p>

<p align="center"><img src="assets/readme-ledger.png" width="900" alt="已验证线程事件链：intent、dispatched、progress，以及带命令、exit 0 和 commit SHA 的 evidence"></p>
<p align="center"><b>用密码学证明说话。</b> 每条合入分支绑定精确命令、退出码与 commit SHA——由 <code>cli/kernel.js</code> 对照 <code>main</code> 验真。</p>

## 三分钟上手

**方式一：让你的 Agent 亲手安装。** 贴给 Claude Code、Codex、Antigravity（`agy`）或 Pi：

```text
帮我在这台机器上安装 Loomr，按顺序一步步来。任何一步失败或输出出现 "refuse:" 就停下来给我看输出。
1. 检查 `hc --version` 和 `bun --version`。缺少则安装：hc 用 `curl -fsSL https://releases.herdr.dev/core/install.sh | sh`，bun 按 https://bun.sh 安装，并提醒我若需桌面布局从 https://herdr.dev 装 Herdr 桌面应用。
2. 克隆 https://github.com/victorGPT/loomr.git 到 ~/loomr（若已是 Loomr 仓库则 `git pull --ff-only`），在 ~/loomr 里运行 `./install.sh`。
3. 确认 ~/.local/bin 在 PATH 中，运行 `loomr config` 并告诉我 Lead 和 worker 的 agent 与模型；若 worker 模型为 unset，先问我选哪个再用 `loomr config set worker.model <模型>` 保存。
4. 不要自己启动 Lead。把在 Herdr 终端里运行的完整命令给我：`cd <我的仓库> && loomr lead`（换默认 agent 时再加 --agent）。
```

**方式二：手动三步接线。** 前置：macOS/Linux、[Herdr](https://herdr.dev) + [`hc`](https://github.com/herdrdev/herdr-core)、[Bun](https://bun.sh)，以及 `claude`、`codex`、`agy`、`pi` 任一 CLI：

```sh
curl -fsSL https://releases.herdr.dev/core/install.sh | sh                                # 1. herdr-core（Herdr: herdr.dev，Bun: bun.sh）
cd ~ && git clone https://github.com/victorGPT/loomr.git && cd loomr && ./install.sh      # 2. CLI、Herdr mod、skills 与守卫钩子（~/.local/bin 在 PATH 中）
cd ~/your-repo && loomr init && loomr lead                                                # 3. 锁定 .loomr/contract.json 并在 Herdr 启动 Lead
```

桌面端在 Herdr 切换 `loomr` 布局；手机/Web 运行 `loomr serve`（`http://127.0.0.1:4200` 或 `--host <tailnet IP>`）。

| 标签页 | 用途 |
| --- | --- |
| **Chat** | 与 Lead 的 1:1 专线（常规汇报与增量摘要默认折叠） |
| **Inbox** | 只放等你拍板的决策与 `L2` 门禁 |
| **Threads** | 全部工作线程，瞬时检索，一键引用到 Chat |
| **Outline** | 按工作区隔离的大纲（`outlines/<repo>.md`），支持 WIP 门控空闲拉取 |

<details>
<summary><b><code>install.sh</code> 会在本机触及什么</b></summary>

- 编译 `bin/loomr` 并软链 `~/.local/bin/loomr`（`loom`、`feed`）。
- 软链 `layouts/loomr.json`、`mods/loomr`、`mods/spec01-panel` 至 `~/.config/herdr-app`，缺少时拉取 SHA256 校验的 `flockbook-modfeed`。
- 为已装 CLI（`claude`、`agy`、`codex`、`pi`）挂载 `loomr guard` 钩子/扩展，并软链 `loomr` 与 `lead` skills。幂等可重跑，`./uninstall.sh` 逐项复原。

</details>

<details>
<summary><b>配置 Agent、具名档案与自主组合（<code>~/.config/loomr/config.json</code>）</b></summary>

### 配置你的 Agent 与模型

无配置时自动取 `PATH` 首个可用 CLI；可直接编辑、用 `loomr config set|apply`，或在 **Settings → Edit with Lead** 口述修改：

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
  "workers": [{ "name": "docs", "agent": "claude", "model": "sonnet", "when": "docs and small fixes" }, { "name": "deep", "agent": "codex" }],
  "auto": { "wip": 2, "l0": ["claude:opus"], "l1": ["claude:opus", "agy"] } }
```

优先级：CLI 参数 → `LOOMR_*` 环境变量 → `config.json` → `PATH`。`claude` worker 须填 `model`；跨厂商错配启动前拦截（`pi` 贯通全厂商）；`decision.provider` 开启第五关可选单向刹车。用 `loomr config --schema` 查看完整规则。

</details>

## 工作原理

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/architecture-dark.svg" />
    <img src="assets/architecture-light.svg" width="960" alt="Loomr 纯代码确定性控制面架构图" />
  </picture>
</p>

| 层级 | 核心保障 |
| --- | --- |
| **1. 唯一只追加账本总线** | `loomr.db`（SQLite WAL：事件、正文与线程投影同一事务提交）承载全部事实：`HEAD` 绑定证明、一次性空闲看门狗与 ≤ 400 B 增量摘要（`[since last turn: ...]`），让 Lead 前缀缓存常热、零噪声打断。 |
| **2. 无状态 `E4 → E0` 调谐器** | 每 10 秒从磁盘重折叠，零内存状态：`L0` 冲刺失败自动升格 `L1` 跨引擎赛马（胜者即取消）；`L2` 停泊 Inbox；正交分支可交换合批（`loomr apply` 原子 DAG）。 |
| **3. OS 沙箱与 202 行内核** | `--no-hardlinks` 私有 clone 在 `sandbox-exec`/`bwrap` 下默认禁写、经单写者 outbox 回写。[`cli/kernel.js`](cli/kernel.js) 过五关：三级策略（29 条关键路径）、默认拒绝 `OWNS`、Goodhart V2 + `main` 测试、45 行 5D 流形、可选单向语义刹车。 |
| **4. 线上 `OBSERVING` 与自动棘轮** | `--setpoint` 让已验线程停留 `OBSERVING`，直到 `loomr observe ok\|drift` 对该 `head` 裁决（超时升级 Inbox）；落后 `main` 的分支经 `git merge-tree` 零 LLM 重判；2-strike 自动棘轮把坑编译成回归测试。 |
| **5. 安静驾驶舱与 `/v1` Bot 契约** | 同一纯核 [`core/`](core) 驱动 CLI、Herdr 桌面 mod、Tailscale Web/移动台（跨源 403、`Edit with Lead` 配置、Lead 80 行源码读片上限）及冻结的 `/v1` HTTP/SSE/MCP 外部 Bot（5 动词、11 错误码、HMAC webhook，永不越权审批）。 |

<details>
<summary><b>仓库契约（<code>.loomr/contract.json</code> — 5 槽位、29 条关键路径）</b></summary>

[`cli/contract.js`](cli/contract.js) 永远只读 `main` 上的契约（`.loomr/contract.json` 恒为 `critical`）。可选 `"require_setpoint": true` 让 `loomr post` 与 `loomr apply` 拒绝没有设定点的线程；`"observe_fanin": true` 只约束依赖 2 个及以上线程的线程，`"observe_paths": [...]` 只约束拥有所列路径的线程，且 `loomr verify` 会按真实 git diff 复核（`--setpoint` 让线程进入观察）；可选 `"observe": "<命令>"` 由 `loomr serve` 在每个已验 head 进入 `OBSERVING` 时自动启动一次。**Golden Path** 纪律：**Drift & Stop-the-line** 同提交修契约与测试，**Contract Ratcheting** 只紧不松，**Contract Pruning** 仅与测试同提交退场。

```json
{ "version": 1, "check": "./scripts/harness.sh check", "deliver": "./scripts/harness.sh ship --merge \"$LOOMR_BRANCH\" --retire", "probe": null,
  "critical": ["cli/guard.js", "cli/registry.js", "cli/policy.js", "core/policy.js", "cli/kernel.js", "cli/contract.js", "core/contract.js", "core/manifold.js", "cli/cache.js", "cli/confine.js", "scripts/harness.sh", "install.sh", "tests/acyclic.test.js", "tests/purity.test.js", "tests/layers.test.js", "tests/cache.test.js", "tests/dst.test.js", "tests/comments.test.js", "core/bot-contract.js", "core/bot-contract.lock.json", "tests/bot-contract.test.js", "tests/bot-redteam.test.js", "core/workspace.js", "tests/workspace-phase.test.js", "core/bot-spike.js", "tests/bot-webhook.test.js", "core/ledger.js", "core/reconciler.js", ".loomr/contract.json"] }
```

</details>

## 硬数字

| 数字 | 含义 | 由谁守住 |
| --- | --- | --- |
| **~1.06 万行纯 JS** | `core/`（2,351 行，零 I/O/时钟/随机）+ `cli/`（8,299 行）；全部状态在一个内嵌 SQLite 文件里，不需要数据库服务、Docker、Redis 或消息队列 | [`tests/purity.test.js`](tests/purity.test.js) |
| **4 引擎，1 条流水线** | Claude Code、Codex、AGY、Pi 共享 `L0`/`L1` 执行、Lead 禁改守卫与 80 行读片上限 | [`cli/reconciler.js`](cli/reconciler.js)、[`cli/guard.js`](cli/guard.js) |
| **1,834+ 测试** | 完整测试 + 确定性构建 + 浏览器冒烟，统一由 `./scripts/harness.sh check` 把关 | [`scripts/harness.sh`](scripts/harness.sh) |
| **3 × 2,000 轮种子仿真** | 自主闭环、不稳定 Bot webhook 与崩溃工作区 tick 的确定性故障仿真 | [`tests/dst.test.js`](tests/dst.test.js)、[`tests/bot-webhook.test.js`](tests/bot-webhook.test.js) |
| **~80 ms Biome lint** | 构建前扫完全部源文件（仅 correctness、suspicious、security 规则） | [`biome.json`](biome.json) |
| **0 · 0 · 0** | 环依赖、重复函数、不带 URL 的散文注释全部为零 | [`tests/acyclic.test.js`](tests/acyclic.test.js)、[`tests/layers.test.js`](tests/layers.test.js)、[`tests/comments.test.js`](tests/comments.test.js) |
| **202 + 45 行** | 五关合并内核（`cli/kernel.js`）+ 零 import 5D 健康流形（`core/manifold.js`） | [`cli/kernel.js`](cli/kernel.js)、[`core/manifold.js`](core/manifold.js) |
| **29 条关键路径** | 自主合并一律硬拒；每次改动须人工 `--ack-critical` 签批 | [`.loomr/contract.json`](.loomr/contract.json) |
| **每次合并 0 次 LLM** | 落后 `main` 的分支经 `git merge-tree` 重判并允许一次 flaky 重跑；仅文本冲突退回 | [`tests/reconciler.test.js`](tests/reconciler.test.js) |
| **5 动词 · 11 错误码** | 冻结的 `/v1` HTTP、SSE 与无状态 MCP `2026-07-28` Bot 契约 + 签名 webhook | [`tests/bot-redteam.test.js`](tests/bot-redteam.test.js) |
| **1 内核 · 2 驾驶舱** | 同一份 `core/` 驱动 CLI、原生 Herdr 桌面 mod 与 Tailscale 移动/Web 工作台 | [`core/`](core) |

## 常用命令

| 命令 | 做什么 |
| --- | --- |
| `loomr init` · `loomr lead [--agent <cli>] [--resume [<id>]]` | 生成 `.loomr/contract.json`；启动或带守卫复活本仓 Lead |
| `loomr ls [--filter blocked\|live\|all]` · `loomr show <T> [--full]` | 列出线程（blocked 置顶）；查看状态、死路与事件（`body <id>` 读 >1 KB） |
| `loomr post --repo <r> --title "..." --launch [--worker <p>\|--model <m>]` | 开线程并在独立 worktree 启动 worker |
| `loomr post --repo <r> --title "..." --auto --tier L0\|L1\|L2 --owns <p> [--setpoint "..."]` | 提交自主目标（可选线上设定点与 `--observe-window`） |
| `loomr apply [<file>\|-] [--dry-run]` | 原子提交已批准的多步 JSON DAG |
| `loomr reply <T> --kind evidence\|blocked\|decision\|progress\|reply` | 交证明、发 Inbox 审批卡或钉 `--dead-end` |
| `loomr submit [<T>] -m "<msg>" --summary "<outcome>"` | worker 一步收尾：commit、check 并提交 `HEAD` 证明 |
| `loomr verify --thread <T> --cmd "..." --exit 0 --retire` | 签发 evidence `head` 验收、触发自动棘轮并回收终端与 worktree |
| `loomr observe ok\|drift <T> --head <sha>` | 裁决 `OBSERVING` 设定点（`ok` 转已验，须带 `--summary` 加 `--witness` 或 `--url`；`drift` 退回返工） |
| `loomr auto status\|tick` · `auto hold\|resume <T>` · `auto pause\|unpause` | 查看/推进调谐器、挂起目标或暂停整仓 |
| `loomr outline [read]` · `outline add <text> [--queue]` | 读或排队写入 `outlines/<repo>.md` |
| `loomr config [--schema]` · `config set <k> <v>` · `config apply` | 查看或原子写入 agent、模型与档案配置 |
| `loomr bot add\|ls\|revoke` · `bot webhook set\|clear\|test <id>` | 管理外部 Bot 令牌与签名出站 webhook |
| `loomr serve [--host 127.0.0.1] [--port 4200]` | 启动 Web/移动驾驶舱、大纲空闲拉取与 10 秒调谐循环 |

运行 `loomr --help` 查阅完整命令（`retire`、`ratchet`、`withdraw`、`supersede`、`prune`、`update`、`migrate` 及环境变量）。

<a id="零残留卸载"></a>
## 升级与卸载

```sh
# 升级（设 LOOMR_NO_UPDATE_CHECK=1 关闭后台版本检查）
cd ~/loomr && git pull && ./install.sh && loomr --version
launchctl kickstart -k gui/$(id -u)/com.local.loomr-serve     # 重载 Web 驾驶舱（launchd 服务）

# 仅一次：.state 里还有 feed-v2.jsonl 时。Loomr 现在只用一个 SQLite 文件 loomr.db，会拒绝旧存储
launchctl bootout gui/$(id -u)/com.local.loomr-serve          # 先停掉 loomr serve（不论用哪种方式运行）
loomr migrate                                                 # 复制、校验、换上 loomr.db；旧文件移进备份目录
launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/com.local.loomr-serve.plist
loomr migrate --rollback <backupDir>                          # 仅在需要撤销时：旧文件逐字节还原

# 零残留卸载（Herdr 自带 mod 与 ~/.config/loomr/config.json 原封不动）
./uninstall.sh --dry-run       # 预演将移除或恢复的每一项，绝不改文件
./uninstall.sh                 # 逐项撤销 install.sh；保留 .state
./uninstall.sh --purge-state   # 连同 .state、bin/ 与 Herdr 里 Loomr mod 数据一并清空
```

## 基于与致谢

- **[Herdr](https://herdr.dev) 与 [`herdr-core`（`hc`）](https://github.com/herdrdev/herdr-core)** —— 持久终端运行时与桌面宿主，承载实时 Agent 会话与原生 `loomr` mod。
- **[Flockbook](https://github.com/minchenlee/flockbook)**，作者 Minchen Lee（MIT，[`mods/loomr/LICENSE`](mods/loomr/LICENSE)）—— 原生 `mods/loomr` 的上游基石及 SHA256 校验的 `flockbook-modfeed` 辅助程序。
- **[Kubai Icons](https://github.com/kubai087/kubai-icons)**，作者 Kubai087 —— 桌面端与 Web 共用的线性 UI 图标系统。
- **[lody.ai](https://lody.ai)** —— 键盘优先大纲工作流的灵感来源。
- **[Amp](https://ampcode.com)** —— 自定义命名提示词与固定一键按钮的灵感来源。
- **[MiniMax Code](https://arxiv.org/abs/2612.13801)** —— 前缀缓存友好的提示词布局与 harness 效率工程，经 [@\_changyo\_](https://x.com/_changyo_/status/2133782160532210029) 分享而知。
- **[@realwezzard](https://x.com/realwezzard/status/2133202305172586791)** —— 无状态动态 Lead 寻址思路。
- **[@javsolgar](https://x.com/javsolgar/status/2133109881901130228)** —— 受控自主路由与决策模型委派思路。
- **[@syeerzy](https://x.com/syeerzy/status/2133493494303916538)** —— 5 维健康流形、Merkle 动作缓存与正交并发思路。
- **[@teach\_fireworks](https://x.com/teach_fireworks/status/2133505979832779212)** —— HITL 版本化审批思路：将人工签核绑定到不可变快照。
- **[@huangruiteng](https://x.com/huangruiteng/status/2133913552016851294)** —— Agent 优先、不打断人的 Inbox 思路：让人留在环上。

Agent 协议与不变量：[AGENT.md](AGENT.md) · 许可证：[MIT](LICENSE)，Copyright (c) 2026 victorGPT。
