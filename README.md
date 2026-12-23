<p align="right"><b>English</b> · <a href="README.zh-CN.md">简体中文</a></p>

<p align="center"><img src="assets/loomr-logo.svg" width="160" alt="Loomr"></p>
<h2 align="center">One pure-code harness for all your coding agents.</h2>
<p align="center">Plug in Claude Code, Codex, AGY, and Pi to write code in isolated sandboxes — pure JS handles task routing, test verification, approvals, and merges.</p>

<p align="center"><img src="assets/readme-hero.png" width="960" alt="Loomr workbench: workspaces and live workers left, Lead chat with a pending decision center, threads right"></p>

<p align="center"><strong>Pure JS harness · 4 engines (Claude / Codex / AGY / Pi) · Single embedded SQLite WAL · Zero server/Docker · FTS5 progressive disclosure · 202-LOC merge kernel · OS sandbox · Live OBSERVING feedback · Native desktop + mobile cockpit</strong></p>
<p align="center">Born out of <strong>Lauren Tan (<code>@poteto</code>)</strong>'s <strong><code>pstack</code></strong> programming methodology — turning <em>"encode lessons in structure, not prose"</em> and <em>"go deep before going parallel"</em> into a deterministic multi-agent harness.</p>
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
| **Threads** | Every piece of work, searchable via SQLite FTS5, with one-click quoting into Chat |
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

### Design philosophy (`pstack` → pure code)

Loomr compiles Lauren Tan (`@poteto`)'s `pstack` engineering principles into deterministic, executable mechanisms:

| `pstack` principle | Loomr mechanism |
| --- | --- |
| **Encode lessons in structure, not prose** *(Inverted Trust Pyramid)* | [`cli/guard.js`](cli/guard.js) (`PreToolUse` / `Stop` hard hooks), [`tests/layers.test.js`](tests/layers.test.js) / [`tests/acyclic.test.js`](tests/acyclic.test.js) / [`tests/purity.test.js`](tests/purity.test.js), and 2-strike Auto-Ratchet compiling repeat pitfalls into regression tests. |
| **Prove it works — evidence over prose** *(Show Me Your Work)* | [`cli/kernel.js`](cli/kernel.js) (202-LOC verifier binding exact command, exit 0, and `HEAD` SHA against `main`) + live `OBSERVING` auto-probes (`observe_fanin`, `observe_paths`, [`scripts/observe.sh`](scripts/observe.sh)). |
| **Guard the context window & minimize reader load** *(`/no-prose`)* | SQLite-native progressive disclosure (`brief --after <seq>`, `ls --limit 30`, `show` signal folding + `OWNS:`, FTS5 `snippet()`), 80-line Lead source-read slice, and prefix-cache-warm prompts. |
| **Go deep before going fast — no slop factories** *(100x invariants & property testing)* | OS-level `sandbox-exec` / `bwrap` confinement, `OWNS:` path isolation, lock-free `orthogonalBatch` parallel merges, and 2,000-seed Deterministic Simulation Testing ([`tests/dst.test.js`](tests/dst.test.js), 122,535 steps, 0 invariant violations). |

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/architecture-dark.svg" />
    <img src="assets/architecture-light.svg" width="960" alt="Loomr pure-code deterministic control plane architecture" />
  </picture>
</p>

| Layer | Guarantee |
| --- | --- |
| **1. Single `bun:sqlite` WAL store (`loomr.db`)** | Atomic `events` + `blobs` + materialized `threads` / `verifies` / `seats` + `kv` / `notify_queue` / `locks` + `events_fts` commit in one embedded SQLite WAL file (zero JSONL, zero `flock`/`Atomics.wait`, zero external DB/Docker/Redis). `HEAD`-bound proofs, 1-shot watchdog, and ≤ 400 B delta digests (`[since last turn: ...]`) keep Lead prompt prefixes cache-warm with zero noise interrupts. |
| **2. SQLite-native progressive disclosure** | **L0** `loomr ls` (SQL pushdown, default 30-row cap with hidden count + `--limit 0`, unbounded `--json`) and `loomr brief` (pure SQL index query + stateless `--after <seq>` delta cursor + `seq <N>` footer); **L1** `loomr show <T>` (explicit `OWNS:` header regardless of body length, signal folding collapsing superseded `progress` events with `--kind progress` drill-down, `Dead ends:`); **L2** `loomr body <id>` (from `blobs`) and `loomr search <q>` (SQLite FTS5 native C-level `bm25()` + CJK 2-gram + `snippet()` across events & blobs, zero JS full-scan). |
| **3. Lock-free `E4 → E0` reconciler & merge** | Stateless 10 s WAL fold with `launchFn` running outside the lock + `abandon()` cleanup on race/failure; `L0` sprints elevate to `L1` cross-engine races (Cancel-on-Win); `L2` parks in Inbox; memoized branch-and-bound `orthogonalBatch` commutes disjoint branches (`loomr apply` atomic DAGs); behind-`main` branches re-judge via `git merge-tree` (0 LLM, zero blind flaky retries). |
| **4. OS sandbox & 202-LOC TCB kernel** | Private `--no-hardlinks` clones run write-denied under macOS `sandbox-exec` / Linux `bwrap` with read-only `.state` access (works without `-shm`) and a host-drained single-writer outbox. [`cli/kernel.js`](cli/kernel.js) enforces 5 gates: 3-tier policy (29 critical paths), fail-closed `OWNS`, Goodhart V2 + `main`'s own tests, 45-LOC 5D manifold, and optional one-way semantic brake. |
| **5. Selective live `OBSERVING` & Auto-Ratchet** | [`.loomr/contract.json`](.loomr/contract.json) (`observe`, `observe_fanin`, `observe_paths`, [`scripts/observe.sh`](scripts/observe.sh)) holds verified threads in `OBSERVING`, re-checks `observe_paths` against the real git diff on `verify`, and runs live setpoint probes until `loomr observe ok\|drift` rules on that `head` (timeout escalates to Inbox); 2-strike Auto-Ratchet compiles repeat pitfalls into red-before-green regression tests. |
| **6. Quiet cockpit & `/v1` bots** | Shared pure [`core/`](core) (2,292 LOC, zero I/O) powers CLI, Herdr desktop mod, Tailscale web/mobile (foreign-`Origin` 403, `Edit with Lead` config, 80-line Lead read slice), and frozen `/v1` HTTP/SSE/MCP bots (5 verbs, 11 error codes, HMAC webhooks; bots never approve). |

