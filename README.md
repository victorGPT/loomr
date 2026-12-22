<p align="right"><b>English</b> · <a href="README.zh-CN.md">简体中文</a></p>

<p align="center"><img src="assets/loomr-logo.svg" width="160" alt="Loomr"></p>
<h2 align="center">One pure-code harness for all your coding agents.</h2>
<p align="center">Plug in Claude Code, Codex, AGY, and Pi to write code in isolated sandboxes — pure JS handles task routing, test verification, approvals, and merges.</p>

<p align="center"><img src="assets/readme-hero.png" width="960" alt="Loomr workbench: workspaces and live workers left, Lead chat with a pending decision center, threads right"></p>

<p align="center"><strong>Pure JS harness · 4 engines (Claude / Codex / AGY / Pi) · 202-LOC merge kernel · OS sandbox · Live OBSERVING feedback · Zero DB/Docker · Native desktop + mobile cockpit</strong></p>
<p align="center">Built on <a href="https://herdr.dev">Herdr</a> (<a href="https://github.com/herdrdev/herdr-core"><code>hc</code></a>) · Desktop mod forked from <a href="https://github.com/minchenlee/flockbook">Flockbook</a> (MIT)</p>

<p align="center"><a href="#see-loomr-in-action"><b>In Action</b></a> · <a href="#quickstart-3-minutes"><b>Quickstart</b></a> · <a href="#how-it-works"><b>Architecture</b></a> · <a href="#by-the-numbers"><b>Numbers</b></a> · <a href="#commands"><b>Commands</b></a> · <a href="#uninstall"><b>Uninstall</b></a></p>

## See Loomr in action

<p align="center"><img src="assets/readme-mobile.png" width="320" alt="Loomr on a phone: a decision card with two options, one recommended, above the message box"></p>
<p align="center"><b>One-tap rulings — desk or pocket.</b> Irreversible calls surface as Inbox cards; one tap records your verdict and resumes the fleet.</p>

<p align="center"><img src="assets/readme-ledger.png" width="900" alt="Verified thread event chain: intent, dispatched, progress, and evidence with command, exit 0 and commit SHA"></p>
<p align="center"><b>Cryptographic proof over prose.</b> Every merged branch binds exact command, exit code, and commit SHA — audited by <code>cli/kernel.js</code> against <code>main</code>.</p>

## Quickstart (3 minutes)

**Option A — Let your agent install it.** Paste into Claude Code, Codex, Antigravity (`agy`), or Pi:

```text
Install Loomr on this machine, step by step. If a step fails or prints "refuse:", stop and show me the output.
1. Check `hc --version` and `bun --version`. If missing: install hc via `curl -fsSL https://releases.herdr.dev/core/install.sh | sh`, bun from https://bun.sh, and remind me to grab the Herdr desktop app from https://herdr.dev if I want the desktop layout.
2. Clone https://github.com/victorGPT/loomr.git into ~/loomr (or `git pull --ff-only` if already cloned) and run `./install.sh` there.
3. Ensure ~/.local/bin is on PATH, run `loomr config`, and tell me the Lead/worker agent and model. If the worker model is unset, ask me which model I want and run `loomr config set worker.model <model>`.
4. Do not start the Lead yourself. Give me the exact command to run in a Herdr terminal: `cd <my repo> && loomr lead` (with --agent only if I want a non-default CLI).
```

**Option B — Wire it up by hand.** Requires macOS/Linux, [Herdr](https://herdr.dev) + [`hc`](https://github.com/herdrdev/herdr-core), [Bun](https://bun.sh), and any of `claude`, `codex`, `agy`, `pi`:

```sh
curl -fsSL https://releases.herdr.dev/core/install.sh | sh                                # 1. herdr-core (Herdr: herdr.dev, Bun: bun.sh)
cd ~ && git clone https://github.com/victorGPT/loomr.git && cd loomr && ./install.sh      # 2. CLI, Herdr mod, skills & guard hooks (~/.local/bin on PATH)
cd ~/your-repo && loomr init && loomr lead                                                # 3. lock .loomr/contract.json & boot Lead in Herdr
```

Switch Herdr to the `loomr` layout on desktop, or run `loomr serve` (`http://127.0.0.1:4200` / `--host <tailnet IP>`) for mobile and web.

