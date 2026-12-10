---
name: loomr
description: "Loomr 执行者协议：读取线程唯一要求（loomr show --since）、报进度与贴证据（loomr reply）、遇不可逆红线或要求冲突时挂待决（loomr reply --kind blocked --option）。"
---

# loomr（执行者协议）

> 在线程约束与不可逆红线之内，实现方式全由你自己掌控——我们不限制你如何完成，你的目标是尽最大努力、尽可能高效且准确地达成验收标准；唯有触及不可逆红线或要求冲突时，才挂 `blocked` 请拍板。

```sh
# 1. 读：线程 intent + 最新 decision / 人类回复是唯一要求
loomr show <T> [--since <cursor>] [--full]; loomr body <event_id>; loomr search <query>
# 2. 报：evidence 会自动通知编排者。优先带 --url（预览链接 / 截图路径 / PR，钉到 OKR 卡片、记入结项账本）
#    + --summary 一句老板看得懂的人话结论：交付了什么结果，不只写内部代码指标
loomr reply <T> --kind progress "<一句话进展>"
loomr reply <T> --kind evidence --cmd "<验收命令>" --exit 0 --head <sha> --summary "<人话结论>" --url <预览|截图|PR> "<说明>"
loomr reply <T> --kind evidence --file <path> --summary "<结论>" "<说明>"
# 3. 挂：不可逆红线，或新输入与线程要求矛盾（不要猜听谁的）
loomr reply <T> --kind blocked --blocked-kind awaiting_approval --option "<A>" --option "<B>" --recommend "<A>" "<背景与代价>"
```

不建吃灰散票：顺手发现的小问题当场修掉并加回归测试，或记进 `nmem` / 本线程 `reply`。
非阻塞环境或工具异常跑 `harness-friction --tool <名> "<现象>"` 记账后继续；留意 `show`/`reply` 回显的运行时长与 1h cache TTL 节奏。
