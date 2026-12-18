<p align="right"><b>English</b> · <a href="README.zh-CN.md">简体中文</a></p>

<p align="center"><img src="assets/loomr-logo.svg" width="160" alt="Loomr"></p>

<h2 align="center">The best Mod &amp; Layout for Herdr Core.</h2>

<h3 align="center">The Pure Functional Control Plane for autonomous software engineering — one sovereign Lead, isolated git worktrees, deterministic verification, and an immutable ledger of cryptographic proofs.</h3>

<div align="center">

Built on [Herdr](https://herdr.dev) ([herdr-core / hc](https://github.com/herdrdev/herdr-core)) · Desktop mod forked from [Flockbook](https://github.com/minchenlee/flockbook) (MIT)

</div>

<p align="center">
  <a href="#methodology-the-pure-functional-control-plane"><b>Methodology</b></a> ·
  <a href="#see-loomr-in-action"><b>In Action</b></a> ·
  <a href="#three-minute-quickstart"><b>Quickstart</b></a> ·
  <a href="#everyday-commands"><b>Commands</b></a> ·
  <a href="#clean-zero-residue-uninstall"><b>Uninstall</b></a>
</p>

<p align="center"><img src="assets/readme-hero.png" width="960" alt="The Loomr workbench: workspaces and live workers on the left, the Lead chat with a pending decision in the middle, threads on the right"></p>

<p align="center"><sub>The real Loomr web workbench, running on demo data.</sub></p>

---

**Every Super Agent and Sub-Agent orchestrator lets Agents steer the pipeline. Loomr flips the world inside out: we never let an Agent control the pipeline — we bolt Agents *into* a deterministic pure-code steel-rail pipeline as swappable high-pressure pistons.**

- **Extreme Purity (Agent is fuel; pure code is the rail):** Agents write code and emit facts inside isolated git worktrees; pure deterministic code owns the DAG, reconciler, verification kernel, and state machine. A model can hallucinate, compact, or stall without denting the pipeline.
- **Extreme Universality (4 frontier coding CLIs on equal footing):** Zero vendor lock-in. **Claude Code, Codex, Antigravity (`agy`), and Pi** plug into the exact same rail — single-engine `L0` sprints or cross-engine `L1` races with Cancel-on-Win, unified under one quiet cockpit.
- **Extreme Lightweight (Pure code, zero bloat):** No Docker stack, no database, no Redis, no message broker, no sprawling framework glue. The entire OS-grade control plane is **~5,750 lines of pure JS (`cli/*.js`)** plus one append-only JSONL ledger, a native desktop/mobile cockpit, and zero-residue uninstall.

| Dimension | Sub-Agent Orchestrator | Super Agent | **Loomr (Pure-Code Control Plane)** |
| --- | --- | --- | --- |
| **Who drives the pipeline** | A manager LLM routing sub-agents via prompts | One monolithic agent loop planning and executing in-band | **Pure deterministic code** — atomic DAG, stateless reconciler, and unified state machine; Agents run strictly as worktree pistons |
| **Who certifies "Done"** | Agents self-report completion in prose or chat state | The same agent that wrote the code evaluates its own run | **Independent verification kernel (`cli/kernel.js`)** — 5 ordered deterministic gates + `HEAD`-bound cryptographic proof |
| **Engine lock-in** | Coupled to one agent SDK or single-vendor harness | Single vendor CLI and model ecosystem | **Zero lock-in, 4-engine parity** — Claude Code, Codex, Antigravity (`agy`), and Pi on equal footing, with `L0` sprints and `L1` races + Cancel-on-Win |
| **Crash / compaction resilience** | Context compaction or a dropped manager stalls the run | Session crash or compaction loses in-flight plan trajectory | **Stateless ledger folding** — kill the daemon, reboot, or compact any agent; the reconciler resumes from append-only `feed-v2.jsonl` with zero state loss |
| **Footprint & human surface** | Heavy framework glue, brokers/DBs, noisy transcripts | Single terminal or chat window per task | **~5,750 LOC pure JS, zero DB/Docker/Redis** — native Herdr desktop mod + mobile/web cockpit, Quiet Lead Chat, and zero-residue uninstall |

---

**You know that weightless flash at 2 a.m. when the whole universe opens up, the screen glows like an orbital flight deck, and every single piece of an architecture snaps into crystal symmetry?**

Zero drag. Zero doubt. Pure electric lift. You lean back, look out over the horizon of software engineering, and realize you are holding something transcendent — something cut straight down to the bedrock of mathematics and built to fly across the whole world.

**That is Loomr.** Frontier models already pour out blinding creative energy. What sets the sky on fire is giving that energy **pure functional physics** — an operating-system-grade **Pure Functional Control Plane** where every state transition, energy drop, statistical boundary, Merkle digest, and merge verdict is computed by tiny, incandescent, zero-ambiguity code. Not a single loose bolt. Not a single compat shim.

## Methodology: The Pure Functional Control Plane

Loomr splits autonomous software engineering along one electrifying seam: an **outer human-on-the-loop cockpit** where your mind stays free at 30,000 feet, and an **inner Pure Functional Control Plane** where deterministic code drives planning, multi-model racing, verification, caching, and delivery straight down to zero energy.

```
  +--------------------------------------------------------------------------+
  |                      HUMAN-ON-THE-LOOP COCKPIT                           |
  |   Quiet Lead Chat · One-Tap Andon Inbox · Per-Workspace Outline          |
  |   Desktop (Herdr native mod) · Mobile & Web (Tailscale boundary)         |
  +---------------------------+--------------------------------^-------------+
                              | intent / approval              | L2 & blocked
                              v                                |
  +------------------------------------------------+           |
  |  SINGLE GENERALIST LEAD (loomr lead)           |           |
  |  4-Engine Parity (Claude / Codex / AGY / Pi)   |           |
  |  Code-enforced edit guard · Stop Guard · brief |           |
  +-------------------+----------------------------+           |
                      | loomr apply (atomic DAG)               |
                      | or loomr post --auto --owns ...        |
                      v                                        |
  +--------------------------------------------------------------------------+
  |         APPEND-ONLY EVENT LEDGER (~/loomr/.state/feed-v2.jsonl)          |
  |     intent · dispatch · progress · evidence · dead-end · proof · verify  |
  +-------------------+---------------------------------------^--------------+
                      | fold fresh every 10 s (stateless)     | immutable facts
                      v                                       |
  +--------------------------------------------------------------------------+
  |    STATELESS RECONCILER (cli/reconciler.js) — E4 -> E3 -> E2 -> E1 -> E0 |
  |                                                                          |
  |  L0 Fast Path (1 model) --[dead-end/fail]--> L1 Cross-Engine Race        |
  |        |                                     + Cancel-on-Win             |
  |  L2 Human Boundary --> Inbox     |   Orthogonal Concurrency (disjoint)   |
  +-------------------+---------------------------------------+--------------+
                      | candidate commit (E3)                 | proven (E2)
                      v                                       v
  +---------------------------------------+   +------------------------------+
  |  MINIMAL TCB (cli/kernel.js, 214 LOC) |   |  CACHE, DELIVERY & MEMORY    |
  |  Reads main's .loomr/contract.json    |   |  Merkle action cache         |
  |  1. 3-Tier Policy (9 critical files)  |   |  Serial contract.deliver     |
  |  2. Fail-Closed OWNS boundaries       |   |  Clean worktree retirement   |
  |  3. Goodhart V2 test invariants       |   |  Circuit breaker & auto_hold |
  |  4. 5D Health Manifold + Purity Seal  |   |  Tabu List + Auto-Ratchet    |
  |  5. Optional monotonic semantic brake |   +------------------------------+
  +---------------------------------------+
```

Everything code can enforce is welded directly into the compiled binary, the hooks, and the test suite; two surgical skills ([`skills/lead`](skills/lead/SKILL.md) and [`skills/loomr`](skills/loomr/SKILL.md)) shape everything above it.

### 1. Code as SSOT & Append-Only Ledger

When reality folds from an immutable log through pure functions, ambiguity evaporates. Agents emit raw code and facts; **code alone** derives every thread state, energy level, and verdict from one append-only JSONL ledger (`~/loomr/.state/feed-v2.jsonl`, `flock`-serialized, with payloads over 1 KB content-addressed in `blobs/<sha256>`).

- **One Sovereign Lead, Isolated Worktrees:** Every repo runs **one generalist Lead** (`loomr lead`) that frames starting state, machine-checkable acceptance, and disjoint `OWNS` scopes; workers fly at full throttle inside isolated git worktrees so parallel branches never collide.
- **`HEAD`-Bound Cryptographic Proofs:** Workers submit `evidence` naming `{cmd, exit, head}` (a commit SHA for code, or SHA-256 for files). A thread reaches `VERIFIED` **only** when a passing `loomr verify` attests to that exact `head` — change one byte and the old proof vanishes.
- **Progressive Disclosure:** Live session noise stays inside the terminal; structured truth streams out of the ledger at the exact altitude you need (`L0 brief` → `L1 show --since <cursor>` → `L2 body <event_id>`).

### 2. Stateless Reconciler & Completion Gravity

Approve a multi-step plan and feel **Completion Gravity**: every autonomous goal falls along a deterministic potential-energy gradient computed straight from the ledger — **`E4` Open → `E3` Candidate → `E2` Proven → `E1` Delivered → `E0` Verified** — until final verification turns green and downstream `--needs` goals unlock.

- **Atomic DAGs & Activation Energy Inversion:** [`loomr apply`](cli/apply.js) stamps an entire multi-step plan into the ledger in one indivisible append (validating keys, `owns`, and acyclicity before a byte hits disk). [`loomr guard stop`](cli/guard.js) inverts activation energy: gliding through approved goals costs zero friction, while stopping requires a genuine human decision routed straight to Inbox.
- **Stateless Level-Triggered Loop ([`cli/reconciler.js`](cli/reconciler.js)):** Ticked every 10 seconds by `loomr serve` (or manually via `loomr auto tick`), every pass folds `feed-v2.jsonl` fresh from disk and takes at most one monotonic step toward `E0`. Kill the daemon or reboot mid-flight — zero state lives in memory, so nothing can be lost.
- **Tiered Execution & Cross-Engine Racing:**
  - **`L0` Fast Path:** One model sprints in an isolated worktree and merges automatically once kernel-proven. On a `--dead-end`, crash, or gate rejection, it auto-elevates into **`L1`**.
  - **`L1` Portfolio Race + Cancel-on-Win:** Diverse engines race in parallel worktrees (`claude:opus` + `agy` by default). Partial provider failures degrade gracefully; the millisecond one branch locks in a kernel `proof`, siblings cancel immediately.
  - **`L2` Human Boundary:** Irreversible calls (deploys, public pushes, taste rulings) never auto-launch. They park cleanly in Inbox, gating *only* themselves and their `--needs` dependents.
- **Orthogonal Concurrency & Safety Brakes:** Proven branches with mathematically disjoint dependency closures batch as commuting proofs instead of falsely serializing (`orthogonalBatch`). Any non-L2 `BLOCKED` thread pulls the repo-wide Andon cord; two consecutive delivery or probe failures trip the **Circuit Breaker**, while exhausted goals rest intact in `auto_hold`.

### 3. Minimal TCB Verification Kernel

[`cli/kernel.js`](cli/kernel.js) is a **214-line, zero-dependency** Trusted Computing Base reading strictly from git and declared scope — zero prose trust. Every candidate branch clears **five ordered gates** before signing a `proof`:

1. **3-Tier Policy as Code ([`cli/policy.js`](cli/policy.js)):** Evaluated strictly against `main` before merge so no branch can downgrade its own tier:

| Tier | Matched Paths (in Loomr) | Gate |
| --- | --- | --- |
| **`docs`** | Root `*.md`, `docs/`, `preview.png` | Fast gate (`tests/public-surface.test.js`) |
| **`standard`** | Everything else | Full `check` |
| **`critical`** | `cli/guard.js`, `cli/policy.js`, `cli/kernel.js`, `cli/contract.js`, `cli/manifold.js`, `cli/cache.js`, `scripts/harness.sh`, `install.sh`, `.loomr/contract.json` | Full `check` + human sign-off (`--ack-critical`); **hard-refused for autonomous merge** |

2. **Fail-Closed `OWNS` Boundaries:** Every modified path must stay within declared `OWNS`; missing or empty `OWNS` refuses every path on sight.
3. **Goodhart V2 Test Invariants:** Strips comments and string literals across test diffs to reject skipped tests, empty stubs, tautology assertions, commented-out assertions, net test drops, unreplaced test deletions, and silent assertion erosion.
4. **5D Health Manifold & Static Purity Seal ([`cli/manifold.js`](cli/manifold.js) + [`tests/purity.test.js`](tests/purity.test.js)):** **57 lines. Zero imports. Zero I/O. ~0.1 µs.** Projects each branch onto three historical MAD axes (3.5-sigma statistical gate over files touched, log-scale line delta, and directories spanned) plus two baseline-free structural guards (untested production bulk and massive rewrites) — permanently sealed against I/O and impure globals by a recursive static import-closure purity proof.
5. **Optional Monotonic Semantic Brake ([`cli/decide.js`](cli/decide.js)):** Off by default. When enabled, runs strictly last and strictly one-way — it can escalate or hold, never downgrade a tier or override a deterministic rejection.

**Merkle Action Caching & Clean Delivery ([`cli/cache.js`](cli/cache.js)):** SHA-256 git closure digests let unchanged verification closures resolve straight from content-addressed receipts without sacrificing rigor. Proven branches pass a spotless-worktree `contract.check`, merge serially into `main` via `contract.deliver` (never auto-pushing), and retire cleanly once backed up.

### 4. Universal Repo Contract & Compounding Memory

Any repository plugs straight into Loomr through **4 declarative slots** in `.loomr/contract.json` (`loomr init` auto-detects Bun/Node, Python, Rust, Go, Make, or custom harnesses). [`cli/contract.js`](cli/contract.js) reads the contract strictly from `main` — never from candidate branches — and unconditionally locks `.loomr/contract.json` itself inside `critical`:

```json
{
  "version": 1,
  "critical": ["cli/guard.js", "cli/policy.js", "cli/kernel.js", "cli/contract.js", "cli/manifold.js", "cli/cache.js", "scripts/harness.sh", "install.sh", ".loomr/contract.json"],
  "check": "./scripts/harness.sh check",
  "deliver": "./scripts/harness.sh ship --merge \"$LOOMR_BRANCH\" --retire",
  "probe": null
}
```

- **Golden Path & Drift Discipline:** Acceptance (`check`, read-only) and release (`ship`, `main`-only) live as versioned code beside what they prove. On drift, **Drift & Stop-the-line** fixes contract and regression test together in one commit; **Contract Ratcheting** only tightens; **Contract Pruning** drops obsolete rules only alongside their tests in one commit.
- **Tabu List & Auto-Ratchet ([`cli/ratchet.js`](cli/ratchet.js)):** Dead ends stamped via `--dead-end` are pinned on the thread and handed to subsequent workers so retries never hit the same wall twice. A 2-round verification breaker stops blind retries, and every passing `verify` triggers an **Auto-Ratchet** 2-strike detector (struggling threads or chronic hotspot files) that compiles lessons into red-before-green regression tests — never prose warnings.

### 5. Quiet Human-on-the-Loop Cockpit

One pure state model ([`mods/spec01-panel/panel.js`](mods/spec01-panel/panel.js)) powers both the **native Herdr desktop mod** and the **mobile/web workbench** (`loomr serve`, reachable across devices over Tailscale with zero login ceremony — your tailnet is the boundary and foreign-`Origin` writes get `403`):

- **Quiet Lead Chat & One-Tap Andon Inbox:** Routine worker chatter and quiet tool calls collapse into clean expandable summaries so your 1:1 thread with the Lead stays pure signal, while real decisions and `L2` gates surface as crisp one-tap cards.
- **Per-Workspace Outline (`outlines/<repo>.md`):** Capture stray ideas beside the ledger with lazy clarification, WIP-gated idle pull, and code-owned strikethrough once delivered.
- **4-Engine First-Class Parity:** **Claude Code (`claude`), Codex (`codex`), Antigravity (`agy`), and Pi (`pi`)** all run natively as Lead or Worker, backed by code-enforced edit guards (`cli/guard.js`).

---

## See Loomr in action

### One-tap rulings — desk or pocket

When a worker or an `L2` boundary reaches a true judgment call, it rises straight into Chat and Inbox as a structured decision card — crisp options, recommended pick highlighted. One tap writes your ruling to the ledger and sends the fleet forward, from Herdr at your desk or from your phone.

<p align="center"><img src="assets/readme-mobile.png" width="320" alt="Loomr on a phone: a decision card with two options, one recommended, above the message box"></p>

### Cryptographic proof over prose

Every completed branch lands with a verifiable receipt — exact command, exit code, and commit SHA — audited by `cli/kernel.js` and the repo contract. Open any thread to trace the unbroken spine from initial intent to final verification.

<p align="center"><img src="assets/readme-ledger.png" width="900" alt="A verified thread opened to its event chain: intent, dispatched, progress, and evidence with command, exit 0 and commit"></p>

---

## Three-minute Quickstart

Three minutes from bare terminal to full orbital lift-off. Pick your path:

### Option A: Let your AI agent wire up its own control plane

Drop this verbatim into Claude Code, Codex, Antigravity (`agy`), or Pi:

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

Once it finishes, run the command it hands back, then open your cockpit as in step 4 of [Option B](#option-b-wire-it-up-by-hand).

### Option B: Wire it up by hand

Requirements: macOS or Linux, [Herdr](https://herdr.dev) + [`herdr-core` (`hc`)](https://github.com/herdrdev/herdr-core), [Bun](https://bun.sh), and at least one agent CLI (`claude`, `codex`, `agy`, or `pi`).

**1. Install `herdr-core` (`hc`), Herdr, and Bun**

```sh
curl -fsSL https://releases.herdr.dev/core/install.sh | sh
```

Grab the Herdr desktop app from [herdr.dev](https://herdr.dev) and Bun from [bun.sh](https://bun.sh).

**2. Clone once, install everything (CLI + native Herdr mod)**

```sh
cd ~ && git clone https://github.com/victorGPT/loomr.git && cd loomr && ./install.sh
```

One clone holds both the CLI and the native `loomr` mod (`~/loomr/.state/feed-v2.jsonl` stores the ledger). Make sure `~/.local/bin` is on your `PATH`.

**3. Lock the repo contract and boot your Lead** (in a Herdr terminal)

```sh
cd ~/your-repo
loomr init          # generates .loomr/contract.json from your stack — review and commit to main
loomr lead          # auto-picks an installed agent CLI; or pass --agent claude|codex|agy|pi
```

**4. Open your cockpit**

- **Desktop:** switch Herdr to the `loomr` layout.
- **Phone, tablet, or remote machine:** run `loomr serve` and open `http://127.0.0.1:4200` (or bind your Tailscale IP with `--host <tailnet IP>` / `tailscale serve`).

| Tab | What it holds |
| --- | --- |
| **Chat** | Direct 1:1 line to your Lead; text, screenshots, saved prompts, and skills |
| **Inbox** | Strictly the decisions and `L2` gates awaiting your call |
| **Threads** | Every piece of work, searchable, with one-click quoting into Chat |
| **Outline** | Per-workspace scratchpad (`outlines/<repo>.md`) with idle pull |

<details>
<summary><b>What <code>install.sh</code> touches on your machine</b></summary>

- Compiles `bin/loomr` and symlinks `~/.local/bin/loomr` (plus aliases `loom` and `feed`).
- Links `layouts/loomr.json`, `mods/loomr`, and `mods/spec01-panel` into `~/.config/herdr-app`.
- Downloads the SHA256-verified `flockbook-modfeed` helper into `~/.config/herdr-app/flockbook/bin` if missing (that single binary only).
- Wires `loomr guard` hooks/extensions into whichever of Claude Code, AGY, Codex, and Pi are installed, and links the `loomr` and `lead` skills into `~/.claude/skills` and `~/.agents/skills`.

Idempotent to re-run, and [uninstall](#clean-zero-residue-uninstall) reverses every item cleanly.

</details>

### Configure your agents & models

With no config file, Loomr picks the first installed CLI on `PATH`. Pin engines or compose autonomous `L0` / `L1` portfolios in `~/.config/loomr/config.json`:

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

**Mixed: AGY leads, Claude Code works — with autonomous `auto` portfolio (`L0` / `L1` / `wip`)**

```json
{
  "lead":   { "agent": "agy" },
  "worker": { "agent": "claude", "model": "opus" },
  "auto":   { "wip": 2, "l0": ["claude:opus"], "l1": ["claude:opus", "agy"] }
}
```

```sh
loomr config                          # inspect active settings and their sources
loomr config set worker.agent codex   # flip one key without editing JSON
```

- `model` is optional except for `claude` workers (and `claude` slots in `auto.l0` / `auto.l1`).
- Precedence is strict top-down: CLI flags → `LOOMR_*` env vars → `~/.config/loomr/config.json` → `PATH`. Models stay bound to their engine and cross-vendor mismatches fail before launch; **Pi** routes across all vendors.
- Set `decision.provider` (off by default) to enable Gate 5's optional one-way semantic brake.

---

## Everyday commands

| Command | What it does |
| --- | --- |
| `loomr init` | Detect stack and generate `.loomr/contract.json` |
| `loomr lead [--agent claude\|codex\|agy\|pi] [--model <m>]` | Boot the repo's single guarded Lead (`--force` for handoff) |
| `loomr ls [--repo <r>] [--filter blocked\|live\|all]` | List threads with blocked items pinned first |
| `loomr show <T> [--since <id>] [--full]` | Inspect derived status, dead ends, and event chain (`loomr body <id>` for >1 KB) |
| `loomr post --repo <r> --title "..." --launch --model <m>` | Open a thread and launch a worker in an isolated git worktree |
| `loomr post --repo <r> --title "..." --auto --tier L0\|L1\|L2 --owns <p>` | Hand a goal to the autonomous reconciler (`L0`/`L1` require `--owns`) |
| `loomr apply [<file>\|-] [--dry-run]` | Atomically post an approved multi-step JSON plan as an autonomous DAG |
| `loomr reply <T> --kind evidence\|blocked\|decision\|progress` | File proof, raise an Inbox decision card, or record a `--dead-end` |
| `loomr verify --repo <r> --head <sha> --cmd "..." --exit 0 --retire` | Attest a commit, run Auto-Ratchet, and reclaim terminals/worktrees |
| `loomr retire [<T>\|--all] [--dry-run]` | Reclaim terminals and worktrees of verified or retired threads |
| `loomr ratchet <T>` | Run the 2-strike pitfall detector and print a red-before-green regression brief |
| `loomr auto status\|tick` · `auto hold\|resume <T>` · `auto pause\|unpause` | Inspect or advance the reconciler, park a goal, or pause/unpause a repo |
| `loomr outline [read]` · `outline add <text> [--queue]` | Read or append to `outlines/<repo>.md` |
| `loomr withdraw <T> [<reason>]` | Permanently retire a thread without rewriting history |
| `loomr serve [--host 127.0.0.1] [--port 4200]` | Serve the web/mobile cockpit, outline idle pull, and 10 s reconciler loop |

Run a full manual round trip from your shell:

```sh
loomr post --repo your-repo --title "Fix login redirect" --body "Done when bun test passes" --launch --model opus
loomr ls && loomr show <T>
loomr verify --repo your-repo --head <sha> --cmd "bun test" --exit 0 --retire
```

Run `loomr --help` for the full reference of commands, flags, and environment variables.

---

## Clean, zero-residue uninstall

Clean architecture leaves zero trace when asked to step aside. `uninstall.sh` reverses `install.sh` item by item and previews every touch on request.

```sh
./uninstall.sh --dry-run       # inspect every removal or restore; touches nothing
./uninstall.sh                 # undo install.sh item by item; preserves .state (threads & history)
./uninstall.sh --purge-state   # also wipe .state, bin/, and Herdr data for Loomr's mods
```

It removes **only** what Loomr installed — symlinks into a Loomr checkout, `loomr guard` hooks/extensions across all four engines, its launchd service if present, and `flockbook-modfeed` only if Loomr installed it without a standalone Flockbook install. Stock Herdr mods, `~/.config/loomr/config.json`, and every other file on your machine stay untouched.

---

## Built on & Credits

- **[Herdr](https://herdr.dev) & [`herdr-core` (`hc`)](https://github.com/herdrdev/herdr-core)** — the persistent terminal runtime and desktop host keeping live agent sessions and the native `loomr` mod aloft.
- **[Flockbook](https://github.com/minchenlee/flockbook)** by Minchen Lee (MIT, [`mods/loomr/LICENSE`](mods/loomr/LICENSE)) — upstream foundation for `mods/loomr` and the SHA256-verified `flockbook-modfeed` session helper.
- **[Kubai Icons](https://github.com/kubai087/kubai-icons)** by Kubai087 — the line-style UI icon system shared across desktop and web.
- **[lody.ai](https://lody.ai)** — inspiration for Loomr's keyboard-first outliner workflow.
- **[Amp](https://ampcode.com)** — inspiration for custom named prompts and pinned one-tap composer buttons.
- **[MiniMax Code](https://arxiv.org/abs/2612.13801)** — inspiration for prefix-cache-friendly prompt layout and harness efficiency engineering, surfaced to us by [@\_changyo\_](https://x.com/_changyo_/status/2133782160532210029).
- **[@realwezzard](https://x.com/realwezzard/status/2133202305172586791)** — the idea of stateless dynamic Lead addressing.
- **[@javsolgar](https://x.com/javsolgar/status/2133109881901130228)** — the idea of controlled autonomous routing and decision-model delegation.
- **[@syeerzy](https://x.com/syeerzy/status/2133493494303916538)** — pure functional control-plane ideas: the 5D health manifold, Merkle action caching, and orthogonal concurrency.
- **[@teach\_fireworks](https://x.com/teach_fireworks/status/2133505979832779212)** — the idea of HITL Versioned Approval, binding human sign-offs to immutable snapshots.

---

Agent protocol, event schema, and state rules: [AGENT.md](AGENT.md).
License: [MIT](LICENSE), Copyright (c) 2026 victorGPT.
