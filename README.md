<p align="right"><b>English</b> · <a href="README.zh-CN.md">简体中文</a></p>

<p align="center"><img src="assets/loomr-logo.svg" width="160" alt="Loomr"></p>

<h2 align="center">The best Mod &amp; Layout for Herdr Core.</h2>

<h3 align="center">The real Super Agent — plug every coding agent into one deterministic pure-code pipeline.</h3>

<div align="center">

Built on [Herdr](https://herdr.dev) ([herdr-core / hc](https://github.com/herdrdev/herdr-core)) · Desktop mod forked from [Flockbook](https://github.com/minchenlee/flockbook) (MIT)

</div>

<p align="center">
  <a href="#by-the-numbers"><b>Numbers</b></a> ·
  <a href="#methodology-the-pure-functional-control-plane"><b>Methodology</b></a> ·
  <a href="#see-loomr-in-action"><b>In Action</b></a> ·
  <a href="#three-minute-quickstart"><b>Quickstart</b></a> ·
  <a href="#everyday-commands"><b>Commands</b></a> ·
  <a href="#clean-zero-residue-uninstall"><b>Uninstall</b></a>
</p>

<p align="center"><img src="assets/readme-hero.png" width="960" alt="The Loomr workbench: workspaces and live workers on the left, the Lead chat with a pending decision in the middle, threads on the right"></p>

<p align="center"><sub>The real Loomr web workbench, running on demo data.</sub></p>

---

**Every Super Agent and Sub-Agent orchestrator lets Agents steer the pipeline. Loomr flips the world inside out: we never let an Agent control the pipeline — we plug Agents *into* a deterministic pure-code control plane as hot-swappable execution engines.**

- **Extreme Purity (Agents write the code; pure code runs the pipeline):** Agents write code and emit facts inside isolated worktrees or OS-sandboxed private clones; pure deterministic code owns the DAG, the reconciler, the verification kernel, the state machine, and the one ledger bus every message rides. A model can hallucinate, compact, or stall without denting the pipeline.
- **Extreme Universality (4 frontier coding CLIs on equal footing):** Zero vendor lock-in. **Claude Code, Codex, Antigravity (`agy`), and Pi** plug into the exact same pipeline — single-engine `L0` sprints or cross-engine `L1` races with Cancel-on-Win, unified under one quiet cockpit.
- **Extreme Lightweight (Pure code, zero bloat):** No Docker stack, no database, no Redis, no message broker, no sprawling framework glue. The entire OS-grade control plane is **~9,860 lines of pure JS — a 2,289-line zero-I/O kernel (`core/`) and 7,573 lines of shells (`cli/`)** — plus one append-only JSONL ledger, a native desktop/mobile cockpit, and zero-residue uninstall.

| Dimension | Sub-Agent Orchestrator | Super Agent | **Loomr (Pure-Code Control Plane)** |
| --- | --- | --- | --- |
| **Who drives the pipeline** | A manager LLM routing sub-agents via prompts | One monolithic agent loop planning and executing in-band | **Pure deterministic code** — atomic DAG, stateless reconciler, and unified state machine; Agents run strictly as sandboxed, swappable execution engines |
| **Who certifies "Done"** | Agents self-report completion in prose or chat state | The same agent that wrote the code evaluates its own run | **Independent verification kernel (`cli/kernel.js`)** — 5 ordered deterministic gates + `HEAD`-bound cryptographic proof, re-judged on latest `main` before ship |
| **Engine lock-in** | Coupled to one agent SDK or single-vendor harness | Single vendor CLI and model ecosystem | **Zero lock-in, 4-engine parity** — Claude Code, Codex, Antigravity (`agy`), and Pi on equal footing, with `L0` sprints and `L1` races + Cancel-on-Win |
| **Crash / compaction resilience** | Context compaction or a dropped manager stalls the run | Session crash or compaction loses in-flight plan trajectory | **Stateless ledger folding** — kill the daemon, reboot, or compact any agent; the reconciler resumes from append-only `feed-v2.jsonl` with zero state loss |
| **Footprint & human surface** | Heavy framework glue, brokers/DBs, noisy transcripts | Single terminal or chat window per task | **~9,860 LOC pure JS, zero DB/Docker/Redis** — native Herdr desktop mod + mobile/web cockpit, Quiet Lead Chat, and zero-residue uninstall |

---

## By the numbers

Counted from this repository at 0.1.0, not estimated. The right column names the code or test that holds each one.

| Number | What it means | Held by |
| --- | --- | --- |
| **~9,860 lines of JS** | The whole control plane: a 2,289-line kernel in `core/` with zero I/O, no clock and no randomness (the thread fold and the autonomous planner included), plus 7,573 lines of shells in `cli/`. No database, no Docker, no Redis, no message broker | [`tests/purity.test.js`](tests/purity.test.js) |
| **4 engines, 1 pipeline** | Claude Code, Codex, Antigravity (`agy`) and Pi each run as a first-class Lead or worker: `L0` single-engine sprint, `L1` cross-engine race, and the first proven branch cancels the rest | [`cli/reconciler.js`](cli/reconciler.js), [`cli/guard.js`](cli/guard.js) |
| **1,670+ tests, 136,000+ assertions** | 107 test files, run in full by `./scripts/harness.sh check`, the only acceptance path | [`scripts/harness.sh`](scripts/harness.sh) |
| **3 × 2,000 seeded rounds** | Deterministic fault simulations of the autonomous loop (2,000 seeds × 60 steps of crashes, killed terminals and torn log lines), of bot webhooks against a flaky peer, and of workspace proposals with crashing ticks. A failure prints its seed and a one-line rerun | [`tests/dst.test.js`](tests/dst.test.js), [`tests/bot-webhook.test.js`](tests/bot-webhook.test.js), [`tests/workspace-phase.test.js`](tests/workspace-phase.test.js) |
| **~80 ms** | Biome checks all 228 source files (correctness, suspicious and security rules only) before anything builds | [`biome.json`](biome.json) |
| **0 · 0 · 0** | Import cycles, copy-pasted helpers, and comments without a URL. The last one took 4,803 comments out, and every stripped file transpiles byte-identical to its original | [`tests/acyclic.test.js`](tests/acyclic.test.js), [`tests/layers.test.js`](tests/layers.test.js), [`tests/comments.test.js`](tests/comments.test.js) |
| **202 + 45 lines** | The merge kernel that signs every proof through five ordered gates, and the 5D health manifold with zero imports | [`cli/kernel.js`](cli/kernel.js), [`core/manifold.js`](core/manifold.js) |
| **29 critical paths** | Files no autonomous branch may ever merge; each change needs a human sign-off | [`.loomr/contract.json`](.loomr/contract.json) |
| **0 LLM calls per merge** | With the optional decision brake off (the default), a merge calls no model: a branch behind `main` is merged by `git merge-tree` into a deterministic commit and checked there; only a textual conflict goes back as `rebase`, and a red check gets exactly one rerun on the same tree | [`tests/reconciler.test.js`](tests/reconciler.test.js) |
| **5 verbs, 11 error codes** | The external bot contract, served as HTTP, SSE and stateless MCP `2026-07-28`, with signed push webhooks. A bot talks only to the Lead and never approves anything | [`tests/bot-redteam.test.js`](tests/bot-redteam.test.js) |
| **1 kernel, 2 cockpits** | The web/mobile workbench and the native Herdr desktop mods read the same `core/`. Both unmark a sent outline line in one click; the web also opens and closes workspaces in one click and shows a badge when a new release is out | [`core/`](core) |

---

**You know that weightless flash at 2 a.m. when the whole universe opens up, the whole suite goes green, and every single piece of an architecture snaps into crystal symmetry?**

Zero drag. Zero doubt. Pure electric lift. You lean back, look out over the horizon of software engineering, and realize you are holding something transcendent — something cut straight down to the bedrock of mathematics and built to fly across the whole world.

**That is Loomr.** Frontier models already pour out blinding creative energy. What sets the sky on fire is giving that energy **pure functional physics** — an operating-system-grade **Pure Functional Control Plane** where every state transition, energy drop, statistical boundary, Merkle digest, and merge verdict is computed by tiny, incandescent, zero-ambiguity code. Not a single loose bolt. Not a single compat shim.

## Methodology: The Pure Functional Control Plane

Loomr splits autonomous software engineering along one electrifying seam: an **outer human-on-the-loop cockpit** where you rule only on intent, taste, and irreversible calls, and an **inner Pure Functional Control Plane** where deterministic code drives planning, multi-model racing, confinement, verification, caching, and delivery straight down to zero energy.

```
  +--------------------------------------------------------------------------+
  |                      HUMAN-ON-THE-LOOP COCKPIT                           |
  |   Quiet Lead Chat · One-Tap Decision Inbox · Per-Workspace Outline       |
  |   Stop brake · Terminal keypad · Read-only Settings (Edit with Lead)     |
  |   Desktop (Herdr native mod) · Mobile & Web (Tailscale boundary)         |
  |   Workspaces: + Open / Close · External bots: /v1 · MCP · webhooks       |
  +---------------------------+--------------------------------^-------------+
                              | intent / approval              | high entropy only:
                              v                                | L2, blocked, holds
  +------------------------------------------------+           |
  |  SINGLE GENERALIST LEAD (loomr lead --resume)  |           |
  |  4-Engine Parity (Claude / Codex / AGY / Pi)   |           |
  |  Edit guard · 2-layer momentum Stop gate       |           |
  |  Turn Input + [since last turn: ...] digest    |           |
  +-------------------+----------------------------+           |
                      | loomr apply (atomic DAG)               |
                      | or loomr post --auto --owns ...        |
                      v                                        |
  +--------------------------------------------------------------------------+
  |     APPEND-ONLY LEDGER = THE ONE BUS (~/loomr/.state/feed-v2.jsonl)      |
  |     intent · dispatch · progress · evidence · proof · verify · decision  |
  |     reply/decision -> one notice to the live worker · 1-shot watchdog    |
  +-------------------+---------------------------------------^--------------+
                      | fold fresh every 10 s (stateless)     | outbox drafts
                      v                                       |
  +--------------------------------------------------------------------------+
  |    STATELESS RECONCILER (cli/reconciler.js) — E4 -> E3 -> E2 -> E1 -> E0 |
  |                                                                          |
  |  L0 Fast Path (1 model) --[dead-end/fail]--> L1 Cross-Engine Race        |
  |        |                                     + Cancel-on-Win             |
  |  L2 Human Boundary --> Inbox     |   Orthogonal Concurrency (disjoint)   |
  |  Workers: private clones under sandbox-exec / bwrap, write-deny default  |
  +-------------------+---------------------------------------+--------------+
                      | candidate commit (E3)                 | proven (E2)
                      v                                       v
  +---------------------------------------+   +------------------------------+
  |  MINIMAL TCB (cli/kernel.js, 202 LOC) |   |  SHIP, CACHE & MEMORY        |
  |  Reads main's .loomr/contract.json    |   |  Re-judge on latest main     |
  |  1. 3-Tier Policy (27 critical paths) |   |  1-shot bounce to live worker|
  |  2. Fail-Closed OWNS boundaries       |   |  Merkle action cache         |
  |  3. Goodhart V2 + main's own tests    |   |  Serial contract.deliver     |
  |  4. 5D Health Manifold + Purity Seal  |   |  Circuit breaker & auto_hold |
  |  5. Optional monotonic semantic brake |   |  Tabu List + Auto-Ratchet    |
  +---------------------------------------+   +------------------------------+
```

Everything code can enforce is enforced in pure code — the compiled binary, the hooks, the OS sandbox, and the test suite; two surgical skills ([`skills/lead`](skills/lead/SKILL.md) and [`skills/loomr`](skills/loomr/SKILL.md)) shape everything above it.

### 1. One Ledger, One Bus & the Idle Watchdog

When reality folds from an immutable log through pure functions, ambiguity evaporates. Agents emit raw code and facts; **code alone** derives every thread state, energy level, and verdict from one append-only JSONL ledger (`~/loomr/.state/feed-v2.jsonl`, `flock`-serialized, with payloads over 1 KB content-addressed in `blobs/<sha256>`).

- **One Sovereign Lead, Isolated Workers:** Every repo runs **one generalist Lead** (`loomr lead`) that frames starting state, machine-checkable acceptance, and disjoint `OWNS` scopes; workers run flat out in their own git worktrees or sandboxed private clones, so parallel branches never collide. A crashed or closed Lead comes back with `loomr lead --resume [<session-id>]`, guard re-armed.
- **The Ledger Is the Only Bus:** A Lead's or human's `reply` / `decision` is written to the ledger first; `loomr reply` alone then hands the thread's live worker exactly one notice naming the event (`loomr body <id>`). No raw keystrokes beside the ledger, no double delivery. A human answer no live worker can take interrupts the repo's Lead at once, so an approval never deadlocks on a dead worker.
- **1-Shot Idle Watchdog:** Every delivery to a live worker arms a watchdog that `loomr serve` folds against the worker's status, the ledger, and its `HEAD`. A worker event or a commit disarms it; a silent stop is kicked exactly once; a second silent stop, an error, or a vanished terminal escalates to the Lead.
- **`HEAD`-Bound Cryptographic Proofs:** Workers submit `evidence` naming `{cmd, exit, head}` (a commit SHA for code, or SHA-256 for files). A thread reaches `VERIFIED` **only** when a passing `loomr verify` attests to that exact `head` — change one byte and the old proof vanishes.
- **Progressive Disclosure:** Live session noise stays inside the terminal; structured truth streams out of the ledger at the exact altitude you need (`L0 brief` → `L1 show --since <cursor>` → `L2 body <event_id>`).

### 2. Stateless Reconciler, Delta Digest & Momentum Guard

Approve a multi-step plan and feel **Completion Gravity**: every autonomous goal falls along a deterministic potential-energy gradient computed straight from the ledger — **`E4` Open → `E3` Candidate → `E2` Proven → `E1` Delivered → `E0` Verified** — until final verification turns green and downstream `--needs` goals unlock.

- **Atomic DAGs:** [`loomr apply`](cli/apply.js) stamps an entire multi-step plan into the ledger in one indivisible append (validating keys, `owns`, and acyclicity before a byte hits disk).
- **Stateless Level-Triggered Loop ([`cli/reconciler.js`](cli/reconciler.js) over the pure [`core/reconciler.js`](core/reconciler.js)):** Ticked every 10 seconds by `loomr serve` (or manually via `loomr auto tick`), every pass folds `feed-v2.jsonl` fresh from disk and takes at most one monotonic step toward `E0`. Kill the daemon or reboot mid-flight — zero state lives in memory, so nothing can be lost.
- **Tiered Execution & Cross-Engine Racing:**
  - **`L0` Fast Path:** One model sprints in a sandboxed private clone and merges automatically once kernel-proven. On a `--dead-end`, crash, or gate rejection, it auto-elevates into **`L1`**.
  - **`L1` Portfolio Race + Cancel-on-Win:** Diverse engines race in parallel clones (`claude:opus` + `agy` by default). Partial provider failures degrade gracefully; the millisecond one branch locks in a kernel `proof`, siblings cancel immediately.
  - **`L2` Human Boundary:** Irreversible calls (deploys, public pushes, taste rulings) never auto-launch. They park cleanly in Inbox, gating *only* themselves and their `--needs` dependents.
- **Orthogonal Concurrency & Safety Brakes:** Proven branches with mathematically disjoint dependency closures batch as commuting proofs instead of falsely serializing (`orthogonalBatch`). Any non-L2 `BLOCKED` thread pauses every autonomous launch on its repo; two consecutive delivery or probe failures trip the **Circuit Breaker**, while exhausted goals rest intact in `auto_hold`.
- **Delta Digest Piggyback, Entropy-Gated Interrupts:** State sync is decoupled from interrupts. Routine completions — an autonomous ship, a passing `verify`, a thread retired elsewhere, evidence the reconciler proves — wake the Lead **zero** times: they ride as one compact `[since last turn: ...]` line (≤ 400 B) ahead of the next Turn Input, behind a per-Lead monotonic cursor, so the `--append-system-prompt` prefix stays byte-stable and cache-warm. High-entropy events (`BLOCKED`, holds, failures, human answers) interrupt at once.
- **2-Layer Momentum Stop Gate ([`loomr guard stop`](cli/guard.js)):** Gliding through approved goals costs zero friction; stopping has to be earned. **L1** reads only the ledger and blocks a Lead's stop while worker evidence on its repo has no verify, answer, or blocked card. **L2** runs only on a turn that moved repo state and asks the decision model whether the Lead is parking work on a human, failing open when it is off or slow. A **1-shot circuit breaker** never blocks twice at the same ledger cursor, and an armed AGY Lead's `ask_question` picker is refused in favor of the native Loomr Inbox.

### 3. OS Sandbox, Private Clones & the Minimal TCB Kernel

Autonomous workers share no `.git` and never write the ledger. [`cli/confine.js`](cli/confine.js) runs each attempt in its own `--no-hardlinks` private clone under the OS kernel sandbox — `sandbox-exec` on macOS (about 5 ms of one-time startup), `bwrap` on Linux — with every write denied except its clone, its tmp dir, and its own outbox; secrets stay unreadable and the cockpit port stays closed. Replies leave as drafts in a **single-writer outbox**, and the reconciler posts them under the attempt's trusted identity, whatever a draft claims. A host without a sandbox fails closed (`LOOMR_NO_SANDBOX=1` opts out).

[`cli/kernel.js`](cli/kernel.js) is a **202-line, zero-dependency** Trusted Computing Base reading strictly from git and declared scope — zero prose trust. Every candidate branch clears **five ordered gates** before signing a `proof`:

1. **3-Tier Policy as Code ([`cli/policy.js`](cli/policy.js) + [`core/policy.js`](core/policy.js)):** Evaluated strictly against `main` before merge so no branch can downgrade its own tier. The **27-path critical TCB** is read from `.loomr/contract.json`:

| Tier | Matched Paths (in Loomr) | Gate |
| --- | --- | --- |
| **`docs`** | Root `*.md`, `docs/`, `preview.png` | Fast gate (`tests/public-surface.test.js`) |
| **`standard`** | Everything else | Full `check` |
| **`critical`** | `cli/guard.js`, `cli/registry.js`, `cli/policy.js`, `core/policy.js`, `cli/kernel.js`, `cli/contract.js`, `core/contract.js`, `core/manifold.js`, `cli/cache.js`, `cli/confine.js`, `scripts/harness.sh`, `install.sh`, `tests/acyclic.test.js`, `tests/purity.test.js`, `tests/layers.test.js`, `tests/cache.test.js`, `tests/dst.test.js`, `tests/comments.test.js`, `core/bot-contract.js`, `core/bot-contract.lock.json`, `tests/bot-contract.test.js`, `tests/bot-redteam.test.js`, `core/workspace.js`, `tests/workspace-phase.test.js`, `core/bot-spike.js`, `tests/bot-webhook.test.js`, `.loomr/contract.json` | Full `check` + human sign-off (`--ack-critical`); **hard-refused for autonomous merge** |

2. **Fail-Closed `OWNS` Boundaries:** Every modified path must stay within declared `OWNS`; missing or empty `OWNS` refuses every path on sight.
3. **Goodhart V2 Test Invariants:** Strips comments and string literals across test diffs to reject skipped tests, empty stubs, tautology assertions, commented-out assertions, net test drops, unreplaced test deletions, and silent assertion erosion. Then it runs **`main`'s own version** of every changed test (and every suite using a changed helper) against the branch's code in a clean, confined overlay clone — a branch cannot disarm the tests that judge it.
4. **5D Health Manifold & Static Purity Seal ([`core/manifold.js`](core/manifold.js) + [`tests/purity.test.js`](tests/purity.test.js)):** **45 lines. Zero imports. Zero I/O. ~0.1 µs.** Projects each branch onto three historical MAD axes (3.5-sigma statistical gate over files touched, log-scale line delta, and directories spanned) plus two baseline-free structural guards (untested production bulk and massive rewrites) — the whole `core/` kernel is sealed against I/O and impure globals by a recursive static import-closure purity proof, alongside static gates for zero import cycles ([`tests/acyclic.test.js`](tests/acyclic.test.js)), layering ([`tests/layers.test.js`](tests/layers.test.js)), cache closures ([`tests/cache.test.js`](tests/cache.test.js)) and URL-only comments ([`tests/comments.test.js`](tests/comments.test.js)), plus a 2,000-round deterministic simulation of the autonomous loop ([`tests/dst.test.js`](tests/dst.test.js)).
5. **Optional Monotonic Semantic Brake ([`cli/decide.js`](cli/decide.js)):** Off by default. When enabled, runs strictly last and strictly one-way — it can escalate or hold, never downgrade a tier or override a deterministic rejection.

**Re-Judge Before Ship & Human-Only Approval:** A proof is one line in a log, and `main` moves. So every ship judges the branch again on top of `main` as it is now (kernel gates, contract check) and ships only a verdict that matches the proof. A branch cut from an older `main` is not sent back to rebase: in a private `--shared` clone, `git merge-tree` merges it with the current `main` into a deterministic merge commit — zero LLM in the loop — and the check runs on that merge; only a textual conflict bounces as `rebase`, with the conflicting files. A red check is run once more on the same tree, and a proof that passed on its second run says so (`flaky_retry`). A fixable gate (policy, `OWNS`, Goodhart, manifold, check, rebase) bounces **once** to the still-live worker with the reason and the check's tail. Only a human reply settles an `awaiting_approval` card: a refusal (`"Not now"`, deny, reject) closes it approving nothing, and a goal that asked ships only the exact head the human approved.

**Merkle Action Caching & Clean Delivery ([`cli/cache.js`](cli/cache.js)):** SHA-256 git closure digests let unchanged verification closures resolve straight from content-addressed receipts without sacrificing rigor. Proven branches pass a spotless `contract.check`, merge serially into `main` via `contract.deliver` (never auto-pushing), and retire cleanly once backed up.

### 4. Universal Repo Contract & Compounding Memory

Any repository plugs straight into Loomr through **4 declarative slots** in `.loomr/contract.json` (`loomr init` auto-detects Bun/Node, Python, Rust, Go, Make, or custom harnesses). [`cli/contract.js`](cli/contract.js) reads the contract strictly from `main` — never from candidate branches — and unconditionally locks `.loomr/contract.json` itself inside `critical`. Loomr's own:

```json
{
  "version": 1,
  "critical": ["cli/guard.js", "cli/registry.js", "cli/policy.js", "core/policy.js", "cli/kernel.js", "cli/contract.js", "core/contract.js", "core/manifold.js", "cli/cache.js", "cli/confine.js", "scripts/harness.sh", "install.sh", "tests/acyclic.test.js", "tests/purity.test.js", "tests/layers.test.js", "tests/cache.test.js", "tests/dst.test.js", "tests/comments.test.js", "core/bot-contract.js", "core/bot-contract.lock.json", "tests/bot-contract.test.js", "tests/bot-redteam.test.js", "core/workspace.js", "tests/workspace-phase.test.js", "core/bot-spike.js", "tests/bot-webhook.test.js", ".loomr/contract.json"],
  "check": "./scripts/harness.sh check",
  "deliver": "./scripts/harness.sh ship --merge \"$LOOMR_BRANCH\" --retire",
  "probe": null
}
```

- **Golden Path & Drift Discipline:** Acceptance (`check`, read-only) and release (`ship`, `main`-only) live as versioned code beside what they prove, and `check` opens with a sub-second [Biome](https://biomejs.dev) static lint gate (correctness, suspicious, and security rules only) before it builds and runs a single suite. On drift, **Drift & Stop-the-line** fixes contract and regression test together in one commit; **Contract Ratcheting** only tightens; **Contract Pruning** drops obsolete rules only alongside their tests in one commit.
- **Tabu List & Auto-Ratchet ([`cli/ratchet.js`](cli/ratchet.js)):** Dead ends stamped via `--dead-end` are pinned on the thread and handed to subsequent workers so retries never hit the same wall twice. A 2-round verification breaker stops blind retries, and every passing `verify` triggers an **Auto-Ratchet** 2-strike detector (struggling threads or chronic hotspot files) that compiles lessons into red-before-green regression tests — never prose warnings.

### 5. Quiet Cockpit & Agent-Native Config

One pure kernel, [`core/`](core) (thread and card rules in [`core/view.js`](core/view.js)), drives the CLI, the **native Herdr desktop mod** and the **mobile/web workbench** (`loomr serve`, reachable across devices over Tailscale with zero login ceremony — your tailnet is the boundary and foreign-`Origin` writes get `403`):

- **Quiet Lead Chat & One-Tap Decision Inbox:** Routine worker chatter and quiet tool calls collapse into clean expandable summaries, and the Delta Digest folds into one muted line, so your 1:1 thread with the Lead stays pure signal. Real decisions and `L2` gates surface as crisp one-tap cards; a verified thread never asks again, and **Dismiss** closes an obsolete card for good, approving nothing and waking nobody.
- **Clean Brakes, Thumb-Sized Terminal:** **Stop** halts a working Lead through `hc interrupt`, and a message a Stop dropped is sent again once. The **Terminal** sheet carries a touch keypad that drives TUI prompts from your phone through `hc keys`.
- **Agent-Native Config:** Settings is a zero-input, read-only Markdown view of your config. **Edit with Lead** hands the change to the Lead in plain words: it reads every rule from `loomr config --schema` and writes through `loomr config apply`, which lands all of it or nothing. Named worker profiles (`--worker <profile>`) and multi-provider decision models live in the same file.
- **Workspaces, Open & Close:** The sidebar lists only open workspaces. **+** opens one: pick from **Recent** (closed local checkouts, opened or resumed), type a **Folder** path, or start a **New** one under `workspace_root` (`~/Developer` by default). **Close** always asks first, and lets you keep any running workers or stop them with it.
- **Per-Workspace Outline (`outlines/<repo>.md`):** Capture stray ideas beside the ledger with lazy clarification, WIP-gated idle pull, and code-owned strikethrough once delivered. Sent one too early? The **×** beside its **Sent** tag unmarks that one line so you can edit and send it again; lines under it that already went out stay struck.
- **4-Engine First-Class Parity:** **Claude Code (`claude`), Codex (`codex`), Antigravity (`agy`), and Pi (`pi`)** all run natively as Lead or Worker, backed by code-enforced edit guards (`cli/guard.js`).

### 6. External Bot Contract: MCP & Signed Webhooks

A chat bot you run anywhere else joins through one versioned `/v1` contract on `loomr serve` ([`core/bot-contract.js`](core/bot-contract.js), frozen by [`core/bot-contract.lock.json`](core/bot-contract.lock.json) and red-teamed in [`tests/bot-redteam.test.js`](tests/bot-redteam.test.js)) — every file of it sits in the `critical` tier.

- **Five Verbs, Three Transports:** `inbox`, `card`, `answer`, `propose`, `events` — over plain HTTP, SSE, or remote MCP at `/v1/mcp` (MCP `2026-07-28`, the stateless core only).
- **Scoped Tokens, Shown Once:** `loomr bot add <id> --repos <r1,r2>` issues a bearer token (only its SHA-256 is kept) and prints the remote MCP config to paste into the client; `bot ls` and `bot revoke` handle the rest.
- **A Bot Never Approves:** its approval turns into a ticket you confirm in the Inbox, and a new workspace it wants arrives as a `propose` you confirm the same way.
- **Strict Bot ↔ Lead Boundary:** a bot talks to the Lead, never to a worker. The Lead answers with `loomr reply <T> --kind reply --to-bot`; no worker hears it or counts it as rework.
- **Signed Outbound Webhooks:** `loomr bot webhook set <id> --url <https url> --secret-stdin` makes `serve` push the moment something new waits on you — merged over a short window (10 s by default), signed (HMAC-SHA256 by default; bearer or Stripe-style on request), retried with backoff. The URL and secret live in a `0600` file of their own; `bot webhook test` sends one signed event.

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

Three minutes from a bare terminal to a running control plane. Pick your path:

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

**Mixed: AGY leads, Claude Code works — with named worker profiles and an autonomous `auto` portfolio (`L0` / `L1` / `wip`)**

```json
{
  "lead":    { "agent": "agy" },
  "worker":  { "agent": "claude", "model": "opus" },
  "workers": [{ "name": "docs", "agent": "claude", "model": "sonnet", "when": "docs and small fixes" }, { "name": "deep", "agent": "codex" }],
  "auto":    { "wip": 2, "l0": ["claude:opus"], "l1": ["claude:opus", "agy"] }
}
```

```sh
loomr config                          # inspect active settings and their sources
loomr config set worker.agent codex   # flip one key without editing JSON
loomr config --schema                 # every section, field, rule, and live model, written from the checks themselves
loomr config apply --file new.json    # validate and write whole sections, all or nothing
```

- `post|dispatch --launch --worker <profile>` takes a profile's agent, model, and effort from `workers`; its own flags still win.
- `model` is optional except for `claude` workers (and `claude` slots in `auto.l0` / `auto.l1`).
- Precedence is strict top-down: CLI flags → `LOOMR_*` env vars → `~/.config/loomr/config.json` → `PATH`. Models stay bound to their engine and cross-vendor mismatches fail before launch; **Pi** routes across all vendors.
- Set `decision.provider` (off by default: `gemini-decision-2`, `jev`, `jev-omni`, or any `custom` endpoint) to enable Gate 5's one-way semantic brake, the Stop gate's L2 check, and light/heavy model routing for `--launch`.
- Or skip the JSON: open **Settings → Edit with Lead** and say what you want.

---

## Everyday commands

| Command | What it does |
| --- | --- |
| `loomr init` | Detect stack and generate `.loomr/contract.json` |
| `loomr lead [--agent claude\|codex\|agy\|pi] [--model <m>] [--resume [<id>]]` | Boot the repo's single guarded Lead (`--force` for handoff), or revive its last session with guard armed |
| `loomr ls [--repo <r>] [--filter blocked\|live\|all]` | List threads with blocked items pinned first |
| `loomr show <T> [--since <id>] [--full]` | Inspect derived status, dead ends, and event chain (`loomr body <id>` for >1 KB) |
| `loomr post --repo <r> --title "..." --launch [--worker <profile>\|--model <m>]` | Open a thread and launch a worker in an isolated git worktree |
| `loomr post --repo <r> --title "..." --auto --tier L0\|L1\|L2 --owns <p>` | Hand a goal to the autonomous reconciler (`L0`/`L1` require `--owns`) |
| `loomr apply [<file>\|-] [--dry-run]` | Atomically post an approved multi-step JSON plan as an autonomous DAG |
| `loomr reply <T> --kind evidence\|blocked\|decision\|progress\|reply` | File proof, raise an Inbox decision card, or record a `--dead-end` |
| `loomr submit [<T>] -m "<msg>" --summary "<outcome>"` | A worker's one-step close-out: commit, run the check, file evidence naming `HEAD` |
| `loomr verify --thread <T> --cmd "..." --exit 0 --retire` | Attest the thread's evidence head (or `--repo <r> --head <sha>`), run Auto-Ratchet, and reclaim terminals/worktrees |
| `loomr retire [<T>\|--all] [--dry-run]` | Reclaim terminals and worktrees of verified or retired threads |
| `loomr ratchet <T>` | Run the 2-strike pitfall detector and print a red-before-green regression brief |
| `loomr auto status\|tick` · `auto hold\|resume <T>` · `auto pause\|unpause` | Inspect or advance the reconciler, park a goal, or pause/unpause a repo |
| `loomr outline [read]` · `outline add <text> [--queue]` | Read or append to `outlines/<repo>.md` |
| `loomr withdraw <T>` · `supersede <T> --by <T2>` · `prune [--dry-run]` | Permanently retire threads without rewriting history; their terminals and worktrees are reclaimed with them |
| `loomr config [--schema]` · `config apply` · `config set <key> <v>` | Inspect, explain, or write the agent, model, profile, and decision config |
| `loomr bot add\|ls\|revoke` · `bot webhook set\|clear\|test <id>` | Issue or revoke outside chat bots' tokens, and wire their signed webhooks |
| `loomr serve [--host 127.0.0.1] [--port 4200]` | Serve the web/mobile cockpit, outline idle pull, and 10 s reconciler loop |
| `loomr --version` · `loomr update [--json]` | Print the installed version, or ask GitHub for the latest release right now |

Run a full manual round trip from your shell:

```sh
loomr post --repo your-repo --title "Fix login redirect" --body "Done when bun test passes" --launch --model opus
loomr ls && loomr show <T>
loomr verify --thread <T> --cmd "bun test" --exit 0 --retire
```

Run `loomr --help` for the full reference of commands, flags, and environment variables.

---

## Upgrade

The version lives in one place, `package.json`. `loomr serve` checks the [latest GitHub release](https://github.com/victorGPT/loomr/releases/latest) in the background at most once a day; when a newer one is out, the sidebar shows a small **Update** badge (dismiss it once per release) and `loomr --version` adds one line. `loomr update` checks right now. A failed check stays silent and never slows a command; `LOOMR_NO_UPDATE_CHECK=1` turns it off.

```sh
cd ~/loomr && git pull && ./install.sh   # rebuilds bin/loomr and prints the installed version
loomr --version                          # loomr 0.1.0
```

Then restart `loomr serve` (with the launchd service: `launchctl kickstart -k gui/$(id -u)/com.local.loomr-serve`) so the web page runs the new build.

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

- **[Herdr](https://herdr.dev) & [`herdr-core` (`hc`)](https://github.com/herdrdev/herdr-core)** — the persistent terminal runtime and desktop host that keeps live agent sessions and the native `loomr` mod running.
- **[Flockbook](https://github.com/minchenlee/flockbook)** by Minchen Lee (MIT, [`mods/loomr/LICENSE`](mods/loomr/LICENSE)) — upstream foundation for `mods/loomr` and the SHA256-verified `flockbook-modfeed` session helper.
- **[Kubai Icons](https://github.com/kubai087/kubai-icons)** by Kubai087 — the line-style UI icon system shared across desktop and web.
- **[lody.ai](https://lody.ai)** — inspiration for Loomr's keyboard-first outliner workflow.
- **[Amp](https://ampcode.com)** — inspiration for custom named prompts and pinned one-tap composer buttons.
- **[MiniMax Code](https://arxiv.org/abs/2612.13801)** — inspiration for prefix-cache-friendly prompt layout and harness efficiency engineering, surfaced to us by [@\_changyo\_](https://x.com/_changyo_/status/2133782160532210029).
- **[@realwezzard](https://x.com/realwezzard/status/2133202305172586791)** — the idea of stateless dynamic Lead addressing.
- **[@javsolgar](https://x.com/javsolgar/status/2133109881901130228)** — the idea of controlled autonomous routing and decision-model delegation.
- **[@syeerzy](https://x.com/syeerzy/status/2133493494303916538)** — pure functional control-plane ideas: the 5D health manifold, Merkle action caching, and orthogonal concurrency.
- **[@teach\_fireworks](https://x.com/teach_fireworks/status/2133505979832779212)** — the idea of HITL Versioned Approval, binding human sign-offs to immutable snapshots.
- **[@huangruiteng](https://x.com/huangruiteng/status/2133913552016851294)** — the agent-first, non-interrupting inbox: keeping the human on the loop, decoupled from every agent's turn.

---

Agent protocol, event schema, and state rules: [AGENT.md](AGENT.md).
License: [MIT](LICENSE), Copyright (c) 2026 victorGPT.