| Tab | Role |
| --- | --- |
| **Chat** | Direct 1:1 line to your Lead (routine chatter & delta digests stay collapsed) |
| **Inbox** | Strictly decisions and `L2` gates awaiting your tap |
| **Threads** | Every piece of work, searchable, with one-click quoting into Chat |
| **Outline** | Per-workspace scratchpad (`outlines/<repo>.md`) with WIP-gated idle pull |

<details>
<summary><b>What <code>install.sh</code> touches</b></summary>

- Compiles `bin/loomr` and symlinks `~/.local/bin/loomr` (`loom`, `feed`).
- Links `layouts/loomr.json`, `mods/loomr`, and `mods/spec01-panel` into `~/.config/herdr-app`, plus the SHA256-verified `flockbook-modfeed` binary if missing.
- Installs `loomr guard` hooks/extensions for detected CLIs (`claude`, `agy`, `codex`, `pi`) and links `loomr` + `lead` skills. Idempotent; reversed cleanly by `./uninstall.sh`.

</details>

<details>
<summary><b>Configure agents, profiles &amp; autonomous portfolio (<code>~/.config/loomr/config.json</code>)</b></summary>

### Configure your agents & models

Defaults to the first CLI on `PATH`; edit directly, via `loomr config set|apply`, or via **Settings → Edit with Lead**:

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

Precedence: CLI flags → `LOOMR_*` env → `config.json` → `PATH`. `claude` workers require `model`; cross-vendor mismatches fail before launch (`pi` routes all vendors); `decision.provider` enables Gate 5's optional one-way brake. Inspect rules via `loomr config --schema`.

</details>

## How it works

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/architecture-dark.svg" />
    <img src="assets/architecture-light.svg" width="960" alt="Loomr pure-code deterministic control plane architecture" />
  </picture>
</p>

| Layer | Guarantee |
| --- | --- |
| **1. One append-only ledger bus** | `loomr.db` (SQLite WAL: events, bodies and thread projections commit together) is the sole bus: `HEAD`-bound proofs, 1-shot watchdog, and ≤ 400 B delta digests (`[since last turn: ...]`) keep the Lead prompt prefix cache-warm with zero noise interrupts. |
| **2. Stateless `E4 → E0` reconciler** | Folds the ledger fresh every 10 s with zero in-memory state: `L0` sprints elevate to `L1` cross-engine races (Cancel-on-Win); `L2` parks in Inbox; disjoint branches batch orthogonally (`loomr apply` atomic DAGs). |
| **3. OS sandbox & 202-LOC kernel** | Private `--no-hardlinks` clones run write-denied under `sandbox-exec`/`bwrap` with a single-writer outbox. [`cli/kernel.js`](cli/kernel.js) enforces 5 gates: 3-tier policy (29 critical paths), fail-closed `OWNS`, Goodhart V2 + `main`'s own tests, 45-LOC 5D manifold, and optional one-way semantic brake. |
| **4. Live `OBSERVING` & Auto-Ratchet** | `--setpoint` holds verified threads in `OBSERVING` until `loomr observe ok\|drift` rules on that `head` (timeout escalates to Inbox); behind-`main` branches re-judge via `git merge-tree` (0 LLM); 2-strike Auto-Ratchet compiles pitfalls into regression tests. |
| **5. Quiet cockpit & `/v1` bots** | Shared [`core/`](core) powers CLI, Herdr desktop mod, Tailscale web/mobile (foreign-`Origin` 403, `Edit with Lead` config, 80-line Lead read slice), and frozen `/v1` HTTP/SSE/MCP bots (5 verbs, 11 error codes, HMAC webhooks; bots never approve). |

<details>
<summary><b>Repo contract (<code>.loomr/contract.json</code> — 5 slots, 29 critical paths)</b></summary>

Read strictly from `main` by [`cli/contract.js`](cli/contract.js) (`.loomr/contract.json` is unconditionally `critical`). Optional `"require_setpoint": true` makes `loomr post` and `loomr apply` refuse a thread without a setpoint; `"observe_fanin": true` narrows that to threads with 2+ needs, and `"observe_paths": [...]` to threads that own a listed path, which `loomr verify` checks again against the real git diff (`--setpoint` puts the thread under observation); optional `"observe": "<command>"` is started by `loomr serve` once per verified head that enters `OBSERVING`. **Golden Path** discipline: **Drift & Stop-the-line** fixes contract + test together, **Contract Ratcheting** only tightens, **Contract Pruning** drops rule + test in one commit.

