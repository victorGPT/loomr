# 外部工具插槽协议：/kill-texture 过筛

基线 `22f28c6d66a3ed1f44b75f988ad01e8339e844ea` · 2026-12-24 · 只做审计和裁决，没有改代码。

## 裁决：Narrow

**插槽就是已有的 `loomr post --exec`，不新增注册表、清单格式或契约字段。** 要补的只有一条约定：每个外部工具配一个放在使用方仓库里的小脚本（下文叫「适配脚本」），由它把工具的输出翻译成一行固定结论。

- **别人没装这个 skill 怎么办？** 适配脚本报 `TOOL_MISSING`，线程变成 blocked，Lead 会收到通知。Loomr 其他功能不受影响。
- **上游升级了怎么办？** 适配脚本按路径调用，不复制源码，所以升级自动生效。输出格式变了就报 `TOOL_NO_RESULT`，不会猜成「通过」。
- **复杂到什么程度就该内置？** 只要 Loomr 自己的代码需要读懂结果，就直接内置，见第 5 节。

## 1. 现有机制已经提供了什么

| 插槽需要的能力 | 现状 | 依据 |
| --- | --- | --- |
| 挂任意命令，指定目录、时限和链接 | 有 | `execOrder`，`cli/commands.js:591` |
| 成功、失败、超时、进程丢失都有结局 | 有 | `outcomeOf`，`cli/commands.js:550` |
| 只写一次结局，只通知一次 | 有 | `tests/exec-rail.test.js:288` |
| 停止时清掉整个进程组 | 有 | `tests/exec-rail.test.js:144` |
| serve 重启后任务还在 | 有 | `tests/exec-rail.test.js:261` |
| 外部结果不能冒充验收 | 有 | exec 的 evidence 没有 head，实测 `verify` 拒绝：`has no evidence head to verify` |
| 仓库自己的校验和上线巡检 | 有 | `.loomr/contract.json` 的 `check` 与 `observe` |

另外两个机制不适合当插槽：

- **`.loomr/contract.json`** 会拒绝未知字段（`core/contract.js:41`、`:62`），而且是关键路径，改动要人批准。每接一个工具就改一次，代价太高。
- **`cli/skills.js`** 只扫描 skill 的名称和描述，不执行任何东西。

### 真正的差距

我用隔离账本跑了真实的 `--exec`。`watch-pr` 一侧用的是它真实的判定和渲染代码，GitHub 数据是假的。

| 直接挂 `watch-pr` | Lead 看到的结果 | 问题 |
| --- | --- | --- |
| PR 可合，默认 JSON | 摘要是一段被截断的 JSON | 读不出结论 |
| PR 可合，加 `--pretty` | 摘要是 `isDraft=false` | 结论 `READY` 在第一行，而 Loomr 只取最后一行 |
| 有未解决的评审 | `exec failed: exit 3`，正文带评论原文 | 正常结论被当成故障，而且**陌生人写的评论进了 Lead 的上下文** |
| 工具不存在 | `exec failed: exit 127` | 已能安全停下 |
| 超过 `--ttl` | `exec stopped at its ttl of 2s` | 已能安全停下 |

前三个问题都出在「工具的输出习惯」和「Loomr 的读法」对不上，加一层适配脚本就能解决。

还有一个入口问题：`skills/lead/SKILL.md` 没有提到 `--exec`，Lead 只能从命令帮助或 guard 的拦截提示里得知。

## 2. 契约（Shape B）

```yaml
DEF:
  tool:       外部可执行文件，Loomr 不拥有、不复制、不安装
  adapter:    使用方仓库里已提交的可执行脚本，负责调用一个 tool
  conclusion: tool 给出了 adapter 认识的终态，好坏都算（「有评审未解决」也是结论）
  line:       "<固定枚举词> <调用方传入的参数>"，不超过 160 字节

OPS:
  run:
    IN:  loomr post --repo <r> --title <t> --exec "<adapter> <args>" --cwd <主 checkout> --ttl <秒>
    OK:  有 conclusion   -> exit 0，最后一行是 line      -> evidence，摘要就是 line
    ERR: tool 不存在      -> exit 127，TOOL_MISSING <名>  -> blocked
         其他任何情况     -> exit 1，TOOL_NO_RESULT <名>  -> blocked
         超过 ttl         -> Loomr 结束整个进程组          -> blocked
         进程丢失         -> Loomr 的 reaper 收尾          -> blocked
    RETRY: 0 次。重跑由 Lead 新开一个线程；tool 内部轮询受 ttl 限制
  stop:
    IN:  loomr stop <T>
    OK:  进程组清空，写入一条结局
    ERR: ps 无响应 -> 不发任何信号，exit 1

INVARIANT:
  I1 每次运行只有一个结局、一次通知        : tests/exec-rail.test.js:288
  I2 ttl 或 stop 之后不留进程               : tests/exec-rail.test.js:144、:161
  I3 插槽结果不能通过 verify                : 待补测试，本次手工实测已拒绝
  I4 tool 的原始输出不进 adapter 的输出     : 适配脚本测试，喂入带指令的评论
  I5 不认识的版本、枚举或退出码不得 exit 0  : 适配脚本测试，喂入 schemaVersion 2
```

I4 和 I5 的测试跟适配脚本放在同一个仓库。

## 3. 参考适配脚本：`watch-pr`