<details>
<summary><b>Repo contract (<code>.loomr/contract.json</code> — 9 slots, 29 critical paths, 6 observe paths)</b></summary>

Read strictly from `main` by [`cli/contract.js`](cli/contract.js) (`.loomr/contract.json` is unconditionally `critical`). `"require_setpoint": true` requires a setpoint on every thread; `"observe_fanin": true` narrows that to threads with 2+ `needs`, and `"observe_paths": [...]` to threads owning a listed path — which `loomr verify` checks again against the real git diff (`--setpoint` puts the thread under observation). `"observe": "./scripts/observe.sh"` is launched by `loomr serve` once per verified head entering `OBSERVING`. **Golden Path** discipline: **Drift & Stop-the-line** fixes contract + test together, **Contract Ratcheting** only tightens, **Contract Pruning** drops rule + test in one commit.

```json
{ "version": 1, "check": "./scripts/harness.sh check", "deliver": "./scripts/harness.sh ship --merge \"$LOOMR_BRANCH\" --retire", "probe": null,
  "observe": "./scripts/observe.sh", "require_setpoint": false, "observe_fanin": true,
  "observe_paths": ["cli/serve.js", "cli/orch-bridge.js", "cli/db.js", "cli/migrate.js", "web/src/chat.jsx", "web/src/data.js"],
  "critical": ["cli/guard.js", "cli/registry.js", "cli/policy.js", "core/policy.js", "cli/kernel.js", "cli/contract.js", "core/contract.js", "core/manifold.js", "cli/cache.js", "cli/confine.js", "scripts/harness.sh", "install.sh", "tests/acyclic.test.js", "tests/purity.test.js", "tests/layers.test.js", "tests/cache.test.js", "tests/dst.test.js", "tests/comments.test.js", "core/bot-contract.js", "core/bot-contract.lock.json", "tests/bot-contract.test.js", "tests/bot-redteam.test.js", "core/workspace.js", "tests/workspace-phase.test.js", "core/bot-spike.js", "tests/bot-webhook.test.js", "core/ledger.js", "core/reconciler.js", ".loomr/contract.json"] }
```

</details>

## By the numbers

