<p align="right"><b>English</b> · <a href="README.zh-CN.md">简体中文</a></p>

<p align="center"><img src="assets/loomr-logo.svg" width="160" alt="Loomr"></p>

<h2 align="center">Run several coding agents at once. Let plain code decide when the work is done.</h2>

<div align="center">

A mod and layout for [Herdr](https://herdr.dev) ([herdr-core / hc](https://github.com/herdrdev/herdr-core)) · The desktop mod is forked from [Flockbook](https://github.com/minchenlee/flockbook) (MIT)

</div>

<p align="center">
  <a href="#what-it-is"><b>What it is</b></a> ·
  <a href="#how-it-works"><b>How it works</b></a> ·
  <a href="#install"><b>Install</b></a> ·
  <a href="#everyday-commands"><b>Commands</b></a> ·
  <a href="#upgrade"><b>Upgrade</b></a> ·
  <a href="#uninstall"><b>Uninstall</b></a>
</p>

<p align="center"><img src="assets/readme-hero.png" width="960" alt="The Loomr workbench: workspaces and live workers on the left, the Lead chat with a pending decision in the middle, threads on the right"></p>

<p align="center"><sub>The real Loomr web workbench, running on demo data.</sub></p>

---

## What it is

In each repo you talk to one agent, the **Lead**. It plans the work and hands pieces to other agents, the **workers**. Each worker codes in its own git worktree or sandboxed clone. Loomr itself is plain code, not a model: it writes every step to one log file, checks each branch, and merges only what passes. You answer the few questions that really need you, at your desk or on your phone.

What makes it different:

- **Agents do the work. Code keeps score.** Agents write code and report facts. Code decides a thread's status, whether a branch may merge, and what runs next. A model that makes things up, loses its context or stalls can't break that.
- **Four agent CLIs, all equal.** Claude Code (`claude`), Codex (`codex`), Antigravity (`agy`) and Pi (`pi`) can each be the Lead or a worker. Mix them, or race them on the same task.
- **Small.** About 9,500 lines of JavaScript in `cli/` and `core/`, plus one append-only log file. No database, no Docker, no queue. `uninstall.sh` takes it all back out.

| | A typical multi-agent setup | Loomr |
| --- | --- | --- |
| **Who runs the pipeline** | A manager model that routes sub-agents by prompt | Plain code: a planner and a loop that read one log |
| **Who says "done"** | The agent that did the work | A check that runs your tests on the exact commit, and again on the latest `main` before merge |
| **Which agents** | Usually one vendor | Claude Code, Codex, Antigravity and Pi |
| **After a crash** | The plan in the manager's context is gone | Nothing is lost: state is rebuilt from the log on every pass |
| **What you watch** | Many terminals or chat windows | One chat with the Lead, and an Inbox of decisions |

---

## How it works

```
  You: web page, phone, or Herdr desktop
    |  chat, and answers to decision cards
    v
  Lead (one per repo): plans and splits work, never edits code itself
    |  loomr post / loomr apply
    v
  The log: ~/loomr/.state/feed-v2.jsonl (append-only, every event)
    |  read again from scratch every 10 s
    v
  Reconciler: launches workers, checks branches, merges, one step at a time
    |                                 |
    v                                 v
  Workers in sandboxed clones      Kernel: may this branch merge?
```

Code enforces everything it can: the binary, the hooks, the OS sandbox and the tests. Two skills, [`skills/lead`](skills/lead/SKILL.md) and [`skills/loomr`](skills/loomr/SKILL.md), tell the agents the rest.

### One log for everything

- Every event is one line in `~/loomr/.state/feed-v2.jsonl`: a new task, a dispatch, progress, evidence, a decision, a verify. Lines are never edited or deleted. A body over 1 KB goes to `blobs/<sha256>` next to it.
- No event says "this is done". Status is worked out from the events, the live terminals and the verify results.
- A worker proves its work with evidence: the command it ran, the exit code, and the commit (or a file's SHA-256). A thread counts as verified only when a passing `loomr verify` names that same commit. Change one byte and the old proof no longer counts.
- Messages go through the log too. When the Lead or you reply on a thread, `loomr reply` writes it down, then sends the live worker one short notice that points to it. If no live worker can take your answer, it goes to the repo's Lead, so an approval never gets stuck on a dead worker.
- After each message to a worker, a watchdog waits. A worker that goes quiet with no commit and no event gets one nudge. If it stays quiet, errors out, or its terminal disappears, the Lead is told.
- Read only as deep as you need: `loomr brief`, then `loomr show <T> --since <cursor>`, then `loomr body <event_id>`.
- A Lead that crashed or got closed comes back with `loomr lead --resume`, its guard still on.

### Goals that run on their own

Hand the Lead a plan and walk away. `loomr apply` writes a whole multi-step plan at once, and refuses all of it if a key, a path or a dependency is wrong or loops. `loomr post --auto` adds a single goal.

The reconciler ([`cli/reconciler.js`](cli/reconciler.js)) runs every 10 seconds inside `loomr serve`, or once by hand with `loomr auto tick`. Each pass reads the log fresh and takes one step. It keeps nothing in memory, so killing it or rebooting loses nothing.

Each goal steps down five levels: `E4` open → `E3` candidate → `E2` proven → `E1` delivered → `E0` verified. When a goal reaches `E0`, the goals that `--needs` it can start.

Goals come in three tiers:

- **`L0`**: one worker. If it hits a dead end, crashes or fails a check, the goal moves up to `L1`.
- **`L1`**: several models race in separate clones (`claude:opus` and `agy` by default). The first branch that passes wins, and the rest are stopped.
- **`L2`**: never starts on its own. Deploys, public pushes and taste calls wait in your Inbox. They hold up only themselves and the goals that need them.

Brakes: a `BLOCKED` thread outside `L2` pauses the whole repo. Two failed ships in a row trip a breaker. A failed goal waits in `auto_hold` until you resume it. Proven branches that touch unrelated files ship together instead of one by one.

The Lead isn't woken for routine news. Ships, passing verifies and proven evidence fold into one short line, `[since last turn: ...]`, in front of its next turn. Blocks, holds, failures and your answers interrupt it right away. Its prompt prefix stays the same from turn to turn, so the cache stays warm.

The Lead can't just stop, either. While worker evidence on its repo has no verify, no answer and no blocked card, its stop is refused. With a decision model set up, Loomr also asks it whether the Lead is pushing work back onto you; if the model is off or slow, the stop goes through. It never refuses twice at the same point. An AGY Lead's own `ask_question` picker is refused too, because decisions belong in the Loomr Inbox.

### What a branch must pass before it merges

[`cli/kernel.js`](cli/kernel.js) decides. It reads only git and the scope the goal declared, never the agent's own account. The checks, in order:

1. **Tier.** Worked out from the changed paths, judged against `main` so a branch can't lower its own tier:

   | Tier | Paths | What it takes |
   | --- | --- | --- |
   | `docs` | Root `*.md`, `docs/`, `preview.png` | A fast test (`tests/public-surface.test.js`) |
   | `standard` | Everything else | The full check |
   | `critical` | The `critical` list in `.loomr/contract.json` | The full check plus a human sign-off (`--ack-critical`); never merged automatically |

2. **Scope.** Every changed path must be inside the goal's `OWNS` list. No list means no merge.
3. **No weakened tests.** It refuses skipped tests, empty tests, always-true asserts, commented-out asserts, and fewer tests than before. Then it runs `main`'s own copy of each changed test against the branch's code, so a branch can't rewrite the tests that judge it.
4. **Size sanity.** It compares the change with the repo's history (files touched, lines changed, folders spanned) and flags large untested code or huge rewrites.
5. **An optional decision model.** Off by default. When on, it runs last and can only make things stricter.

Then, at ship time:

- `main` may have moved since the proof, so every ship judges the branch again on today's `main`. A branch that is behind isn't sent back to rebase. Loomr merges it with `main` in a throwaway private clone (`git merge-tree`, no model involved) and runs the check on that merge. Only a real text conflict goes back to the worker, with the conflicting files named.
- A red check runs once more on the same tree. If it passes the second time, the proof says so (`flaky_retry`).
- A failure the worker can fix goes back to it once, with the reason and the end of the check's output.
- Only you can settle an `awaiting_approval` card. Saying no approves nothing. A goal that asked ships only the exact commit you approved.
- A passed check is cached by the hash of the files it reads, so an unchanged check doesn't run again. Delivery merges into `main` one branch at a time and never pushes.

### Sandboxed workers

Each autonomous worker gets its own private clone and runs inside the OS sandbox: `sandbox-exec` on macOS, `bwrap` on Linux. It can write only to its clone, its temp folder and its outbox. It can't read secrets, reach the cockpit port or write the log. Its replies land in the outbox as drafts, and the reconciler posts them under the worker's real identity, whatever a draft claims. On a host with no sandbox, nothing launches (`LOOMR_NO_SANDBOX=1` opts out).

### The repo contract

Any repo plugs in through `.loomr/contract.json`. `loomr init` writes it from what it finds: Bun/Node, Python, Rust, Go, Make, or your own script. Review it and commit it to `main`. Loomr reads it only from `main`, never from a branch, and the file itself is always `critical`.

| Field | What it is |
| --- | --- |
| `critical` | Paths only a human may merge |
| `check` | The acceptance command, run on the branch (or on its merge with `main`) |
| `deliver` | The ship command, run in the main checkout; it must be safe to run twice |
| `probe` | Optional; runs after `deliver`, and the goal is verified only when it exits 0 |

Loomr's own `check` is `./scripts/harness.sh check`. It is the **Golden Path**: the only way a change gets accepted, with no hand-built substitute. When the harness and its contract drift apart, **Drift & Stop-the-line**: stop, fix the contract and its regression test together, then rerun. **Contract Ratcheting**: rules only get stricter. **Contract Pruning**: an outdated rule goes only together with its test, in one commit.

Lessons stick. A failed approach recorded with `--dead-end` stays on the thread and is handed to the next worker. Every passing `loomr verify` also runs `loomr ratchet`: when a thread needed too many rounds, or a file got fixed three times in two weeks, it writes a brief for a test that fails first and then passes.

### The cockpit

The same rules in `core/` drive the CLI, the Herdr desktop mod and the web page that `loomr serve` hosts. The web page works on a phone. There is no login: your Tailscale network is the boundary, and a write from a foreign origin gets `403`.

| Tab | What it holds |
| --- | --- |
| **Chat** | Your one-on-one chat with the Lead: text, screenshots, saved prompts and skills |
| **Inbox** | Only the decisions and `L2` goals waiting on you |
| **Threads** | All the work, searchable; quote any of it into Chat in one click |
| **Outline** | A notes file per workspace (`outlines/<repo>.md`) |

- **Quiet chat.** Worker chatter and routine tool calls fold into short summaries you can open.
- **Decision cards.** A real question shows up as a card with options and a recommended pick. One tap answers it. A verified thread never asks again, and **Dismiss** closes a stale card without approving anything.
- **Workspaces.** The sidebar shows only open workspaces. **+** opens one: pick from **Recent** (closed local checkouts, open or resume), type a **Folder** path, or start a **New** one under `workspace_root` (`~/Developer` by default). **Close** always asks first, and if workers are running, lets you keep them or stop them.
- **Outline.** Jot ideas down. Queue a line and, once the repo is idle (no blocked thread, no busy worker, an idle Lead), `loomr serve` hands it to the Lead and strikes it through. Changed your mind? The **×** next to the **Sent** tag unmarks it, so you can edit and send it again; lines under it that were already sent stay struck.
- **Stop and Terminal.** **Stop** interrupts a working Lead, and a message the Stop cut off is sent again once. The Terminal sheet has a touch keypad, so you can answer TUI prompts from your phone.
- **Settings.** A read-only view of your config. **Edit with Lead** lets you say the change in plain words; the Lead writes it through `loomr config apply`, all of it or nothing.
- **Update badge.** Shows up when a newer release is out (see [Upgrade](#upgrade)).

### Chat bots from outside

A chat bot you run somewhere else can work with Loomr through the `/v1` API of `loomr serve`.

- `loomr bot add <id> --repos <r1,r2>` issues a token (shown once; only its hash is kept) and prints the remote MCP config to paste into the bot's client.
- The bot gets five verbs: `inbox`, `card`, `answer`, `propose` and `events`, over HTTP, SSE or MCP (`/v1/mcp`, MCP version 2026-07-28).
- A bot can't approve anything. Its approval turns into a ticket you confirm in the Inbox. It can propose a new workspace too, which you confirm the same way.
- A bot talks only to the Lead, never to a worker. The Lead answers it with `loomr reply <T> --kind reply --to-bot`.
- `loomr bot webhook set <id> --url <https url> --secret-stdin` makes `serve` push to the bot when something new waits on you. Pushes are grouped over a short window (10 s by default), signed, and retried with backoff. The secret sits in its own `0600` file, not in the config.

### Rules the code holds itself to

- `core/` is pure: no file system, network, clock or randomness (`tests/purity.test.js`).
- No import cycles, and layers only point down (`tests/acyclic.test.js`, `tests/layers.test.js`).
- `./scripts/harness.sh check` starts with a Biome lint (correctness, suspicious and security rules only) that finishes in under a second, then builds and runs the suites.
- A 2,000-round seeded simulation of the autonomous loop runs in the suite (`tests/dst.test.js`).

---

## See it in action

### Answer from your desk or your phone

When a worker or an `L2` goal needs a real call, it shows up in Chat and Inbox as a card with clear options and a recommended pick. One tap writes your answer to the log and the work moves on.

<p align="center"><img src="assets/readme-mobile.png" width="320" alt="Loomr on a phone: a decision card with two options, one recommended, above the message box"></p>

### Every finished thread shows its proof

Each finished branch comes with a receipt: the exact command, its exit code and the commit. Open any thread to follow it from the first request to the final verify.

<p align="center"><img src="assets/readme-ledger.png" width="900" alt="A verified thread opened to its event chain: intent, dispatched, progress, and evidence with command, exit 0 and commit"></p>

---

## Install

You need macOS or Linux, [Herdr](https://herdr.dev) with [`herdr-core` (`hc`)](https://github.com/herdrdev/herdr-core), [Bun](https://bun.sh), and at least one agent CLI (`claude`, `codex`, `agy` or `pi`).

### Option A: let your agent install it

Paste this as is into Claude Code, Codex, Antigravity (`agy`) or Pi:

```text
Install Loomr on this machine, step by step. If a step fails or prints "refuse:", stop and show me the output.

1. Check that `hc --version` and `bun --version` both work.
   - No hc: run `curl -fsSL https://releases.herdr.dev/core/install.sh | sh`
   - No bun: install it from https://bun.sh
   - Remind me to get the Herdr desktop app from https://herdr.dev if I want the desktop layout.
2. Clone https://github.com/victorGPT/loomr.git into ~/loomr. If that is already a Loomr checkout,
   run `git pull --ff-only` in it instead. Then run ./install.sh there.
3. Make sure ~/.local/bin is on my PATH, then run `loomr config`. Tell me which agent and model
   the Lead and the workers will use. If it says the worker model is unset, ask me which model
   I want and save it with `loomr config set worker.model <model>`.
4. Do not start the Lead yourself. Give me the exact command to run in a Herdr terminal:
   `cd <my repo> && loomr lead`, with --agent only if I want a different agent from the default.
```

When it's done, run the command it gives you, then open the cockpit as in step 4 below.

### Option B: by hand

**1. Install `hc`, Herdr and Bun**

```sh
curl -fsSL https://releases.herdr.dev/core/install.sh | sh
```

Get the Herdr desktop app from [herdr.dev](https://herdr.dev) and Bun from [bun.sh](https://bun.sh).

**2. Clone and install**

```sh
cd ~ && git clone https://github.com/victorGPT/loomr.git && cd loomr && ./install.sh
```

One clone holds the CLI and the Herdr mod. Make sure `~/.local/bin` is on your `PATH`.

**3. Write the repo contract and start the Lead** (in a Herdr terminal)

```sh
cd ~/your-repo
loomr init          # writes .loomr/contract.json; review it and commit it to main
loomr lead          # picks an installed agent CLI, or pass --agent claude|codex|agy|pi
```

**4. Open the cockpit**

- **Desktop:** switch Herdr to the `loomr` layout.
- **Phone, tablet or another machine:** run `loomr serve` and open `http://127.0.0.1:4200`. To reach it over Tailscale, use `--host <tailnet IP>` or `tailscale serve`.

<details>
<summary><b>What <code>install.sh</code> changes on your machine</b></summary>

- Builds `bin/loomr` and links `~/.local/bin/loomr` (plus the aliases `loom` and `feed`).
- Links `layouts/loomr.json`, `mods/loomr` and `mods/spec01-panel` into `~/.config/herdr-app`.
- Downloads the SHA256-checked `flockbook-modfeed` helper into `~/.config/herdr-app/flockbook/bin` if it's missing (only that one binary).
- Adds the `loomr guard` hooks to whichever of Claude Code, AGY, Codex and Pi you have, and links the `loomr` and `lead` skills into `~/.claude/skills` and `~/.agents/skills`.

Running it again is safe, and [`uninstall.sh`](#uninstall) undoes every item.

</details>

### Configure your agents & models

With no config file, Loomr uses the first agent CLI it finds on `PATH`. To choose, write `~/.config/loomr/config.json`:

**Claude Code only**

```json
{ "lead": { "agent": "claude", "model": "opus" }, "worker": { "agent": "claude", "model": "opus" } }
```

**Codex only**

```json
{ "lead": { "agent": "codex" }, "worker": { "agent": "codex" } }
```

**Antigravity (`agy`) only**

```json
{ "lead": { "agent": "agy" }, "worker": { "agent": "agy" } }
```

**Mixed: AGY leads, Claude Code works, with named worker profiles and settings for autonomous goals**

```json
{
  "lead":    { "agent": "agy" },
  "worker":  { "agent": "claude", "model": "opus" },
  "workers": [{ "name": "docs", "agent": "claude", "model": "sonnet", "when": "docs and small fixes" }, { "name": "deep", "agent": "codex" }],
  "auto":    { "wip": 2, "l0": ["claude:opus"], "l1": ["claude:opus", "agy"] }
}
```

```sh
loomr config                          # what is set, and where each value comes from
loomr config set worker.agent codex   # change one key without editing JSON
loomr config --schema                 # every field and rule, with live models, straight from the checks
loomr config apply --file new.json    # check and write whole sections, all or nothing
```

- `post` or `dispatch --launch --worker <profile>` takes the agent, model and effort from that profile in `workers`; flags you pass still win.
- `model` is optional, except for `claude` workers (and `claude` entries in `auto.l0` / `auto.l1`).
- Order: CLI flags, then `LOOMR_*` env vars, then the config file, then `PATH`. A model from another vendor is refused before launch; Pi is the exception, it can use any vendor.
- `decision.provider` (off by default; `gemini-decision-2`, `jev`, `jev-omni` or a `custom` endpoint) turns on the optional decision model: the last merge check, the Lead's stop check, and picking a light or heavy model for `--launch`.
- Or skip the JSON: open **Settings → Edit with Lead** and say what you want.

---

## Everyday commands

| Command | What it does |
| --- | --- |
| `loomr init` | Write `.loomr/contract.json` for this repo |
| `loomr lead [--agent claude\|codex\|agy\|pi] [--model <m>] [--resume [<id>]]` | Start the repo's one Lead (`--force` to take over), or bring its last session back |
| `loomr ls [--repo <r>] [--filter blocked\|live\|all]` | List threads, blocked ones first |
| `loomr show <T> [--since <id>] [--full]` · `body <id>` · `search <q>` | Read a thread, one long event, or search them all |
| `loomr post --repo <r> --title "..." --launch [--worker <profile>\|--model <m>]` | Open a thread and start a worker in its own worktree |
| `loomr post --repo <r> --title "..." --auto --tier L0\|L1\|L2 --owns <p>` | Hand a goal to the reconciler (`L0` and `L1` need `--owns`) |
| `loomr apply [<file>\|-] [--dry-run]` | Post an approved multi-step JSON plan, all of it or none |
| `loomr reply <T> --kind progress\|evidence\|decision\|blocked\|reply` | Report progress, file proof, ask for a decision, or record a `--dead-end` |
| `loomr submit -m "<msg>" --summary "<outcome>"` | A worker's close-out in one step: commit, run the check, file the evidence |
| `loomr verify --thread <T> --cmd "..." --exit 0 --retire` | Confirm the thread's evidence, run the ratchet, and clean up its terminal and worktree |
| `loomr retire [<T>\|--all] [--dry-run]` | Clean up terminals and worktrees of finished threads |
| `loomr ratchet <T>` | Check a thread for repeat trouble and print a brief for a regression test |
| `loomr auto status\|tick` · `auto hold\|resume <T>` · `auto pause\|unpause --repo <r>` | Look at or step the reconciler, park a goal, or pause a repo |
| `loomr outline [read]` · `outline add <text> [--queue]` | Read or add to `outlines/<repo>.md` |
| `loomr withdraw <T>` · `supersede <T> --by <T2>` · `prune [--dry-run]` | Retire threads for good (history stays); their terminals and worktrees go with them |
| `loomr config [--schema]` · `config apply` · `config set <key> <v>` | Read, explain or write the config |
| `loomr bot add\|ls\|revoke` · `bot webhook set\|clear\|test <id>` | Manage outside chat bots and their webhooks |
| `loomr serve [--host 127.0.0.1] [--port 4200]` | Serve the web cockpit and run the 10 s reconciler loop |
| `loomr --version` · `loomr update [--json]` | Print the version, or check GitHub for a newer release now |

A full round trip from your shell:

```sh
loomr post --repo your-repo --title "Fix login redirect" --body "Done when bun test passes" --launch --model opus
loomr ls && loomr show <T>
loomr verify --thread <T> --cmd "bun test" --exit 0 --retire
```

`loomr --help` lists every command, flag and environment variable.

---

## Upgrade

The version lives in one place, `package.json`. `loomr serve` checks the [latest GitHub release](https://github.com/victorGPT/loomr/releases/latest) in the background, at most once a day. When a newer one is out, the sidebar shows a small **Update** badge (dismiss it once per release) and `loomr --version` prints one more line. `loomr update` checks right away. A failed check stays silent and never slows anything down. `LOOMR_NO_UPDATE_CHECK=1` turns checking off.

```sh
cd ~/loomr && git pull && ./install.sh   # rebuilds bin/loomr and prints the installed version
loomr --version                          # loomr 0.1.0
```

Then restart `loomr serve` so the web page runs the new build. If it runs as the launchd service: `launchctl kickstart -k gui/$(id -u)/com.local.loomr-serve`.

---

## Uninstall

`uninstall.sh` undoes `install.sh` item by item, and can show you what it would do first.

```sh
./uninstall.sh --dry-run       # list every removal or restore; change nothing
./uninstall.sh                 # undo install.sh; keep .state (your threads and history)
./uninstall.sh --purge-state   # also delete .state, bin/ and Herdr's data for Loomr's mods
```

It removes only what Loomr put there: links into a Loomr checkout, the `loomr guard` hooks in all four agents, its launchd service if there is one, and `flockbook-modfeed` if Loomr installed it and no standalone Flockbook uses it. Stock Herdr mods, `~/.config/loomr/config.json` and everything else stay as they are.

---

## Credits

- **[Herdr](https://herdr.dev) and [`herdr-core` (`hc`)](https://github.com/herdrdev/herdr-core)**: the terminal runtime and desktop host that keep agent sessions and the `loomr` mod running.
- **[Flockbook](https://github.com/minchenlee/flockbook)** by Minchen Lee (MIT, [`mods/loomr/LICENSE`](mods/loomr/LICENSE)): the base of `mods/loomr` and the `flockbook-modfeed` session helper.
- **[Kubai Icons](https://github.com/kubai087/kubai-icons)** by Kubai087: the line icons on desktop and web.
- **[lody.ai](https://lody.ai)**: the idea for the keyboard-first outline.
- **[Amp](https://ampcode.com)**: the idea for named prompts and pinned one-tap buttons.
- **[MiniMax Code](https://arxiv.org/abs/2612.13801)**: ideas for a cache-friendly prompt layout and an efficient harness, pointed out to us by [@\_changyo\_](https://x.com/_changyo_/status/2133782160532210029).
- **[@realwezzard](https://x.com/realwezzard/status/2133202305172586791)**: finding the Lead by state, not by a fixed address.
- **[@javsolgar](https://x.com/javsolgar/status/2133109881901130228)**: controlled autonomous routing, and handing small calls to a decision model.
- **[@syeerzy](https://x.com/syeerzy/status/2133493494303916538)**: the size sanity check, caching passed checks by content hash, and shipping unrelated branches together.
- **[@teach\_fireworks](https://x.com/teach_fireworks/status/2133505979832779212)**: tying each human approval to one exact commit.
- **[@huangruiteng](https://x.com/huangruiteng/status/2133913552016851294)**: an Inbox that keeps you in the loop without interrupting any agent's turn.

---

Agent rules, the event schema and state rules: [AGENT.md](AGENT.md).
License: [MIT](LICENSE), Copyright (c) 2026 victorGPT.