```json
{ "version": 1, "check": "./scripts/harness.sh check", "deliver": "./scripts/harness.sh ship --merge \"$LOOMR_BRANCH\" --retire", "probe": null,
  "critical": ["cli/guard.js", "cli/registry.js", "cli/policy.js", "core/policy.js", "cli/kernel.js", "cli/contract.js", "core/contract.js", "core/manifold.js", "cli/cache.js", "cli/confine.js", "scripts/harness.sh", "install.sh", "tests/acyclic.test.js", "tests/purity.test.js", "tests/layers.test.js", "tests/cache.test.js", "tests/dst.test.js", "tests/comments.test.js", "core/bot-contract.js", "core/bot-contract.lock.json", "tests/bot-contract.test.js", "tests/bot-redteam.test.js", "core/workspace.js", "tests/workspace-phase.test.js", "core/bot-spike.js", "tests/bot-webhook.test.js", "core/ledger.js", "core/reconciler.js", ".loomr/contract.json"] }
```

</details>

## By the numbers

| Number | What it holds | Enforced by |
| --- | --- | --- |
| **~10.6K LOC pure JS** | `core/` (2,351 LOC, zero I/O, no clock/random) + `cli/` (8,299 LOC); all state in one embedded SQLite file, with no database server, Docker, Redis, or broker | [`tests/purity.test.js`](tests/purity.test.js) |
| **4 engines, 1 pipeline** | Claude Code, Codex, AGY, and Pi share `L0`/`L1` execution, Lead edit guards, and 80-line source read slices | [`cli/reconciler.js`](cli/reconciler.js), [`cli/guard.js`](cli/guard.js) |
| **1,834+ tests** | Full suite + deterministic build + browser smoke via `./scripts/harness.sh check` | [`scripts/harness.sh`](scripts/harness.sh) |
| **3 × 2,000 seeded rounds** | Deterministic fault sims for autonomous loop, flaky bot webhooks, and crashing workspace ticks | [`tests/dst.test.js`](tests/dst.test.js), [`tests/bot-webhook.test.js`](tests/bot-webhook.test.js) |
| **~80 ms Biome lint** | Correctness, suspicious, and security rules across all source files before build | [`biome.json`](biome.json) |
| **0 · 0 · 0** | Import cycles, duplicate helpers, and non-URL prose comments | [`tests/acyclic.test.js`](tests/acyclic.test.js), [`tests/layers.test.js`](tests/layers.test.js), [`tests/comments.test.js`](tests/comments.test.js) |
| **202 + 45 LOC** | 5-gate merge kernel (`cli/kernel.js`) + zero-import 5D health manifold (`core/manifold.js`) | [`cli/kernel.js`](cli/kernel.js), [`core/manifold.js`](core/manifold.js) |
| **29 critical paths** | Hard-refused for autonomous merge; every edit requires human `--ack-critical` | [`.loomr/contract.json`](.loomr/contract.json) |
| **0 LLM calls / merge** | Behind-`main` branches re-judge via `git merge-tree` with 1-shot flaky retry; only text conflicts bounce | [`tests/reconciler.test.js`](tests/reconciler.test.js) |
| **5 verbs · 11 error codes** | Frozen `/v1` HTTP, SSE & stateless MCP `2026-07-28` bot contract with signed webhooks | [`tests/bot-redteam.test.js`](tests/bot-redteam.test.js) |
| **1 kernel · 2 cockpits** | Same `core/` powers CLI, native Herdr desktop mod, and Tailscale mobile/web workbench | [`core/`](core) |

## Commands