| Number | What it holds | Enforced by |
| --- | --- | --- |
| **~10.9K LOC pure JS** | `core/` (2,292 LOC, 17 files, zero I/O/clock/random) + `cli/` (8,565 LOC, 39 files); all state in one embedded SQLite WAL file (`loomr.db`) — zero JSONL, zero `flock`, zero server/Docker/Redis | [`tests/purity.test.js`](tests/purity.test.js), [`cli/db.js`](cli/db.js) |
| **4 engines, 1 pipeline** | Claude Code, Codex, AGY, and Pi share `L0`/`L1` execution, Lead edit guards, and 80-line source read slices | [`cli/reconciler.js`](cli/reconciler.js), [`cli/guard.js`](cli/guard.js) |
| **1,845 pass · 183/183 smoke** | Full test suite (1,834 core/CLI/web + 11 live `sandbox-exec` confinement tests), deterministic web build, and 183/183 browser smoke checks via `./scripts/harness.sh check` | [`scripts/harness.sh`](scripts/harness.sh) |
| **3 × 2,000 seeded DST rounds** | Autonomous loop (`122,535` steps, 0 invariant violations), flaky bot webhooks, and crashing workspace ticks | [`tests/dst.test.js`](tests/dst.test.js), [`tests/bot-webhook.test.js`](tests/bot-webhook.test.js), [`tests/workspace-phase.test.js`](tests/workspace-phase.test.js) |
| **SQLite FTS5 + CJK 2-gram** | Native C-level `bm25()` + `snippet()` across `events` and `blobs`, SQL-pushdown `ls` (30-row cap), and stateless `brief --after <seq>` delta cursor — zero JS full-scan | [`cli/db.js`](cli/db.js), [`tests/search.test.js`](tests/search.test.js) |
| **~210 ms Biome lint** | Correctness, suspicious, and security rules across 247 files before build | [`biome.json`](biome.json) |
| **0 · 0 · 0** | Import cycles, duplicate helpers, and non-URL prose comments | [`tests/acyclic.test.js`](tests/acyclic.test.js), [`tests/layers.test.js`](tests/layers.test.js), [`tests/comments.test.js`](tests/comments.test.js) |
| **202 + 45 LOC** | 5-gate merge kernel (`cli/kernel.js`) + zero-import 5D health manifold (`core/manifold.js`) | [`cli/kernel.js`](cli/kernel.js), [`core/manifold.js`](core/manifold.js) |
| **29 critical · 6 observe paths** | Critical paths hard-refused for autonomous merge (`--ack-critical` required); `observe_paths` + `observe_fanin` auto-enforce live setpoints on real git diffs | [`.loomr/contract.json`](.loomr/contract.json) |
| **0 LLM calls / merge** | Behind-`main` branches re-judge via `git merge-tree` with zero blind flaky retries and memoized branch-and-bound `orthogonalBatch`; only real text conflicts bounce | [`tests/reconciler.test.js`](tests/reconciler.test.js), [`core/reconciler.js`](core/reconciler.js) |
| **5 verbs · 11 error codes** | Frozen `/v1` HTTP, SSE & stateless MCP `2026-07-28` bot contract with signed webhooks | [`tests/bot-redteam.test.js`](tests/bot-redteam.test.js) |
| **1 kernel · 2 cockpits** | Same `core/` powers CLI, native Herdr desktop mod, and Tailscale mobile/web workbench | [`core/`](core) |

## Commands

| Command | Action |
| --- | --- |
| `loomr init` · `loomr lead [--agent <cli>] [--resume [<id>]]` | Generate `.loomr/contract.json`; start or resume the repo's guarded Lead |
| `loomr brief [--repo <r>] [--after <seq>]` | L0 SQL-indexed brief with stateless delta cursor (`seq <N>` footer) |
| `loomr ls [--filter blocked\|live\|all] [--limit N]` | L0 SQL-pushdown thread list (blocked first, default 30-row cap; `--limit 0` / `--json` for all) |
| `loomr show <T> [--since <id>] [--kind <k>] [--full]` | L1 view: explicit `OWNS:`, `Dead ends:`, and signal folding (`--kind progress` drill-down) |
| `loomr body <id>` · `loomr search <q> [--repo <r>] [--all]` | L2 full blob read & SQLite FTS5 `bm25()` + CJK 2-gram `snippet()` search |
| `loomr post --repo <r> --title "..." --launch [--worker <p>\|--model <m>]` | Open thread and launch an OS-confined worker |
| `loomr post --repo <r> --title "..." --auto --tier L0\|L1\|L2 --owns <p> [--setpoint "..."]` | Enqueue an autonomous goal (optional live setpoint & `--observe-window`) |
| `loomr apply [<file>\|-] [--dry-run]` | Atomically post an approved multi-step JSON DAG |
| `loomr reply <T> --kind evidence\|blocked\|decision\|progress\|reply` | File proof, raise an Inbox card, or pin `--dead-end` (via outbox when confined) |
| `loomr submit [<T>] -m "<msg>" --summary "<outcome>"` | Worker one-step close-out: commit, check, and file `HEAD` evidence |
| `loomr verify --thread <T> [--setpoint "..."] [--retire] -- <command>` | Run the acceptance command in a clean checkout that holds the evidence `head` and record the exit it saw (checking `observe_paths` on real diff), run Auto-Ratchet, and reclaim |
| `loomr observe ok\|drift <T> --head <sha>` | Rule on an `OBSERVING` setpoint (`ok` verifies with `--summary` + `--witness` or `--url`; `drift` triggers rework) |
| `loomr auto status\|tick` · `auto hold\|resume <T>` · `auto pause\|unpause` | Inspect/advance lock-free reconciler, hold a goal, or pause a repo |
| `loomr outline [read]` · `outline add <text> [--queue]` | Read or queue items in `outlines/<repo>.md` |
| `loomr config [--schema]` · `config set <k> <v>` · `config apply` | Inspect or atomically update agent/model/profile config |
| `loomr bot add\|ls\|revoke` · `bot webhook set\|clear\|test <id>` | Manage external bot tokens and signed outbound webhooks |
| `loomr serve [--host 127.0.0.1] [--port 4200]` | Run web/mobile cockpit, live `OBSERVING` auto-probe, outline idle pull, and 10 s reconciler loop |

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

- **Lauren Tan (`@poteto`) — `pstack`** — foundational programming methodology that inspired Loomr's design as an executable, pure-code agent orchestration harness.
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
