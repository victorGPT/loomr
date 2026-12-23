# SpannerCG 与 Loomr 原生 SQLite 代码图：放进多 agent 编排框架里的评估

> Loomr 侧的论断基于 commit `7072269`，SpannerCG 侧基于 [cloudspannerecosystem/spannercg](https://github.com/cloudspannerecosystem/spannercg) commit `e647ecc`（npm `@google-cloud/spannercg` v0.1.19）。
> 标「实测」的数字来自本机只读原型（方法见附录）。SpannerCG 只读了源码，没有安装运行；Spanner Omni 也没有启动过。引用它 README 的数字会注明「README 示例」。

## 一、结论：Simplify

**不接 SpannerCG，不建持久化代码图，也不为两种后端预留接口。先把 OWNS 变成机器可读，再用 1 天的基准决定要不要做一个无状态的影响面扫描。**

理由有四条：

1. **SpannerCG 的共享能力解决的是另一个问题。** 它让平台团队索引一次、整个组织只读查询。Loomr 是单机上的 1 个 Lead 加 N 个 worktree，难点在每个 worker 的代码都不一样，而 SpannerCG 对 worktree 只检测并警告，没有分支叠加层。
2. **本机跑不顺。** Omni 镜像只发布 `linux/amd64`，建议 4 vCPU 配 16 GB 内存；本机是 arm64、24 GB。它的本地端口不用凭据，而 Loomr 沙箱默认放行 loopback，worker 能直接写共享图（按源码推断，未启动验证）。
3. **持久化本身就没有必要。** 实测从 git 对象全量重建文件级 import 图，Loomr 用 94–147 ms，41.7 万行的 `roubao` 用 577 ms。每次现算就没有刷新、失效、WAL 和 worktree 叠加这些问题。
4. **文件级图还不足以防住 OWNS 漏边界。** 回放 205 个历史 thread，最好的 top 10 预测器只找回 43% 的遗漏文件，精度 2.4%。它最多当提示，不能当门禁。符号级图是否明显更好，目前没有数据，这正是第七节基准要回答的问题。

| 方案 | 结论 |
| :--- | :--- |
| Track 1：SpannerCG（Omni + MCP）进 Lead/Worker 会话 | **No-Go** |
| Track 2：原生 SQLite 图 | **Simplify**：去掉 SQLite 和常驻索引，只保留无状态扫描，且要先过基准 |
| Track 3：双后端薄接口 | **Defer**：现在一个后端都还没证明有用，抽象没有依据 |

## 二、SpannerCG 是什么

SpannerCG 是 Google 基于 CodeGraph（MIT）改出来的分支，README 写明 "based on and derived from CodeGraph"。上游本来就是**本地 SQLite 代码图**，Google 加的主要是 Spanner 共享后端和 SCIP 叠加层。所以「SpannerCG 还是 SQLite」的实质是：**要不要为共享付出 Spanner 的代价。**

| 方面 | 源码事实 | 出处 |
| :--- | :--- | :--- |
| 索引流水线 | tree-sitter 是节点的唯一来源。SCIP 是可选叠加层，被它覆盖的文件由它解析跨文件引用，其余文件走启发式名字匹配 | `src/extraction/scip-adapter.ts:9-30` |
| SCIP 产物 | 工具不替你构建，要由 CI 自行生成；没有 SCIP 时跨文件解析是 "best-effort" | README；`src/mcp/server-instructions.ts:51` |
| MCP 工具 | 定义了 9 个，默认只暴露 `explore`，其余用 `SPANNERCG_MCP_TOOLS` 打开 | `src/mcp/tools.ts:598-815`、`:881` |
| CLI | `impact <symbol>` 查影响面；`affected [files...]` 沿依赖找测试，默认深度 5 | `src/bin/codegraph.ts:3286`、`:3411` |
| 语言 | tree-sitter 约 34 种；SCIP 覆盖 TS/JS、Python、Java、Kotlin、C#、Go、Rust、Ruby、C/C++ | `src/extraction/grammars.ts:9-60`；README |
| 增量 | `sync` 只传改动文件。README 示例：1,268 个文件首建 24 s、推送 41 s、catalog 6 s；同步 3 个文件 1.2 s | README |
| worktree | 识别「借用了别的 worktree 的索引」并警告，提示在当前 worktree 重新 `index` | `src/sync/worktree.ts:9-26`、`:101-143` |
| 运行环境 | Node 22.16+；云端需要 Spanner Enterprise，自动伸缩 1–3 节点 | `package.json`；README |
| Omni | README 定位为 "local single-machine experimentation and development"；只绑 `127.0.0.1:15000`，要求 host networking，macOS 上的 Docker Desktop 需手动开启 | README「Spanner Omni」一节 |
| Omni 架构 | CI 脚本遇到非 `x86_64` 直接退出，说明镜像只有 `linux/amd64` | `scripts/ci/omni-start.sh:12-16` |

本机没有验证过用 x86 模拟跑 Omni 是否可行。即使能跑，下一节的权限和 worktree 问题仍然存在。

## 三、按 Loomr 的四个环节评估

### 3.1 Lead 划 OWNS：漏边界有多严重，图能救多少

先更正一处：intent 提到的 `core/owns.js` 不存在，历史上也没有过。OWNS 的实现分散在三处：

- `cli/kernel.js:14-26` `parseOwns`：取 `owns` 字段，或正文里独占一行的 `OWNS:` 加列表。
- `core/contract.js:17` `coversPath` 做路径匹配，`cli/kernel.js:27-30` `checkOwns` 找出越界文件。
- `cli/kernel.js:178-179` 在 kernel 路径拒绝越界改动。这是**事后**门禁；`loomr post` 只解析 OWNS，不检查是否划漏（`cli/feed.js:532`、`:549`）。

**实测回放。** 账本里 316 个 loomr thread，有 205 个能同时还原出 OWNS 和最终 diff：

| 指标 | 结果 |
| :--- | :--- |
| 改了 OWNS 之外已有文件的 thread（OWNS miss rate） | 42 / 205（20.5%） |
| 遗漏的已有文件 | 115 个：测试 46、代码 40、文档 15、其他 14 |
| 最常遗漏 | `web/smoke.js` 8 次，`AGENT.md` 6 次，`cli/feed.js`、`tests/feed-cli.test.js`、`README.md` 各 4 次 |
| 正文提到 OWNS 的 `blocked` | 16 次，涉及 14 个 thread；等到首个答复的中位数 0.3 分钟，p75 0.39 分钟，最长 24.8 分钟 |

最后一行很关键：**漏边界常见，但等裁决的时间通常很短。** 这里没有计入 worker 重跑检查和 Lead 切换上下文的成本，但图能省下的时间上限不高。

**各预测器的命中情况**（只看派发前可得的信息，每个 thread 预测「OWNS 外还会改哪些文件」）：

| 预测器 | 遗漏文件召回 | 完全覆盖的 thread | 平均提示文件数 | 精度 |
| :--- | ---: | ---: | ---: | ---: |
| 反向 import 1 跳，top 10 | 31/115（27%） | 8/42 | 5.5 | 2.7% |
| git co-change，top 10 | 42/115（37%） | 16/42 | 9.2 | 2.2% |
| intent 里的字面量（反引号内容、`--flag`） | 32/115（28%） | 10/42 | 14.9 | 1.0% |
| 历史遗漏最多的 5 个文件 | 17/115（15%） | 6/42 | 4.3 | 1.9% |
| **混合排序，top 5** | 34/115（30%） | 14/42 | 5.0 | 3.3% |
| **混合排序，top 10** | **49/115（43%）** | 16/42 | 9.8 | 2.4% |
| 反向 import 传递闭包，不截断 | 53/115（46%） | 18/42 | 中位数 21 | 1% |

精度把「提示了但最后没改」都算误报。被提示的调用者有时确实值得看一眼，所以精度低估了提示的价值；但它足以说明**不能拿这个结果去拦截**。

**触发这次评估的样例恰好说明了图的边界。** `tmxzvxo6sd5` 改了 `loomr verify` 的参数契约，漏掉两个文件：

- `web/smoke.js`：直接 import CLI 模块（`web/smoke.js:34-41`），import 图能找到。
- `scripts/e2e.js`：只 import `core/view.js`（`:3`），真正的耦合是用子进程跑 `../bin/feed`（`:5`、`:15`）。**import 图和调用图都没有这条边**，在回放中只有字面量搜索命中，而且混合排序的 top 10 又把它挤掉了。

`tmxr2kjv3e2` 有同类问题：`cli/ratchet.js` 和 `tests/contract.test.js` 与改动的耦合是写死的 critical 清单，在数据上，不在 import 上，回放中只有字面量搜索命中。Loomr 大量依赖 CLI 参数、事件格式和路径清单，这类隐式契约换成 Spanner 或 SCIP 也不会出现。

### 3.2 并行沙箱 worktree：共享图会带来什么

Lead 用 `loomr dispatch --launch` 为每个 thread 建独立 worktree（`cli/launch.js:79`），auto 路径则用私有 clone（`cli/reconciler.js:31-34`）。沙箱规则直接决定图能怎么接：

| 沙箱事实 | 对 SpannerCG | 对原生方案 |
| :--- | :--- | :--- |
| 默认禁写，只放行 workspace、TMP、outbox 和引擎状态（`cli/confine.js:64-70`、`:84-91`） | `~/.spannercg` 建不了（实测 `Operation not permitted`） | 结果走 stdout，无需写盘 |
| 只拒绝 loopback 的 4200 端口（`cli/confine.js:4`、`:96`） | `localhost:15000` 可达（实测：随机 loopback 端口能连，4200 被拒）。客户端用明文、无凭据的 gRPC 连 Omni，据此推断**任一 worker 都能改写或删除所有人的图**（未启动 Omni 验证） | 不开端口 |
| 拒绝 TMP 之外的 unix socket（`cli/confine.js:97-98`） | 连不上共享 daemon。它会识别沙箱并退回进程内模式（`src/mcp/index.ts:308-318`），于是每个 worker 各跑一份引擎 | 无 daemon |
| Linux 的 `bwrap` 只支持私有 clone（`cli/confine.js:103-105`） | 断网时连不上 Omni | 私有 clone 里照常可用 |

补上端口封禁只能堵住写入，worker 也就查不了图了。要做到「可读不可写」，得再写一个只读代理，运维成本继续上升。

**陈旧状态才是核心问题。** 共享图描述的是 `main`，worker 问的却是自己刚改过的代码。三种做法里：

- **共享 main 图加脏文件叠加**：改名、删除和重新导出都会改变别的文件的解析结果，叠加层必须重做受影响的部分解析，容易静默出错。
- **每个 worktree 一份持久索引**：结果正确，但 N 份索引要各自维护和清理。
- **在当前目录现算**：读 worker 自己的工作区，天然包含未提交的改动。扫描本身不到 1 s，因此是这里的最优解。

### 3.3 刷新时机：不刷新

如果确实需要持久索引，合适的锚点是 `main` 前进的那一刻，即 `scripts/harness.sh` 的 `merge()`（`:286`）之后、检查通过之时；不需要在 `cli/serve-loop.js:66` 的循环里再加一个轮询。键应当是 git tree 或 blob 的 hash，仓里已有先例：`cli/cache.js:25-31` 的 `closureKey` 用 `git ls-tree` 的内容计算缓存键。

它也不该写进 `loomr.db`。账本是不可重建的事实来源，使用 `synchronous = FULL`（`cli/db.js:103-104`），schema 不匹配就拒绝打开（`:119`），沙箱内还要依次尝试三种只读方式（`:132-140`）。可随时丢弃的派生数据放进去，只会增加锁竞争和迁移负担。

但按实测，目前不需要走到这一步：

| 仓库 | 代码文件 | 行数 | 冷建全图 | SQLite 大小 | 最热文件的反向闭包查询 |
| :--- | ---: | ---: | ---: | ---: | ---: |
| `loomr` | 254 | 61,017 | 94–147 ms（3 次） | 216 KB | 81 个文件，0.09–0.17 ms |
| `roubao` | 1,881 | 416,612 | 577 ms（1 次） | 1,384 KB | 390 个文件，0.48 ms |

5 个文件的增量更新是 170 ms 和 176 ms，时间主要花在逐个启动 git 子进程上。对 Loomr 来说，**增量并不比全量重建快**。这里测的是文件级 import 图；符号级解析会慢得多，要在基准中另测。

语言是另一条界线。原型用 `Bun.Transpiler`，只支持 JS/TS，而本机的 `agent-center` 有 1,853 个 `.py` 文件，完全不在覆盖范围内。tree-sitter 类工具在这方面有明显优势。

### 3.4 Verify：可以提前反馈，不能替代检查

实测 146 个改了源码的 thread：沿反向 import 闭包选测试，中位数要跑 36% 的测试文件，p90 是 48%。thread 实际改过的 403 个测试文件里，380 个（94%）能从改动的源码到达。

- **可以做**：worker 在提交前先跑选中的测试，更早看到失败。
- **不能做**：拿它代替 `./scripts/harness.sh check`。闭包漏掉了 6% 实际改过的测试，而且「改过的测试」只是「会失败的测试」的近似，真实漏检率未知。

完整检查仍由 `harness.sh check` 跑全部 suite（`scripts/harness.sh:202`），`loomr submit` 在检查失败时撤销提交、不发 evidence（`cli/submit.js:82-93`）。这条链路不动。kernel 里也已有轻量的测试选择：`baseTestPlan` 用 `git grep` 找引用了被改 fixture 的 suite（`cli/kernel.js:122-134`）。

## 四、三轨对比

| 维度 | Track 1：SpannerCG + Omni | Track 2：原生图（简化为无状态扫描） | Track 3：双后端接口 |
| :--- | :--- | :--- | :--- |
| 运维 | Docker、amd64 镜像、约 16 GB 内存、Node 22.16+、MCP 配置 | 无新增进程和依赖 | 两套都要维护 |
| 冷索引 | 1,268 文件约 71 s（README 示例，含推送） | 0.1–0.6 s（实测，仅文件级） | 取决于后端 |
| 增量 | 3 文件 1.2 s（README 示例） | 不需要 | 取决于后端 |
| 多仓 | 强：共享 catalog，可跨仓查询 | 用 `--repo-dir` 指定，一次一个仓 | 语义取两者交集 |
| 多 worktree | 弱：只有警告 | 强：直接读当前工作区 | 要额外定义「结果有多新」 |
| 沙箱 | 差：无鉴权端口对 worker 可写 | 好：只读文件，写 stdout | 继承 Track 1 的问题 |
| 语言 | 约 34 种，可叠加 SCIP | JS/TS | 不同仓库能力不同 |
| 精度 | 符号级 | 文件级 | 不同后端结果不一致 |
| CLI/字面量耦合 | 查不到 | 需另配字面量搜索 | 同左 |

### Token 和 tool call 的收益上限

统计本机 worker 会话中搜索和读文件的占比：

| 会话 | 会话数 | tool call 中位数 | 探索类 tool call 占比 | 探索类返回字符占比 |
| :--- | ---: | ---: | ---: | ---: |
| `loomr` worker | 200 | 127 | 44% | 51% |
| `roubao` worker | 180 | 321 | 63% | 68% |

这是**上限，不是预期收益**。它包括改代码前必须读的源文件，也包括一条命令里混合搜索和其他操作的情况；字符数也不等于计费 token。

- **Loomr 规模**（`core/` 加 `cli/` 约 1.1 万行）：一次 `rg` 加几次读取就能定位，图的边际收益小。
- **50k–500k LOC**：`roubao` 的探索占比明显更高，这里才可能值回成本。没有对照实验，**本文不给节省百分比**。
- **超大多语言单体仓、多人共用**：这才是 SpannerCG 的目标场景，目前手上没有这样的仓库。

## 五、更便宜也更确定的改进：让 OWNS 机器可读

回放时发现一个比缺图更直接的问题。316 个 intent 的 OWNS 写法如下：

| 写法 | 全部 | 12-20 以来 |
| :--- | ---: | ---: |
| `--owns` 结构化字段 | 66 | 34 |
| 正文，`parseOwns` 能解析 | 44 | 0 |
| **正文写了，但 `parseOwns` 解析不到** | **102** | **29** |
| 没有 OWNS | 104 | 31 |

第三行主要是 `OWNS: a.js, b.js` 这种行内写法，因为 `cli/kernel.js:16` 要求 `OWNS:` 独占一行。这个数由更宽松的解析器得出，可能混有少量误判。

后果是人以为划了边界，机器却没看到：依赖 `t.owns` 的启动提示和 dead end 召回都拿不到它（`cli/feed.js:379-383`、`cli/launch.js:22-24`），kernel 则会当成没有声明 OWNS。没有机器可读的 OWNS，再准的影响面分析也没有输入。

## 六、落地步骤

**第 1 步：现在就做，不依赖图。** `loomr post` 和 `loomr apply` 以 `--owns` / `owns` 字段为唯一来源；正文出现 OWNS 但没有结构化字段时直接拒绝，并在错误里给出可复制的 `--owns` 参数。随后删掉 `parseOwns` 的正文解析分支。`cli/kernel.js` 在 critical 清单里（`core/contract.js:4`），需要 `--ack-critical`。

**第 2 步：跑第七节的基准。** 原型不进主仓。

**第 3 步：仅当基准通过。** 新增 `loomr scope --repo-dir <d> --owns <paths>`：

- 每次现扫当前工作区，合并 import、co-change 和字面量三路结果，输出最多 10 个文件，并逐个写明理由。字面量命中单独保留名额，避免 `scripts/e2e.js` 那样被挤掉。
- `loomr post` 把结果作为提示打印给 Lead，由 Lead 决定是否扩大 OWNS。**不自动扩大，也不拦截。**
- worker 在自己的 worktree 里运行同一条命令，看到的就是自己的代码。
- import 解析复用 `tests/layers.test.js:24` 的 `importsOf` 逻辑，提到 `core/` 供两边使用。

**明确不做：** `loomr graph` MCP server、图数据库、daemon、`loomr.db` 新表、后端接口。

**重新评估的条件：**

| 信号 | 对应动作 |
| :--- | :--- |
| 现扫 p95 超过 2 s | 加按 blob hash 寻址的本地缓存 |
| 基准中符号级图明显胜出，或 Python 仓成为主要负载 | 评估上游 CodeGraph 的本地 SQLite 模式，每个 worktree 一份 |
| 多人、多机共用同一批超大仓库 | 重新评估 SpannerCG 云端模式，不用 Omni |

## 七、1 天证伪基准

要推翻的假设是：**「给 Lead 和 worker 提供代码图，能明显减少漏边界和探索成本。」** 阈值在跑之前定死，跑完不改。

**三组对照：**

- **A**：现状，`rg` 加读文件。
- **B**：无状态扫描，即第六节的 `loomr scope` 原型。
- **C**：上游 CodeGraph 的本地 SQLite 模式，代表符号级图。需要在沙箱外安装，由 Victor 决定是否允许。

**上午：离线回放，不消耗模型。** 用本文的 205 个 thread，在各自的 base commit 上预测 OWNS 外的改动。按时间切分，前 70% 用于调参，后 30% 只跑一次。

**下午：在线对照。** 从 `loomr` 和 `roubao` 各选 4 个已完成的 thread，从 base commit 重做。B、C 两组分别与 A 配对，每组跑 2 次，共 48 次；模型、提示和验收命令一致。当天跑不完就先砍 C 组，不减少重复次数。

| 指标 | 量法 | 通过线 | 当前基线 |
| :--- | :--- | :--- | :--- |
| OWNS miss 召回，top 10 | 后 30% thread 中被提示的遗漏文件占比 | ≥ 70% | 43%（全量，未切分） |
| 提示精度，top 10 | 被提示且确实改动的文件占比 | ≥ 10% | 2.4% |
| OWNS miss rate | 假设 Lead 采纳全部正确提示后，仍有遗漏的 thread 占比 | ≤ 10% | 20.5% |
| 探索类 tool call | 与 A 组配对差的中位数 | 减少 ≥ 25% | 占比 44% / 63% |
| 总 token（输入 + 输出，cache 分列） | 会话 usage，同上 | 减少 ≥ 15% | 未测 |
| 验收通过率 | 原 thread 的验收命令 | 不低于 A 组 | 未测 |
| 索引延迟与大小 | `roubao` 冷建 p95；磁盘占用 | ≤ 2 s；≤ 50 MB | 577 ms（单次）；1.4 MB |

**判定：**

- **B 的召回、精度和 miss rate 都达标** → 做第 3 步的 Lead 提示。
- **B 的 tool call 和 token 都达标，且验收通过率不降** → 才把命令写进 worker 提示。
- **只有 C 达标** → 另开 thread 评估符号级方案，先解决 Python 和多 worktree 索引。
- **都不达标** → 关闭这个方向，只保留第 1 步。

8 个任务的样本很小，在线部分只能识别大的差异。结果落在阈值附近时，按不达标处理。

## 附录：实测方法与局限

- **回放数据**：只读打开 `loomr.db`，取首个 intent 的 OWNS，与 `evidence_head` 的 diff 比较。316 个 thread 中，6 个没有 evidence，16 个 commit 已不在本地，88 个没有可识别的 OWNS，另有少数 diff 为空，剩 205 个。
- **diff 起点**：merge commit 取 merge-base；找不到对应 merge 的只取最后一个 commit。多 commit 的 fast-forward 分支因此会**低估**遗漏。
- **OWNS 解析**：用的是比 `parseOwns` 更宽松的解析器，抽查过部分结果，仍可能有误判。Lead 中途口头批准的扩围也计为遗漏。
- **排除项**：`web/dist/`、lock 文件、`.png` 和 `.svg` 不计入。
- **混合排序**：权重是手工设定的，没有调参，也没有留出验证集，所以 43% 只是当前原型的水平，不是这类方法的上限。
- **索引耗时**：从 git 对象读取，用 `Bun.Transpiler.scanImports` 解析，写入 SQLite；不含路径别名和包名 import。`roubao` 有 5,514 条非相对 import 没有解析成边，它的图因此不完整。
- **会话统计**：按命令文本归类，REPL 脚本的返回内容按脚本编号归回原调用。
- **未验证**：Spanner Omni 启动、SpannerCG 与 CodeGraph 的实际索引速度、符号级图的召回、任何真实的 token 节省。