| Command | Action |
| --- | --- |
| `loomr init` · `loomr lead [--agent <cli>] [--resume [<id>]]` | Generate `.loomr/contract.json`; start or resume the repo's guarded Lead |
| `loomr ls [--filter blocked\|live\|all]` · `loomr show <T> [--full]` | List threads (blocked first); inspect status, dead ends, and events (`body <id>` for >1 KB) |
| `loomr post --repo <r> --title "..." --launch [--worker <p>\|--model <m>]` | Open thread and launch an isolated worker |
| `loomr post --repo <r> --title "..." --auto --tier L0\|L1\|L2 --owns <p> [--setpoint "..."]` | Enqueue an autonomous goal (optional live setpoint & `--observe-window`) |
| `loomr apply [<file>\|-] [--dry-run]` | Atomically post an approved multi-step JSON DAG |
| `loomr reply <T> --kind evidence\|blocked\|decision\|progress\|reply` | File proof, raise an Inbox card, or pin `--dead-end` |
| `loomr submit [<T>] -m "<msg>" --summary "<outcome>"` | Worker one-step close-out: commit, check, and file `HEAD` evidence |
| `loomr verify --thread <T> --cmd "..." --exit 0 --retire` | Attest evidence `head`, run Auto-Ratchet, and reclaim worktree/terminal |
| `loomr observe ok\|drift <T> --head <sha>` | Rule on an `OBSERVING` setpoint (`ok` verifies, and needs `--summary` + `--witness` or `--url`; `drift` triggers rework) |
| `loomr auto status\|tick` · `auto hold\|resume <T>` · `auto pause\|unpause` | Inspect/advance reconciler, hold a goal, or pause a repo |
| `loomr outline [read]` · `outline add <text> [--queue]` | Read or queue items in `outlines/<repo>.md` |
| `loomr config [--schema]` · `config set <k> <v>` · `config apply` | Inspect or atomically update agent/model/profile config |
| `loomr bot add\|ls\|revoke` · `bot webhook set\|clear\|test <id>` | Manage external bot tokens and signed outbound webhooks |
| `loomr serve [--host 127.0.0.1] [--port 4200]` | Run web/mobile cockpit, outline idle pull, and 10 s reconciler loop |

Run `loomr --help` for the full reference (`retire`, `ratchet`, `withdraw`, `supersede`, `prune`, `update`, `migrate`, env vars).

<a id="uninstall"></a>
## Upgrade & Uninstall

```sh
# Upgrade (LOOMR_NO_UPDATE_CHECK=1 disables background release checks)
cd ~/loomr && git pull && ./install.sh && loomr --version
launchctl kickstart -k gui/$(id -u)/com.local.loomr-serve     # reload web cockpit (if using launchd)

# Once, if .state still holds feed-v2.jsonl: Loomr now keeps one SQLite file, loomr.db, and refuses the old store
launchctl bootout gui/$(id -u)/com.local.loomr-serve          # stop loomr serve first, however you run it
loomr migrate                                                 # copy, check, swap in loomr.db; the old files move to a backup folder
launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/com.local.loomr-serve.plist
loomr migrate --rollback <backupDir>                          # only to undo it: every old file back, byte for byte

# Zero-residue uninstall (keeps stock Herdr mods & ~/.config/loomr/config.json untouched)
./uninstall.sh --dry-run       # preview every removal/restore; touches nothing
./uninstall.sh                 # reverse install.sh item by item; keeps .state
./uninstall.sh --purge-state   # also wipe .state, bin/, and Herdr data for Loomr's mods
```

## Built on & Credits

- **[Herdr](https://herdr.dev) & [`herdr-core` (`hc`)](https://github.com/herdrdev/herdr-core)** — persistent terminal runtime and desktop host for live agent sessions and the native `loomr` mod.
- **[Flockbook](https://github.com/minchenlee/flockbook)** by Minchen Lee (MIT, [`mods/loomr/LICENSE`](mods/loomr/LICENSE)) — upstream base for `mods/loomr` and the SHA256-verified `flockbook-modfeed` helper.
- **[Kubai Icons](https://github.com/kubai087/kubai-icons)** by Kubai087 — line-style UI icon system shared across desktop and web.
- **[lody.ai](https://lody.ai)** — inspiration for the keyboard-first outliner workflow.
- **[Amp](https://ampcode.com)** — inspiration for custom named prompts and pinned one-tap composer buttons.
- **[MiniMax Code](https://arxiv.org/abs/2612.13801)** — prefix-cache-friendly prompt layout and harness efficiency, surfaced by [@\_changyo\_](https://x.com/_changyo_/status/2133782160532210029).
- **[@realwezzard](https://x.com/realwezzard/status/2133202305172586791)** — stateless dynamic Lead addressing.
- **[@javsolgar](https://x.com/javsolgar/status/2133109881901130228)** — controlled autonomous routing and decision-model delegation.
- **[@syeerzy](https://x.com/syeerzy/status/2133493494303916538)** — 5D health manifold, Merkle action caching, and orthogonal concurrency.
- **[@teach\_fireworks](https://x.com/teach_fireworks/status/2133505979832779212)** — HITL Versioned Approval binding human sign-offs to immutable snapshots.
- **[@huangruiteng](https://x.com/huangruiteng/status/2133913552016851294)** — agent-first, non-interrupting inbox keeping the human on the loop.

Agent protocol & invariants: [AGENT.md](AGENT.md) · License: [MIT](LICENSE), Copyright (c) 2026 victorGPT.