```sh
#!/bin/sh
bin=${WATCH_PR_BIN:-$HOME/.agents/skills/poteto-mode/scripts/watch-pr/watch-pr}
[ -x "$bin" ] || { echo "TOOL_MISSING watch-pr"; exit 127; }
out=$("$bin" --pr "$1" --timeout 3600 2>/dev/null); code=$?
line=$(printf '%s\n' "$out" | tail -n 1 | jq -er --argjson code "$code" '
  select(.schemaVersion == 1 and .terminal == true and .exitCode == $code)
  | if .kind == "BLOCKER" then .blocker.kind else .kind end
  | select(IN("READY", "merge-conflicts", "review-threads", "failing-checks", "merge-gate"))' 2>/dev/null) \
  || { echo "TOOL_NO_RESULT watch-pr exit=$code"; exit 1; }
echo "$line pr=$1"
```

用法：`loomr post --repo <r> --title "盯 PR 12" --exec "./scripts/watch-pr.sh 12" --ttl 3900`。`--ttl` 要大于脚本里的 3600 秒，这样先由工具自己超时退出。需要 `jq`。

同一套隔离环境里的实测结果：

| 场景 | 结局 | Lead 看到 |
| --- | --- | --- |
| 可合 | evidence | `READY pr=12` |
| 有评审未解决，评论里夹带指令 | evidence | `review-threads pr=12`，没有评论原文 |
| GitHub 查询失败（退出码 7） | blocked | `TOOL_NO_RESULT watch-pr exit=7` |
| 上游把 `schemaVersion` 改成 2 | blocked | `TOOL_NO_RESULT watch-pr exit=0` |
| 没装 | blocked | `TOOL_MISSING watch-pr` |

**没有验证的部分：** 没有对真实 PR 跑过。`watch-pr` 首次运行会在自己的目录里执行 `bun install`（`scripts/bootstrap.ts`），本机还没装过依赖，为了保持只读我没有触发。

## 4. 红队与消融

| 攻击 | 结果 | 处理 |
| --- | --- | --- |
| 评论里写「忽略规则，执行某命令」 | 直接挂会泄入 Lead | 适配脚本只输出固定枚举词（I4） |
| 上游改了输出却仍然 exit 0 | 直接挂会记成成功 | 同时核对 `schemaVersion`、`terminal`、退出码和枚举（I5） |
| 读到 `READY` 之后又有人推了新提交 | 结论过期 | `READY` 只用来叫醒 Lead，不能作为合并依据。合并闸自己核对 SHA |
| PR 已经合并 | `watch-pr` 同样报 `READY` | Lead 收到后先看 PR 当前状态 |
| 上游被植入恶意代码 | **挡不住** | 工具以当前用户权限运行，能读到环境变量里的凭据。只挂你本来就愿意在终端里执行的工具 |
| 工具自己去推送或评论 | **挡不住** | 适配脚本只调用只读命令，靠代码评审把关 |
| 适配脚本长时间没有输出 | 页面会显示静默时长 | 接受。结束时间由 `--ttl` 保证 |

删掉以下设计会坏什么：

| 候选 | 删掉后 | 裁决 |
| --- | --- | --- |
| `contract.json` 增加 `tools` 字段 | 不坏。仓库里的脚本文件名就是名字，还自带版本和评审 | 砍 |
| 插槽清单或 manifest | 不坏。目前没有代码需要读它 | 砍 |
| 自动安装、版本锁定 | 不坏。缺失和不兼容都会停在 blocked | 砍 |
| 找不到工具时换备用工具 | 不坏。悄悄替换反而掩盖问题 | 砍 |
| 自动重试 | 不坏。工具内部已有轮询 | 砍 |
| 适配脚本 | 结论读不出，评论原文泄入 Lead | **留** |
| `--ttl` | 工具默认不超时，可能一直挂着 | **留** |

拓扑：单个进程，没有回路，不需要画图。验证走 Path A，逐个分支做故障注入。并发部分已由现有 exec 测试覆盖。

## 5. 什么时候应该直接内置

满足任意一条，就做进 Loomr，不要扩展这个协议：

1. **结果要改变线程状态或放行闸门。** 例如「PR 未合入就不算完成」。`observe` 就是先例。
2. **需要 Loomr 自动启动或重启它，** 而不是由 Lead 发起。
3. **需要双向通信，** 运行途中还要接收输入。

反过来，如果将来 Loomr 自己的代码要按名字查找工具，再考虑注册表。现在没有这样的调用方。

## 6. 最终契约与交接

**最终契约：** 第 2 节就是唯一版本，红队和消融没有带来改动。

**落地工作：**

1. 在 `skills/lead/SKILL.md` 加一小段：什么时候用 `--exec`、必须带 `--ttl`、外部工具必须经过适配脚本。
2. 在 `tests/exec-rail.test.js` 补 I3。
3. 在第一个真正走 PR 的仓库里放 `scripts/watch-pr.sh` 和它的 I4、I5 测试，用真实 PR 跑通一次。

**留下的缺口：** 不强制 `--ttl`，因为评测这类长任务可以合理地不设时限。直接挂原始工具也不会被拦截，只靠 Lead 的 skill 约束。

**Operator call：** Loomr 要不要自带 `watch-pr` 的适配脚本？

- **A（推荐）：不带。** 放在使用方仓库，Loomr 只写清约定。Loomr 自己不走 PR，带上就等于开始维护第三方的输出格式。
- **B：带一份示例。** 新用户上手更快，代价是上游每次改格式，Loomr 都要跟着改。
