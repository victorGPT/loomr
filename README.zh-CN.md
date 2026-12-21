<p align="right"><a href="README.md">English</a> · <b>简体中文</b></p>

<p align="center"><img src="assets/loomr-logo.svg" width="160" alt="Loomr"></p>

<h2 align="center">同时跑好几个编程 Agent，活干没干完由代码说了算。</h2>

<div align="center">

[Herdr](https://herdr.dev)（[herdr-core / hc](https://github.com/herdrdev/herdr-core)）的一套 mod 和布局 · 桌面端 mod fork 自 [Flockbook](https://github.com/minchenlee/flockbook)（MIT）

</div>

<p align="center">
  <a href="#这是什么"><b>这是什么</b></a> ·
  <a href="#怎么运作"><b>怎么运作</b></a> ·
  <a href="#安装"><b>安装</b></a> ·
  <a href="#常用命令"><b>命令</b></a> ·
  <a href="#升级"><b>升级</b></a> ·
  <a href="#卸载"><b>卸载</b></a>
</p>

<p align="center"><img src="assets/readme-hero.png" width="960" alt="Loomr 工作台：左侧是工作区和运行中的 worker，中间是与 Lead 的对话和一张待决卡片，右侧是线程"></p>

<p align="center"><sub>真实的 Loomr Web 工作台，内容为演示数据。</sub></p>

---

## 这是什么

每个仓库里，你只跟一个 Agent 说话，它叫 **Lead**。Lead 负责拆活，再把活分给别的 Agent，也就是 **worker**。每个 worker 在自己的 git worktree 或沙箱 clone 里写代码。Loomr 本身是普通代码，不是模型：它把每一步记进一个日志文件，检查每个分支，只合并检查通过的。真正需要你拍板的那几件事，你在电脑前或手机上回一下就行。

跟别的做法不一样的地方：

- **Agent 干活，代码记账。** Agent 只管写代码、报事实。线程到了哪一步、分支能不能合、下一步跑什么，全由代码决定。模型胡编、丢了上下文或者卡住，都影响不到这些。
- **四种 Agent CLI 一视同仁。** Claude Code（`claude`）、Codex（`codex`）、Antigravity（`agy`）和 Pi（`pi`）都能当 Lead，也都能当 worker。可以混着用，也可以让它们抢同一个任务。
- **小。** `cli/` 和 `core/` 加起来大约 9,500 行 JavaScript，再加一个只追加的日志文件。没有数据库，没有 Docker，没有消息队列。`uninstall.sh` 能把它全部撤干净。

| | 常见的多 Agent 方案 | Loomr |
| --- | --- | --- |
| **谁来推进流程** | 一个主控模型靠提示词调度子 Agent | 普通代码：一个规划器加一个循环，都只读同一份日志 |
| **谁说「做完了」** | 干活的那个 Agent 自己 | 一道检查：在那个确切的 commit 上跑你的测试，合并前还要在最新的 `main` 上再跑一遍 |
| **能用哪些 Agent** | 通常只有一家 | Claude Code、Codex、Antigravity 和 Pi |
| **崩了以后** | 主控上下文里的计划就没了 | 什么都不丢：每一轮都从日志重新算出状态 |
| **你要盯什么** | 一堆终端或聊天窗口 | 跟 Lead 的一个对话，加一个待决事项的 Inbox |

---

## 怎么运作

```
  你：网页、手机，或 Herdr 桌面端
    |  聊天，回答决策卡片
    v
  Lead（每个仓库一个）：拆活、派活，自己不改代码
    |  loomr post / loomr apply
    v
  日志：~/loomr/.state/feed-v2.jsonl（只追加，记下每个事件）
    |  每 10 秒从头重读一遍
    v
  调度循环：启动 worker、检查分支、合并，每次只走一步
    |                                 |
    v                                 v
  沙箱 clone 里的 worker            内核：这个分支能合吗？
```

能用代码管住的，都交给代码：二进制、钩子、OS 沙箱和测试。剩下的规矩写在两份 skill 里：[`skills/lead`](skills/lead/SKILL.md) 和 [`skills/loomr`](skills/loomr/SKILL.md)。

### 一份日志记下一切

- 每个事件是 `~/loomr/.state/feed-v2.jsonl` 里的一行：新任务、派活、进展、证据、决定、验收。行永远不改、不删。超过 1 KB 的正文存在旁边的 `blobs/<sha256>` 里。
- 没有哪个事件会写「这个做完了」。状态是从事件、在线终端和验收结果里算出来的。
- worker 用证据（evidence）证明自己的活：跑了什么命令、退出码多少、对应哪个 commit（文件则是它的 SHA-256）。只有一次通过的 `loomr verify` 指向同一个 commit，线程才算验收通过。改动哪怕一个字节，旧证明就作废。
- 消息也走日志。Lead 或你在线程上回复时，`loomr reply` 先把它写进日志，再给在线的 worker 发一条简短通知，指向那条记录。没有在线 worker 能接你的答复时，它会转给这个仓库的 Lead，审批不会卡在一个已经挂掉的 worker 上。
- 每次给 worker 发完消息，都会有个看门狗盯着。worker 既没提交也没新事件就停了，会被催一次。再不动、报错或者终端没了，就上报 Lead。
- 看多深由你定：先 `loomr brief`，再 `loomr show <T> --since <cursor>`，再 `loomr body <event_id>`。
- Lead 崩了或被关了，用 `loomr lead --resume` 接着上次的会话，守卫照样开着。

### 自己往前跑的目标

把一份计划交给 Lead，你就可以走开了。`loomr apply` 一次写入整份多步计划；只要有一个字段、路径或依赖不对，或者依赖绕成了圈，整份都不收。`loomr post --auto` 则是加单个目标。

调度循环（[`cli/reconciler.js`](cli/reconciler.js)）在 `loomr serve` 里每 10 秒跑一次，也可以用 `loomr auto tick` 手动跑一次。每一轮都重新读日志，只走一步。它不在内存里留任何东西，所以杀掉进程或重启机器都不会丢东西。

每个目标会一级一级往下走：`E4` 待做 → `E3` 有候选 → `E2` 已证明 → `E1` 已交付 → `E0` 已验收。目标到了 `E0`，用 `--needs` 依赖它的目标才能开始。

目标分三档：

- **`L0`**：一个 worker。碰到死路、崩溃或者检查没过，目标升到 `L1`。
- **`L1`**：几个模型在各自的 clone 里赛跑（默认 `claude:opus` 和 `agy`）。第一个通过的分支胜出，其余的停掉。
- **`L2`**：从不自己开始。部署、公开推送、品味上的判断，都在你的 Inbox 里等着。它们只挡住自己和依赖它们的目标。

刹车：`L2` 以外的线程一旦 `BLOCKED`，整个仓库暂停。连续两次交付失败会跳闸。失败的目标停在 `auto_hold`，等你恢复。改的文件互不相干的已证明分支，会一起交付，不用排队一个个来。

日常的消息不会叫醒 Lead。交付、通过的验收、已证明的证据，会折成一行短短的 `[since last turn: ...]`，放在它下一轮输入的前面。卡住、挂起、失败和你的答复，会马上打断它。这样它的提示词前缀每轮都不变，缓存一直是热的。

Lead 也不能说停就停。本仓库还有 worker 的证据没被验收、没被答复、也没开决策卡片时，它的停止会被拒绝。如果配了决策模型，Loomr 还会问模型：Lead 是不是在把活推回给你？模型没开或者太慢，就放它停。同一个位置绝不拦第二次。AGY Lead 自带的 `ask_question` 选择框也会被拒绝，因为决策应该进 Loomr 的 Inbox。

### 分支合并前要过的关

由 [`cli/kernel.js`](cli/kernel.js) 判定。它只读 git 和目标声明的范围，不看 Agent 自己怎么说。按顺序检查：

1. **档位。** 按改动的路径算，而且对照的是 `main`，分支没法给自己降档：

   | 档位 | 路径 | 要求 |
   | --- | --- | --- |
   | `docs` | 根目录 `*.md`、`docs/`、`preview.png` | 一个快速测试（`tests/public-surface.test.js`） |
   | `standard` | 其余所有 | 完整检查 |
   | `critical` | `.loomr/contract.json` 里的 `critical` 清单 | 完整检查，再加人工签字（`--ack-critical`）；永远不会自动合并 |

2. **范围。** 每个改动的路径都必须在目标的 `OWNS` 清单里。没有清单，就不合。
3. **测试不许变弱。** 跳过的测试、空测试、恒为真的断言、注释掉的断言、测试数变少，一律拒绝。然后它拿 `main` 上那份被改动的测试，去跑分支的代码，分支没法改写评判自己的测试。
4. **规模是否正常。** 拿这次改动跟仓库历史比（改了几个文件、几行、跨了几个目录），大块没测试的代码或大规模重写会被拦下。
5. **可选的决策模型。** 默认关闭。打开后它最后才跑，而且只能让判定更严。

然后，交付的时候：

- 证明之后 `main` 可能已经动了，所以每次交付都要在当下的 `main` 上重判一次。落后于 `main` 的分支不会被打回去 rebase。Loomr 在一个用完即删的私有 clone 里把它和 `main` 合起来（`git merge-tree`，不用任何模型），在合出来的结果上跑检查。只有真正的文本冲突才退回给 worker，并列出冲突的文件。
- 检查红了，会在同一棵树上再跑一次。第二次过了，证明里会写明（`flaky_retry`）。
- worker 能修的失败，会退回给它一次，附上原因和检查输出的最后一段。
- `awaiting_approval` 的卡片只有你能答。说「不」就什么都不批准。问过你的目标，只交付你批准的那个 commit。
- 通过的检查按它读到的文件的哈希缓存，没变就不再跑。交付时一次只合一个分支进 `main`，而且从不推送。

### 关在沙箱里的 worker

每个自动跑的 worker 都有自己的私有 clone，跑在 OS 沙箱里：macOS 用 `sandbox-exec`，Linux 用 `bwrap`。它只能写自己的 clone、临时目录和发件箱（outbox）。它读不到密钥，连不上驾驶舱端口，也写不了日志。它的回复先作为草稿放进发件箱，再由调度循环用这个 worker 的真实身份发出去，草稿里自称是谁都没用。机器上没有沙箱，就什么都不启动（设 `LOOMR_NO_SANDBOX=1` 可以关掉这条）。

### 仓库契约

任何仓库都通过 `.loomr/contract.json` 接进来。`loomr init` 会根据它找到的东西生成这个文件：Bun/Node、Python、Rust、Go、Make，或者你自己的脚本。看一遍，提交到 `main`。Loomr 只从 `main` 读它，从不读分支上的，而且这个文件本身永远是 `critical`。

| 字段 | 是什么 |
| --- | --- |
| `critical` | 只有人能合并的路径 |
| `check` | 验收命令，在分支上（或它和 `main` 合出来的结果上）跑 |
| `deliver` | 交付命令，在主 checkout 里跑；必须跑两次也没事 |
| `probe` | 可选；在 `deliver` 之后跑，退出码为 0 目标才算验收 |

Loomr 自己的 `check` 是 `./scripts/harness.sh check`。它就是 **Golden Path**：验收改动的唯一途径，不许自己拼一个替代品。harness 和契约对不上时，按 **Drift & Stop-the-line** 来：先停下，把契约和它的回归测试一起修好，再重跑。**Contract Ratcheting**：规则只能收紧。**Contract Pruning**：删掉过时的规则，必须连同它的测试在同一个 commit 里一起删。

教训会留下来。用 `--dead-end` 记下的失败做法会挂在线程上，交给下一个 worker。每次 `loomr verify` 通过，也会顺带跑 `loomr ratchet`：一个线程来回改了太多轮，或者一个文件两周内被修了三次，它就写一份简报，要求补一个先红后绿的测试。

### 驾驶舱

`core/` 里的同一套规则，同时驱动 CLI、Herdr 桌面 mod 和 `loomr serve` 提供的网页。网页在手机上也能用。没有登录：你的 Tailscale 网络就是边界，来自外部 origin 的写请求一律 `403`。

| 标签页 | 里面是什么 |
| --- | --- |
| **Chat** | 你和 Lead 的一对一聊天：文字、截图、保存的提示词和 skill |
| **Inbox** | 只放等你拍板的决定和 `L2` 目标 |
| **Threads** | 所有的活，可以搜索；任意一条都能一键引用到 Chat |
| **Outline** | 每个工作区一份笔记（`outlines/<repo>.md`） |

- **安静的聊天。** worker 的闲聊和日常工具调用会折成简短摘要，想看再展开。
- **决策卡片。** 真正的问题会变成一张卡片，带选项和推荐项，点一下就答了。验收过的线程不会再问。**Dismiss** 关掉过时的卡片，不批准任何东西。
- **工作区。** 侧栏只显示打开着的工作区。点 **+** 打开一个：从 **Recent**（关掉的本地 checkout，可以打开或接着上次的会话）里选、填一个 **Folder** 路径，或者在 `workspace_root`（默认 `~/Developer`）下 **New** 一个。**Close** 总会先问你；如果还有 worker 在跑，可以选留着它们还是一起停掉。
- **Outline。** 随手记想法。把一行排进队列，等仓库闲下来（没有卡住的线程、没有忙着的 worker、Lead 空闲），`loomr serve` 就把它交给 Lead，并划掉这一行。改主意了？点 **Sent** 标签旁边的 **×** 取消标记，这一行就能重新编辑、重新发送；它下面已经发出去的行仍然保持划掉。
- **Stop 和 Terminal。** **Stop** 打断正在干活的 Lead，被 Stop 截掉的那条消息会补发一次。Terminal 面板带一个触屏小键盘，在手机上也能回答 TUI 里的提示。
- **Settings。** 配置的只读视图。点 **Edit with Lead**，用大白话说你想改什么；Lead 通过 `loomr config apply` 写入，要么全改成，要么一点都不改。
- **更新提示。** 有新版本时会显示（见[升级](#升级)）。

### 外部聊天机器人

你在别处跑的聊天机器人，可以通过 `loomr serve` 的 `/v1` 接口跟 Loomr 协作。

- `loomr bot add <id> --repos <r1,r2>` 发一个令牌（只显示一次，配置里只存它的哈希），并打印一段远程 MCP 配置，贴进机器人的客户端就行。
- 机器人有五个动作：`inbox`、`card`、`answer`、`propose` 和 `events`，可以走 HTTP、SSE 或 MCP（`/v1/mcp`，MCP 2026-07-28 版本）。
- 机器人什么都批不了。它的批准会变成一张单子，由你在 Inbox 里确认。它也可以提议新建工作区，同样由你确认。
- 机器人只跟 Lead 说话，从不直接找 worker。Lead 用 `loomr reply <T> --kind reply --to-bot` 回它。
- `loomr bot webhook set <id> --url <https url> --secret-stdin` 让 `serve` 在有新事情等你处理时主动推给机器人。推送会在一个短窗口内合并（默认 10 秒），带签名，失败了按退避重试。密钥放在单独的 `0600` 文件里，不进配置。

### 代码给自己定的规矩

- `core/` 是纯的：不碰文件系统、网络、时钟和随机数（`tests/purity.test.js`）。
- 没有循环 import，分层只能往下依赖（`tests/acyclic.test.js`、`tests/layers.test.js`）。
- `./scripts/harness.sh check` 第一步是 Biome lint（只开 correctness、suspicious 和 security 三类规则），一秒内跑完，然后才构建、跑测试。
- 测试里有一个 2,000 轮、固定种子的自动循环模拟（`tests/dst.test.js`）。

---

## 实际效果

### 在电脑前或手机上拍板

worker 或 `L2` 目标遇到真正要判断的事，会在 Chat 和 Inbox 里变成一张卡片，选项清楚，标着推荐项。点一下，你的答复就写进日志，活接着往下走。

<p align="center"><img src="assets/readme-mobile.png" width="320" alt="手机上的 Loomr：消息框上方是一张决策卡片，两个选项，其中一个是推荐项"></p>

### 每个做完的线程都带着证明

每个做完的分支都附一张回执：确切的命令、退出码和 commit。打开任意线程，就能从最初的需求一路看到最后的验收。

<p align="center"><img src="assets/readme-ledger.png" width="900" alt="一个已验收的线程展开后的事件链：意图、派活、进展，以及带命令、exit 0 和 commit 的证据"></p>

---

## 安装

你需要 macOS 或 Linux、[Herdr](https://herdr.dev) 和 [`herdr-core`（`hc`）](https://github.com/herdrdev/herdr-core)、[Bun](https://bun.sh)，以及至少一个 Agent CLI（`claude`、`codex`、`agy` 或 `pi`）。

### 方式一：让 Agent 帮你装

把下面这段原样贴给 Claude Code、Codex、Antigravity（`agy`）或 Pi：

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

装好后，运行它给你的命令，再按下面第 4 步打开驾驶舱。

### 方式二：手动安装

**1. 安装 `hc`、Herdr 和 Bun**

```sh
curl -fsSL https://releases.herdr.dev/core/install.sh | sh
```

Herdr 桌面应用从 [herdr.dev](https://herdr.dev) 下载，Bun 从 [bun.sh](https://bun.sh) 安装。

**2. 克隆并安装**

```sh
cd ~ && git clone https://github.com/victorGPT/loomr.git && cd loomr && ./install.sh
```

一个 clone 就包含 CLI 和 Herdr mod。确认 `~/.local/bin` 在你的 `PATH` 里。

**3. 生成仓库契约，启动 Lead**（在 Herdr 终端里）

```sh
cd ~/your-repo
loomr init          # 生成 .loomr/contract.json；看一遍，提交到 main
loomr lead          # 自动挑一个已安装的 agent CLI，或用 --agent claude|codex|agy|pi 指定
```

**4. 打开驾驶舱**

- **桌面：** 把 Herdr 切到 `loomr` 布局。
- **手机、平板或另一台电脑：** 运行 `loomr serve`，打开 `http://127.0.0.1:4200`。想通过 Tailscale 访问，用 `--host <tailnet IP>` 或 `tailscale serve`。

<details>
<summary><b><code>install.sh</code> 会改动你机器上的哪些东西</b></summary>

- 编译 `bin/loomr`，并链接到 `~/.local/bin/loomr`（外加别名 `loom` 和 `feed`）。
- 把 `layouts/loomr.json`、`mods/loomr` 和 `mods/spec01-panel` 链接进 `~/.config/herdr-app`。
- 如果缺少 `flockbook-modfeed` 辅助程序，就下载它并校验 SHA256，放进 `~/.config/herdr-app/flockbook/bin`（只有这一个二进制）。
- 给你装了的 Claude Code、AGY、Codex、Pi 加上 `loomr guard` 钩子，并把 `loomr` 和 `lead` 两个 skill 链接进 `~/.claude/skills` 和 `~/.agents/skills`。

重复运行没问题，[`uninstall.sh`](#卸载) 会逐项撤销。

</details>

### 配置你的 Agent 与模型

没有配置文件时，Loomr 用它在 `PATH` 上找到的第一个 Agent CLI。想自己选，就写 `~/.config/loomr/config.json`：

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

**混用：AGY 当 Lead，Claude Code 干活，带命名的 worker 配置和自动目标的设置**

```json
{
  "lead":    { "agent": "agy" },
  "worker":  { "agent": "claude", "model": "opus" },
  "workers": [{ "name": "docs", "agent": "claude", "model": "sonnet", "when": "docs and small fixes" }, { "name": "deep", "agent": "codex" }],
  "auto":    { "wip": 2, "l0": ["claude:opus"], "l1": ["claude:opus", "agy"] }
}
```

```sh
loomr config                          # 看当前设置，以及每一项从哪来
loomr config set worker.agent codex   # 改一个键，不用手改 JSON
loomr config --schema                 # 所有字段和规则，附可用模型，直接从校验代码生成
loomr config apply --file new.json    # 校验并整段写入，要么全成，要么全不改
```

- `post` 或 `dispatch --launch --worker <profile>` 从 `workers` 里那个配置取 agent、模型和 effort；你另外传的参数仍然优先。
- `model` 可以不填，但 `claude` worker（以及 `auto.l0` / `auto.l1` 里的 `claude` 项）必须填。
- 优先级：命令行参数，然后 `LOOMR_*` 环境变量，然后配置文件，最后是 `PATH`。别家的模型在启动前就会被拒绝；Pi 例外，它什么厂商都能用。
- `decision.provider`（默认关闭；可选 `gemini-decision-2`、`jev`、`jev-omni` 或 `custom` 自定义接口）打开可选的决策模型：合并前的最后一关、Lead 的停止检查，以及给 `--launch` 挑轻量还是重量模型。
- 也可以不碰 JSON：打开 **Settings → Edit with Lead**，直接说你想要什么。

---

## 常用命令

| 命令 | 作用 |
| --- | --- |
| `loomr init` | 给当前仓库生成 `.loomr/contract.json` |
| `loomr lead [--agent claude\|codex\|agy\|pi] [--model <m>] [--resume [<id>]]` | 启动仓库唯一的 Lead（`--force` 接管），或接着它上次的会话 |
| `loomr ls [--repo <r>] [--filter blocked\|live\|all]` | 列出线程，卡住的排最前 |
| `loomr show <T> [--since <id>] [--full]` · `body <id>` · `search <q>` | 看一个线程、一条长事件，或全部搜索 |
| `loomr post --repo <r> --title "..." --launch [--worker <profile>\|--model <m>]` | 开一个线程，并在独立 worktree 里启动 worker |
| `loomr post --repo <r> --title "..." --auto --tier L0\|L1\|L2 --owns <p>` | 把目标交给调度循环（`L0` 和 `L1` 必须带 `--owns`） |
| `loomr apply [<file>\|-] [--dry-run]` | 写入一份批准过的多步 JSON 计划，要么全收，要么全不收 |
| `loomr reply <T> --kind progress\|evidence\|decision\|blocked\|reply` | 报进展、交证据、请人拍板，或用 `--dead-end` 记下死路 |
| `loomr submit -m "<msg>" --summary "<outcome>"` | worker 一步收尾：提交、跑检查、交证据 |
| `loomr verify --thread <T> --cmd "..." --exit 0 --retire` | 确认线程的证据，跑 ratchet，并清理它的终端和 worktree |
| `loomr retire [<T>\|--all] [--dry-run]` | 清理已结束线程的终端和 worktree |
| `loomr ratchet <T>` | 检查线程是否反复出问题，并打印补回归测试的简报 |
| `loomr auto status\|tick` · `auto hold\|resume <T>` · `auto pause\|unpause --repo <r>` | 查看或推进调度循环、挂起一个目标、暂停一个仓库 |
| `loomr outline [read]` · `outline add <text> [--queue]` | 读取或追加 `outlines/<repo>.md` |
| `loomr withdraw <T>` · `supersede <T> --by <T2>` · `prune [--dry-run]` | 永久退役线程（历史保留）；它们的终端和 worktree 一并清理 |
| `loomr config [--schema]` · `config apply` · `config set <key> <v>` | 读取、解释或写入配置 |
| `loomr bot add\|ls\|revoke` · `bot webhook set\|clear\|test <id>` | 管理外部聊天机器人和它们的 webhook |
| `loomr serve [--host 127.0.0.1] [--port 4200]` | 提供网页驾驶舱，并每 10 秒跑一次调度循环 |
| `loomr --version` · `loomr update [--json]` | 打印版本号，或马上去 GitHub 查有没有新版本 |

在 shell 里完整走一遍：

```sh
loomr post --repo your-repo --title "Fix login redirect" --body "Done when bun test passes" --launch --model opus
loomr ls && loomr show <T>
loomr verify --thread <T> --cmd "bun test" --exit 0 --retire
```

`loomr --help` 列出全部命令、参数和环境变量。

---

## 升级

版本号只写在一个地方：`package.json`。`loomr serve` 在后台查 [GitHub 最新 release](https://github.com/victorGPT/loomr/releases/latest)，每天最多一次。有新版本时，侧栏会出现一个小小的 **Update** 标记（每个版本关一次就不再出现），`loomr --version` 也会多打一行。`loomr update` 马上查一次。查询失败不会报错，也不会拖慢任何命令。`LOOMR_NO_UPDATE_CHECK=1` 关掉检查。

```sh
cd ~/loomr && git pull && ./install.sh   # 重新编译 bin/loomr，并打印装好的版本
loomr --version                          # loomr 0.1.0
```

然后重启 `loomr serve`，网页才会跑新版本。如果它是 launchd 服务：`launchctl kickstart -k gui/$(id -u)/com.local.loomr-serve`。

---

## 卸载

`uninstall.sh` 逐项撤销 `install.sh` 做过的事，也可以先让你看看它会做什么。

```sh
./uninstall.sh --dry-run       # 列出每一项删除或还原，什么都不动
./uninstall.sh                 # 撤销 install.sh；保留 .state（你的线程和历史）
./uninstall.sh --purge-state   # 连 .state、bin/ 和 Herdr 里 Loomr mod 的数据一起删
```

它只删 Loomr 自己放进去的东西：指向 Loomr checkout 的链接、四个 Agent 里的 `loomr guard` 钩子、它的 launchd 服务（如果有），以及 `flockbook-modfeed`（仅当它是 Loomr 装的，且没有单独安装的 Flockbook 在用）。Herdr 自带的 mod、`~/.config/loomr/config.json` 和你机器上的其他文件都不会动。

---

## 致谢

- **[Herdr](https://herdr.dev) 和 [`herdr-core`（`hc`）](https://github.com/herdrdev/herdr-core)**：让 Agent 会话和 `loomr` mod 一直跑着的终端运行时和桌面宿主。
- **[Flockbook](https://github.com/minchenlee/flockbook)**，作者 Minchen Lee（MIT，[`mods/loomr/LICENSE`](mods/loomr/LICENSE)）：`mods/loomr` 的底子，以及 `flockbook-modfeed` 会话辅助程序。
- **[Kubai Icons](https://github.com/kubai087/kubai-icons)**，作者 Kubai087：桌面端和网页上的线性图标。
- **[lody.ai](https://lody.ai)**：键盘优先的大纲这个点子。
- **[Amp](https://ampcode.com)**：命名提示词和置顶一键按钮这个点子。
- **[MiniMax Code](https://arxiv.org/abs/2612.13801)**：对缓存友好的提示词布局和高效 harness 的思路，由 [@\_changyo\_](https://x.com/_changyo_/status/2133782160532210029) 介绍给我们。
- **[@realwezzard](https://x.com/realwezzard/status/2133202305172586791)**：按状态找 Lead，而不是靠固定地址。
- **[@javsolgar](https://x.com/javsolgar/status/2133109881901130228)**：受控的自动路由，以及把小判断交给决策模型。
- **[@syeerzy](https://x.com/syeerzy/status/2133493494303916538)**：规模是否正常的检查、按内容哈希缓存通过的检查，以及让互不相干的分支一起交付。
- **[@teach\_fireworks](https://x.com/teach_fireworks/status/2133505979832779212)**：把每次人工批准绑定到一个确切的 commit。
- **[@huangruiteng](https://x.com/huangruiteng/status/2133913552016851294)**：让你始终在环上、又不打断任何 Agent 的 Inbox。

---

Agent 规则、事件格式和状态规则：[AGENT.md](AGENT.md)。
许可证：[MIT](LICENSE)，Copyright (c) 2026 victorGPT。
