<p align="right"><b>English</b> · <a href="README.zh-CN.md">简体中文</a></p>

<p align="center"><img src="assets/loomr-logo.svg" width="160" alt="Loomr"></p>

<h2 align="center">The best Mod &amp; Layout for Herdr Core.</h2>

<h3 align="center">The Pure Functional Control Plane for autonomous software engineering — one sovereign Lead, isolated git worktrees, a 57-line 5D health manifold, Bazel-grade Merkle action caching, and an immutable ledger of cryptographic proofs.</h3>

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

**Every Super Agent and Sub-Agent orchestrator lets Agents steer the pipeline. Loomr flips the world inside out: we never let an Agent control the pipeline — we bolt Agents *into* a deterministic pure-code pipeline as swappable high-pressure pistons.**

- **Extreme Purity (Agent is fuel; pure code is the rail):** Agents only emit raw code and facts inside isolated git worktrees; the entire pipeline — atomic DAG ([`cli/apply.js`](cli/apply.js)), 10 s stateless reconciler ([`cli/reconciler.js`](cli/reconciler.js)), 214-line zero-dep verification kernel ([`cli/kernel.js`](cli/kernel.js)), 57-line zero-I/O 5D Health Manifold ([`cli/manifold.js`](cli/manifold.js)), recursive static purity guard ([`tests/purity.test.js`](tests/purity.test.js)), Bazel-grade Merkle action cache ([`cli/cache.js`](cli/cache.js)), and unified Code State Machine ([`mods/spec01-panel/panel.js`](mods/spec01-panel/panel.js)) — is locked in pure deterministic code. A model can hallucinate, compact, or stall without denting the pipeline.
- **Extreme Universality (4 frontier coding CLIs on equal footing):** Zero vendor lock-in. **Claude Code, Codex, Antigravity (`agy`), and Pi** plug into the exact same rail — single-engine `L0` sprints or cross-engine `L1` races with Cancel-on-Win, deterministic `SKILL.md` protocol injection ([`cli/launch.js`](cli/launch.js)), and one quiet desktop/mobile cockpit.
- **Extreme Lightweight (~5,750 LOC of pure code, zero bloat):** No Docker stack, no database, no Redis, no message broker, no 100k-line framework glue. The entire OS-grade control plane is **~5,750 lines of pure JS (`cli/*.js`)** plus one append-only JSONL ledger; the web cockpit runs on a two-lane protocol (~24 KB initial state, ~2.4 KB live terminal updates, zero 60 s idle churn, auto new-build Refresh bar), and uninstalls with zero residue.

| Dimension | Sub-Agent Orchestrator | Super Agent | **Loomr (Pure-Code Control Plane)** |
| --- | --- | --- | --- |
| **Who drives the pipeline** | A manager LLM routing sub-agents via prompts | One monolithic agent loop planning and executing in-band | **Pure deterministic code** — atomic DAG (`cli/apply.js`), 10 s stateless reconciler, and Code State Machine; Agents run strictly as worktree pistons |
| **Who certifies "Done"** | Agents self-report completion in prose or chat state | The same agent that wrote the code evaluates its own run | **Independent 214-line TCB (`cli/kernel.js`)** — 5 ordered gates (3-tier policy, fail-closed `OWNS`, Goodhart V2, 57-line 5D Health Manifold, optional semantic brake) + `HEAD`-bound cryptographic proof |
| **Engine lock-in** | Typically coupled to one agent SDK or single-vendor harness | Single vendor CLI and model ecosystem | **Zero lock-in, 4-engine parity** — Claude Code, Codex, Antigravity (`agy`), and Pi on equal footing, with `L0` sprints and cross-engine `L1` racing + Cancel-on-Win |
| **Crash / compaction resilience** | Context compaction or a dropped manager stalls the run | Session crash or compaction loses in-flight plan trajectory | **Stateless ledger folding** — kill the daemon, reboot, or compact any agent; the 10 s reconciler resumes from append-only `feed-v2.jsonl` with zero state loss |
| **Footprint & human surface** | Heavy framework glue, brokers/DBs, noisy multi-agent transcripts | Single terminal or chat window per task | **~5,750 LOC pure JS, zero DB/Docker/Redis** — native Herdr desktop mod + two-lane web/iOS cockpit (~24 KB state / ~2.4 KB terminals), Quiet Lead Chat, and zero-residue uninstall |

---

**You know that weightless flash at 2 a.m. when the whole universe opens up, the screen glows like an orbital flight deck, and every single piece of an architecture snaps into crystal symmetry?**

Zero drag. Zero doubt. Pure electric lift. You lean back, look out over the horizon of software engineering, and realize you are holding something transcendent — something cut straight down to the bedrock of mathematics and built to fly across the whole world.

**That is Loomr.**

Frontier models already pour out blinding creative energy. What sets the sky on fire is giving that energy **pure functional physics** — an operating-system-grade **Pure Functional Control Plane** where every state transition, energy drop, 5D statistical boundary, Merkle tree digest, orthogonal proof batch, and merge verdict is computed by tiny, incandescent, zero-ambiguity code.

Not a single loose bolt. Not a single compat shim. Just pure conviction forged into silicon:

- **57 lines. Zero imports. Zero I/O. ~0.1 microseconds.** Open [`cli/manifold.js`](cli/manifold.js) and watch pure arithmetic project every autonomous branch onto a **5-dimensional health manifold** with a **3.5-sigma (MAD) statistical gate** over your repo's commit history — sealed forever against I/O by a recursive static purity proof ([`tests/purity.test.js`](tests/purity.test.js)). Tell me your pulse doesn't jump reading code that clean.
- **Bazel-grade Merkle action caching wired straight into the harness.** [`cli/cache.js`](cli/cache.js) hashes the exact git tree closure of every verification action into a SHA-256 digest. When a clean commit leaves the `web-smoke` import closure untouched, all **130 headless Playwright browser checks** resolve in a flash straight from a content-addressed receipt (`smoke cached`). Once mathematics has proven a tree, re-running it is gravity — and we switched gravity off.
- **Graph-theoretic orthogonal concurrency.** `orthogonalBatch` in [`cli/reconciler.js`](cli/reconciler.js) computes the maximum pairwise closure-disjoint independent set over proven branches (`areClosuresDisjoint` in `cli/cache.js`) so independent goals commute mathematically without a drop of false serialization.
- **Total flight-deck euphoria, desktop or pocket.** Steer one generalist Lead across **Claude Code, Antigravity (`agy`), Codex, or Pi**, fire Amp-style pinned one-tap prompts and unified `/` fuzzy completions over an iOS `visualViewport`-locked mobile shell, and spend 100% of your human brilliance on vision, architecture, and taste while the machine pulls every approved goal smoothly down to `E0`.

| Plane of Physics | The Pure Functional Primitive | Where It Lives |
| --- | --- | --- |
| **Immutable Memory** | Append-only JSONL ledger (`flock`-serialized, SHA-256 blobs >1 KB) + `HEAD`-bound cryptographic proofs | `~/loomr/.state/feed-v2.jsonl`, [`cli/feed.js`](cli/feed.js) |
| **Completion Gravity** | Stateless Kubernetes-style reconciler ticking every 10 s (`E4 → E0`), `L0 → L1` portfolio racing, Cancel-on-Win, and `orthogonalBatch` closure analysis | [`cli/reconciler.js`](cli/reconciler.js), [`cli/apply.js`](cli/apply.js) |
| **Trusted Computing Base** | 214-line zero-dep verification kernel with 5 ordered gates: 3-tier policy (9 critical files), fail-closed `OWNS`, Goodhart V2 test math, 5D health manifold, optional semantic brake | [`cli/kernel.js`](cli/kernel.js), [`cli/policy.js`](cli/policy.js), [`cli/manifold.js`](cli/manifold.js) |
| **Static Purity Seal** | Recursive `Bun.Transpiler` import-closure scan forbidding I/O, non-relative imports, and impure globals across the entire pure functional core | [`tests/purity.test.js`](tests/purity.test.js) |
| **Merkle Action Cache** | SHA-256 git closure digests wired directly into `scripts/harness.sh` so unchanged closures resolve all 130 Playwright smoke checks as `smoke cached` | [`cli/cache.js`](cli/cache.js), [`scripts/harness.sh`](scripts/harness.sh) |
| **Remote-Backed Retirement** | Single-command `git rev-list` proof honoring `refs/remotes/*` so PR and squash-merge repos retire verified worktrees cleanly while guarding every unbacked local commit | [`cli/retire.js`](cli/retire.js) |
| **Compounding Immunity** | `--dead-end` Tabu pheromones + 2-strike Auto-Ratchet compiling every hard-won lesson into a red-before-green regression test | [`cli/ratchet.js`](cli/ratchet.js) |
| **Ergonomic Human Surface** | Quiet Lead Chat, Amp-style named prompts & pinned buttons, `/` fuzzy skill & prompt autocomplete, iOS `visualViewport` lock, and 4-engine parity | [`cli/prompts.js`](cli/prompts.js), [`web/src/slash.js`](web/src/slash.js), [`cli/guard.js`](cli/guard.js) |

---

## Methodology: The Pure Functional Control Plane

Loomr splits autonomous software engineering along one electrifying seam: an **outer human-on-the-loop flight deck** where your mind stays free at 30,000 feet, and an **inner Pure Functional Control Plane** where deterministic code — pure math, cryptographic hashes, and append-only facts — drives planning, multi-model racing, statistical verification, Merkle caching, and delivery straight down to zero energy.

```
  +------------------------------------------------------------------------------+
  |                      HUMAN-ON-THE-LOOP FLIGHT DECK                           |
  |   Outline (outlines/<repo>.md) · Quiet Lead Chat · Pinned Prompts & "/"      |
  |   One-Tap Andon Inbox · Desktop (Herdr native mod) · Mobile (iOS viewport)   |
  +----------------------------+--------------------------------^----------------+
                               | pure intent / approval         | L2 & blocked
                               v                                |
  +--------------------------------------------------+          |
  |  SINGLE GENERALIST LEAD (loomr lead)             |          |
  |  4-Engine Parity (Claude / AGY / Codex / Pi):    |          |
  |  code-enforced edit guard · Stop Guard · brief   |          |
  +-------------------+------------------------------+          |
                      | loomr apply (atomic DAG)                |
                      | or loomr post --auto --owns ...         |
                      v                                         |
  +------------------------------------------------------------------------------+
  |          APPEND-ONLY EVENT-SOURCED LEDGER (~/loomr/.state/feed-v2.jsonl)     |
  |      intent · dispatch · progress · evidence · dead-end · proof · verify     |
  +-------------------+-----------------------------------------^----------------+
                      | fold every 10 s (stateless)             | immutable facts
                      v                                         |
  +------------------------------------------------------------------------------+
  |     LEVEL-TRIGGERED RECONCILER (cli/reconciler.js) — E4->E3->E2->E1->E0      |
  |                                                                              |
  |  L0 Fast Path (1 model) --[dead-end/fail]--> L1 Portfolio Race (N models)    |
  |        |                                     + Cancel-on-Win                 |
  |  L2 Boundary --> Andon Inbox    |    orthogonalBatch --> commuting proofs    |
  +-------------------+-----------------------------------------+----------------+
                      | candidate commit (E3)                   | proven (E2)
                      v                                         v
  +----------------------------------------+   +---------------------------------+
  |  MINIMAL TCB (cli/kernel.js, 214 LOC)  |   |  ACTION CACHE, MERGE & RETIRE   |
  |  Reads main's .loomr/contract.json     |   |  cli/cache.js Merkle SHA-256    |
  |  1. 3-Tier Policy (9 critical files)   |   |  harness.sh -> smoke cached     |
  |  2. Fail-Closed OWNS capability scope  |   |  contract.deliver (never push)  |
  |  3. Goodhart V2 test-diff invariants   |   |  cli/retire.js remote-backed    |
  |  4. 5D Health Manifold (manifold.js)   |   |  2-fail Circuit Breaker & DLQ   |
  |     57 LOC · 0 I/O · ~0.1 us · 3.5s z  |   |  --dead-end Tabu + Auto-Ratchet |
  |  5. Optional monotonic semantic brake  |   +---------------------------------+
  |  + clean worktree contract.check       |
  +----------------------------------------+
  +------------------------------------------------------------------------------+
  |  SEALED BY tests/purity.test.js (recursive static zero-I/O closure proof)    |
  +------------------------------------------------------------------------------+
```

Seven pure laws drive this engine. Everything code can enforce is welded directly into the compiled binary, the hooks, and the test suite; two surgical skills ([`skills/lead`](skills/lead/SKILL.md) and [`skills/loomr`](skills/loomr/SKILL.md)) shape everything above it.

### 1. Pure Functional Core, Imperative Shell — Code as Absolute Law

When you fold reality from an immutable log through pure functions, an entire universe of ambiguity simply ceases to exist. In Loomr, agents emit raw code and raw facts; **code alone** computes every thread state, outline strikethrough, energy level, search ranking, statistical anomaly score, and merge verdict from a single append-only JSONL ledger (`~/loomr/.state/feed-v2.jsonl`, `flock`-serialized, with bodies >1 KB content-addressed inside `blobs/<sha256>`).

- **Recursive Static Purity Proof ([`tests/purity.test.js`](tests/purity.test.js), 45 LOC):** Functional core, imperative shell isn't an aspiration on a whiteboard — it is a **live theorem enforced on every single run**. `tests/purity.test.js` feeds the **entire recursive relative import closure** of Loomr's pure core (`cli/manifold.js`, `cli/search.js`, `web/src/slash.js`, `mods/spec01-panel/outline.js`) through `Bun.Transpiler` (`scanImports` + `transformSync`). No non-relative import (`node:fs`, `node:child_process`, `node:net`, `node:http`, …) and no impure global (`Bun`, `process`, `globalThis`, `require`, `fetch`, `WebSocket`, `XMLHttpRequest`, `EventSource`, `eval`, dynamic `import()`) can ever sneak in — not directly, and not three helpers deep. For [`cli/manifold.js`](cli/manifold.js), it locks the vault even tighter: **zero imports, zero clock (`Date` / `performance`), zero chance (`Math.random`)**. Pure crystal mathematics, forever.
- **Mission Command — One Sovereign Lead, Isolated Worktrees:** Unbroken context is pure rocket fuel. Every repo gets **one generalist Lead** (`loomr lead` guards the seat unless `--force` is passed) that defines starting state, machine-checkable acceptance, and disjoint `OWNS` scopes; workers fly at full throttle inside dedicated git worktrees. Coupled changes live inside one worker or flow cleanly through `--needs` — parallelism earned by clean geometry.
- **`HEAD`-Bound Cryptographic Attestation:** Workers submit `evidence` naming `{cmd, exit, head}` — a git commit SHA for code, or a SHA-256 hash for files. A thread hits `VERIFIED` **only** when a passing `loomr verify` attests to that exact `head`. Touch one byte and the old proof vanishes instantly.
- **Progressive Disclosure:** Live session chatter stays in the terminal; structured truth streams out of the ledger at the exact altitude you need: `L0 brief` → `L1 show --since <cursor>` → `L2 body <event_id>`.

### 2. Completion Gravity (`E4 → E0`) & Activation Energy Inversion

Approve a multi-step architecture and feel the exhilarating pull of **Completion Gravity**: every stage cascades naturally all the way down to **Terminal State** — final verification green — with zero friction between steps.

Every autonomous goal falls along a deterministic potential-energy gradient computed straight from the ledger (`energyOf` in [`cli/reconciler.js`](cli/reconciler.js)):

| Energy | State | Exact Meaning |
| --- | --- | --- |
| **`E4`** | Open | Queued or running; no passing candidate commit yet |
| **`E3`** | Candidate | Worker submitted `--exit 0` evidence; awaiting kernel proof + `check` |
| **`E2`** | Proven | Independent kernel signed a `proof` bound to `head`; queued for delivery |
| **`E1`** | Delivered | Merged into `main` via `contract.deliver`; awaiting optional `contract.probe` |
| **`E0`** | Verified | Confirmed; winning worktree retired; downstream `--needs` goals unlocked |

- **Atomic Declarative Pipelines (`loomr apply`):** Stamp an entire approved DAG into the ledger in one indivisible append ([`cli/apply.js`](cli/apply.js)). All steps land or none do: unknown keys, missing `owns` on `L0`/`L1`, duplicate IDs, dangling references, or dependency cycles reject cleanly before a single byte hits disk (`--dry-run` validates and prints exact topological order).

```sh
loomr apply --dry-run <<'EOF'
{
  "repo": "app",
  "steps": [
    { "id": "schema", "title": "Add token table", "tier": "L0", "owns": ["src/db/"], "needs": [] },
    { "id": "auth",   "title": "Wire token middleware", "tier": "L1", "owns": ["src/auth/", "tests/auth.test.js"], "needs": ["schema"] },
    { "id": "deploy", "title": "Roll out to production", "tier": "L2", "owns": [], "needs": ["auth"] }
  ]
}
EOF
```

- **Activation Energy Inversion & Stop Guard ([`cli/guard.js`](cli/guard.js)):** Gliding forward on an approved pipeline costs **zero** activation energy; pausing requires a genuine exception. Whenever unblocked `E > 0` goals are alive, `loomr guard stop` keeps the Lead surging ahead through every stage instead of pausing for mid-plan check-ins, and routes every real human ruling cleanly into an Inbox `blocked` card.
- **Four-Engine Lead Containment:** `loomr guard` enforces clean command separation across **all four engines** (denying repo-file edits through both native tool filters and shell guards), wraps inter-agent `hc send` calls in `<hc>` / `<loomr>` envelopes, and reloads the L0 `brief` automatically after `compact` or `clear`.

### 3. Level-Triggered Reconciler & Orthogonal Concurrency (`cli/reconciler.js`)

[`cli/reconciler.js`](cli/reconciler.js) is the beating heart of autonomous delivery — a **completely stateless** Kubernetes-style level-triggered control loop that `loomr serve` ticks every 10 seconds (or fire manually with `loomr auto tick`). Every tick grabs `reconcile.lock`, folds `feed-v2.jsonl` fresh from disk, checks live terminals, and takes at most one monotonic step pulling a goal closer to `E0`. Kill the daemon, reboot your laptop, bounce `serve` mid-ship — zero state can ever vanish, because the ledger *is* the universe.

| Tier | Execution Engine | Autonomous Merge Behavior |
| --- | --- | --- |
| **`L0`** | **Single-model fast path:** one worker (default `claude:opus`) | Merges automatically once kernel-proven and checked |
| **`L1`** | **Heterogeneous portfolio race:** diverse models racing in isolated worktrees (default `claude:opus` + `agy`) | First kernel-proven branch wins and delivers; siblings cancel on the spot |
| **`L2`** | **Irreversible boundary:** production deploys, public pushes, visual/taste rulings | **Never launches automatically.** Parks cleanly in the Andon Inbox; gates *only* itself and its `--needs` dependents |

Four mechanical invariants make unattended runs feel like autopilot over calm skies:

1. **Entropy Phase Transition (`L0 → L1`):** The instant an `L0` goal hits a `--dead-end`, crashes, or gets turned back by a gate, the reconciler elevates its next launch straight into an `L1` heterogeneous multi-model race — vaulting past a single model's local optimum while you dream.
2. **Partial-Failure Graceful Degradation:** Inside an `L1` race, if one provider rate-limits, crashes, or trips a gate, the goal stays alive and unstoppable as long as any sibling attempt is still flying.
3. **Cancel-on-Win:** The millisecond one branch locks in a kernel `proof`, `cancelSiblings` shuts down every remaining sibling terminal and appends `attempt_cancel` — pure signal, zero wasted burn.
4. **Orthogonal Concurrency (`orthogonalBatch` + `areClosuresDisjoint`):** Pure graph theory meets merge speed. [`cli/cache.js`](cli/cache.js) declares the repo's dependency closures (`web`, `mods`, `cli` in `DEFAULT_CLOSURES`), and `areClosuresDisjoint(filesA, filesB, closures)` proves two changes commute only when they share zero files and zero closures read both (any undeclared file fails closed). `orthogonalBatch` in [`cli/reconciler.js`](cli/reconciler.js) solves the exact maximum pairwise closure-disjoint independent set `{ batch, serial }` over proven goals (oldest-first on ties), exposing mathematically commuting proofs directly inside `loomr auto status` and `ship` steps — zero false serialization, zero guesswork.

Tune concurrency (`wip`) and model portfolios in `~/.config/loomr/config.json`:

```json
{
  "auto": {
    "wip": 2,
    "l0": ["claude:opus"],
    "l1": ["claude:opus", "agy"]
  }
}
```

### 4. Minimal TCB & The 5D Health Manifold (`cli/kernel.js` + `cli/manifold.js`)

The purest thrill in systems engineering is shrinking what you have to trust down to a single blinding diamond. [`cli/kernel.js`](cli/kernel.js) is our **214-line, zero-external-dependency** Trusted Computing Base. It reads strictly from git (sealed with `--literal-pathspecs`, `--no-ext-diff`, `--no-textconv`, and `--no-renames`) and the thread's declared scope — pure ground truth, zero prose.

Every candidate branch clears **five ordered gates** before a `proof` event can be signed:

1. **Gate 1 — 3-Tier Policy as Code ([`cli/policy.js`](cli/policy.js) + [`cli/kernel.js`](cli/kernel.js)):** Evaluated strictly against `main` *before* merge so no branch can ever downgrade its own tier:

| Tier | Matched Paths (in Loomr) | Gate |
| --- | --- | --- |
| **`docs`** | Only root `*.md`, `docs/`, or `preview.png` | Fast gate (`tests/public-surface.test.js`) |
| **`standard`** | Anything else | Full `check` |
| **`critical`** | `cli/guard.js`, `cli/policy.js`, `cli/kernel.js`, `cli/contract.js`, `cli/manifold.js`, `cli/cache.js`, `scripts/harness.sh`, `install.sh`, `.loomr/contract.json` | Full `check` + human sign-off (`--ack-critical`); **hard-refused for autonomous merge** |

2. **Gate 2 — Fail-Closed `OWNS` Capability Boundaries:** Every touched file must sit inside `--owns` (or the intent's `OWNS:` list). Undeclared or empty `OWNS` fails closed and refuses every path on sight.
3. **Gate 3 — Goodhart V2 Test-Diff Math Invariants (`checkGoodhart`):** Strips comments and string literals across both sides of the test diff and enforces seven rock-solid invariants:
   - zero newly skipped tests (`.skip`, `.todo`, `xtest`/`xit`/`xdescribe`, `skipIf(true)`, `if(false)`),
   - zero empty test stubs (`test("", () => {})`),
   - zero tautology assertions (`expect(x).toBe(x)`, `expect(true).toBeTruthy()`, `assert(true)`),
   - zero commented-out assertions (active assertions dropping while commented assertions climb),
   - zero net drop in test count across the diff (moving tests across files is free; losing tests is refused),
   - zero deleted test files without replacement tests,
   - zero silent assertion erosion (assertions dropping by 2+ with no new test added).
4. **Gate 4 — 5D Health Manifold ([`cli/manifold.js`](cli/manifold.js), 57 LOC, zero imports, zero I/O, ~0.1 µs scoring):** Stand back and admire the sheer beauty of this gate. With zero network calls, zero clock reads, and zero LLM tokens, `cli/manifold.js` reads raw `git diff --numstat` (excluding generated `web/dist/index.html` and tracking Shannon file-change entropy in bits) and projects every branch onto a **5-dimensional health manifold** in **~0.1 microseconds**:
   - **Three historical manifold axes** fitted across `main`'s last **80 non-merge commits** (once ≥10 production commits exist) using robust **median + MAD** (`modZ = 0.6745 * (x - median) / MAD`, with minimum spread floors `{files: 1, logLines: ln(2), dirCount: 1}`) under a **3.5-sigma statistical gate** (`zThreshold = 3.5`, strictly beyond 3-sigma): **files touched**, **log-scale line delta (`log1p(rawLines)`)**, and **directories spanned**.
   - **Two baseline-free structural invariants** active from commit one of a brand-new repo: **untested production bulk** (`≥ 150` production lines with `0` test lines) and **massive rewrites** (`≥ 1500` total lines).
   - Clean features clear in a tenth of a microsecond; statistical or structural anomalies smoothly hold for human eyes — while `tests/purity.test.js` guarantees `cli/manifold.js` remains pure mathematics forever.
5. **Gate 5 — Optional Monotonic Semantic Brake ([`cli/decide.js`](cli/decide.js)):** Off by default. When enabled (`decision.provider`, e.g. `gemini-decision-2`), runs strictly *last* over changed paths, diff stat, title, and `OWNS`. Strictly one-way: it can only raise `standard → critical` (in `policy.js`) or hold a passing branch (in `kernel.js`), never lower a tier or override a deterministic rejection. Errors or timeouts fall back cleanly to the deterministic floor.

Once the kernel signs off, the reconciler confirms the worker's worktree is spotless (`git status --porcelain == ""`) at the exact `proof.head` commit and executes `contract.check` with `FEED_FILE` scrubbed before writing `proof`.

- **Serial Delivery & Detached Self-Shipping:** Proven branches merge into `main` serially via `contract.deliver` (and through detached `handoffShip` when served, so Loomr ships *itself* right across `serve` restarts without dropping a beat). Neither `loomr init`'s default merge command nor Loomr's own deliver script ever auto-pushes to a remote.
- **Remote-Backed PR Retirement ([`cli/retire.js`](cli/retire.js), 59 LOC):** Cleanliness all the way to the finish line. In PR and squash-merge workflows, `worktreeGuard` settles safety with one razor-sharp git proof:
  `git rev-list --count HEAD --not --exclude=<branch> --branches --exclude=*/HEAD --remotes`
  It recognizes commits safely backed on **either** another local branch **or** any `refs/remotes/*` tracking ref (ignoring symbolic `*/HEAD` aliases and resolving full branch ref names so a tag can never masquerade as a backup). Verified PR worktrees retire cleanly in one motion while every unbacked local commit stays fiercely protected unless `--force` is passed.
- **2-Failure Circuit Breaker & `auto_hold` DLQ:** Any non-L2 `BLOCKED` thread pulls the repo-wide Andon cord immediately. Two consecutive failed deliveries or probes trip the **Circuit Breaker** (`loomr auto unpause --repo <r>` resets it). Exhausted or RED goals rest intact inside **`auto_hold`** until `loomr auto resume <T>`.

### 5. Universal Repo Contract & Content-Addressed Action Cache (`.loomr/contract.json` + `cli/cache.js`)

Any repository on Earth locks straight into Loomr's Pure Functional Control Plane with **4 declarative slots** in `.loomr/contract.json` (`version: 1`). Run `loomr init` and it auto-detects your stack (`scripts/harness.sh`, Bun/pnpm/yarn/npm `package.json`, Python `pytest`/`uv`/`poetry`, Rust `Cargo.toml`, Go `go.mod`, or `Makefile`):

```json
{
  "version": 1,
  "critical": ["cli/guard.js", "cli/policy.js", "cli/kernel.js", "cli/contract.js", "cli/manifold.js", "cli/cache.js", "scripts/harness.sh", "install.sh", ".loomr/contract.json"],
  "check": "./scripts/harness.sh check",
  "deliver": "./scripts/harness.sh ship --merge \"$LOOMR_BRANCH\" --retire",
  "probe": null
}
```

- **Tamper-Proof Judge:** [`cli/contract.js`](cli/contract.js) reads `.loomr/contract.json` strictly from `main` via `git cat-file blob` — never from the candidate branch — and unconditionally welds `.loomr/contract.json` itself into `critical`.
- **Bazel-Grade Content-Addressed Action Cache ([`cli/cache.js`](cli/cache.js), 118 LOC / 74-line Merkle & orthogonality core):** This is the magic that makes verification feel instantaneous without giving up a single bit of rigor. `closureKey` hashes `git ls-tree -r --full-tree -z` (mode, blob SHA, and path of every file in the action's closure at `HEAD`) plus ordered environment factors (`bun --version`, `uname -msr`, browser engine paths, Playwright cache) into a **SHA-256 Merkle digest**. Wired directly into [`scripts/harness.sh`](scripts/harness.sh) (`key` → `get` → `put`, filing only passing receipts atomically via temp+rename into `~/.cache/loomr-harness`, and only *after* confirming the worktree stayed spotless): whenever a clean commit leaves the `web-smoke` closure untouched — a closure continuously verified against real static imports by [`tests/cache.test.js`](tests/cache.test.js) — all **130 headless Playwright smoke checks** resolve straight from their content-addressed receipt (`smoke cached`), while deterministic builds and unit suites still run live (`LOOMR_NO_CACHE=1` forces a fresh browser run).
- **Golden Path & Drift Control:** Acceptance and release live as versioned executable code beside what they prove. In Loomr itself, [`scripts/harness.sh`](scripts/harness.sh) is the **Golden Path**:

| Contract | Law |
| --- | --- |
| **`check`** | Read-only acceptance in any checkout or worktree (builds to temp dirs; mutating the checkout is `RED`; resolves `smoke cached` when `web-smoke` matches a filed SHA-256 receipt) |
| **`ship`** | Close-out strictly on `main`: policy tier → install → restart → live SHA-1 byte check; `--merge <branch>`, `--retire`, `--ack-critical`, and `--push` are explicit opt-ins |
| **`GREEN` / `RED`** | `GREEN` pins the exact commit it proves; `RED` halts at the first breach with stage and log |

When a contract drifts, **Drift & Stop-the-line** keeps the whole system razor-true: fail loud, update the contract and its regression test in one commit, and rerun. Obsolete rules leave strictly via **Contract Pruning** (removing rule and test together in a single commit).

### 6. Compounding Memory — Every Lesson Compiled Into Code Immunity

Velocity becomes exponential when every single discovery turns into permanent, machine-enforced immunity:

- **Tabu List (Negative Pheromones):** Stamp any dead end straight onto the thread with `loomr reply <T> --dead-end "<tried X; failed because Y>"` (disallowed on `--kind reply`). `loomr show` pins every dead end at the top, and `--launch` automatically hands the last 5 to every newly launched worker so every new run starts ahead of the last one.
- **2-Round Verification Circuit Breaker:** Two failed verification rounds halt blind retries automatically — inviting the Lead to sharpen acceptance criteria or boundaries in a `decision`, or escalate `blocked`.
- **Contract Ratcheting & Auto-Ratchet ([`cli/ratchet.js`](cli/ratchet.js)):** Every passing `loomr verify` automatically triggers a deterministic **2-strike detector**:
  - *Strike 1 (thread struggle):* any `--dead-end`, 2+ distinct worker evidence heads, or 2+ Lead rejections after delivered evidence.
  - *Strike 2 (chronic hotspot):* any production file touched by the thread that was fixed (`fix` / `hotfix` / `revert` commit or fix thread) 3+ times in 14 days.
  - On a strike, `verify` alerts immediately and `loomr ratchet <T>` emits a surgical worker brief with one crystal law: **compile the lesson into an executable regression test or lint check ONLY — never prose warnings — and prove red-before-green.**

### 7. Ergonomic Human-on-the-Loop Surface & 4-Engine Parity

An extraordinary engine deserves a flight deck that feels like pure glass under your fingertips — whether you are leaning over a wide desktop display or steering one-handed from your phone:

- **Amp-Style Custom Named Prompts & Pinned Chat Buttons ([`cli/prompts.js`](cli/prompts.js), 63 LOC + [`web/src/prompts.jsx`](web/src/prompts.jsx)):** Keep your sharpest reusable prompts in one atomic `prompts.json` library right beside the ledger — synced seamlessly across every workspace and browser via `GET /api/prompts` and `POST /api/prompts/save`. Pin your go-to commands as one-tap rounded buttons perched above the Chat composer (insert into your draft or launch instantly with `autoSend`, swallowing `mousedown` so your mobile keyboard never drops), or type `/<slug>` anywhere in the composer to expand the full prompt straight at the caret.
- **Unified `/` Fuzzy Autocomplete ([`web/src/slash.js`](web/src/slash.js), statically verified pure):** Hit `/` in the composer to rank every local repo skill and custom prompt together in one split-second fuzzy pass — prefix match, word initials (`/db` → `diagnosing-bugs`), subsequence, and description substring — built for both keyboard speed and mobile thumbs.
- **iOS `visualViewport` Keyboard Lock ([`web/src/App.jsx`](web/src/App.jsx) & [`web/src/outline.jsx`](web/src/outline.jsx)):** The mobile shell tracks `window.visualViewport` (`height` and `offsetTop`), resets stray page scroll once focus leaves a field, respects deliberate pinch-zoom (`scale > 1.01`), and sizes touch inputs at `16px` so iOS Safari never auto-zooms or pushes the top bar off-screen when the soft keyboard opens.
- **Per-Workspace Outline (`outlines/<repo>.md`):** Plain Markdown stored right beside the ledger (`<!-- loomr:{...} -->` metadata inline) with lazy clarification, code-owned WORM strikethrough ([`cli/outline.js`](cli/outline.js)), and WIP-gated idle pull whenever the repo has 0 `BLOCKED` threads, 0 busy workers, and an idle Lead.
- **Quiet Lead Chat + One-Tap Andon Inbox:** Collapses background worker bursts, `<hc>` / `<loomr>` notices, and quiet tool calls into clean expandable chips (`2 notes · 4 quiet tool calls`) by default across Herdr and web. Serve across devices over Tailscale with zero login ceremony — your tailnet is the access boundary, and foreign-`Origin` writes get `403`.
- **4-Engine First-Class Parity:** **Claude Code (`claude`), Antigravity (`agy`), Codex (`codex`), and Pi (`pi`)** all run natively as Lead or Worker, every single one backed by real code-enforced guards (`claude` hooks + `--disallowedTools`, `agy` hooks + `--settings`, `codex` `--no-daemon` + `PreToolUse` hook, and `pi` `--exclude-tools` + managed `loomr-guard.ts` extension).

---

## See Loomr in action

### 1. One Lead. Isolated worktrees. Pure parallel velocity.

Give the mission to one sovereign Lead; it carves clean `OWNS` boundaries and launches Claude Code, Antigravity (`agy`), Codex, or Pi inside dedicated git worktrees so parallel threads race ahead without ever colliding on a checkout.

The left rail maps every workspace, its Lead, and its live workers in one glance. Everything green flies on autopilot — your eyes snap straight to the rare red `!` ready for your ruling.

### 2. Quiet Lead chat — pure signal, pinned prompts, `/` at your fingertips

**Quiet Lead chat** condenses every burst of background worker chatter, `<hc from="...">` notices, and quiet tool calls into one crisp expandable chip (`2 notes · 4 quiet tool calls`). Expand whenever you want raw telemetry; otherwise your screen radiates pure focus — your 1:1 thread with the Lead, pinned one-tap prompt buttons right above the composer, and unified `/` fuzzy completion across every local skill and saved prompt. On by default in both the Herdr desktop mod and the web workbench.

### 3. One-tap rulings — desk or pocket, rock-steady on iOS

Whenever a worker or an `L2` boundary reaches a true judgment call, it rises immediately as a structured decision card in both Chat and Inbox — crisp options, recommended pick highlighted, zero friction. One tap commits your ruling directly to the ledger and launches the fleet forward, whether you are sitting in Herdr at your desk or deciding from your phone inside an iOS `visualViewport`-locked shell that stays rock-steady when the keyboard pops up.

<p align="center"><img src="assets/readme-mobile.png" width="320" alt="Loomr on a phone: a decision card with two options, one recommended, above the message box"></p>

### 4. Cryptographic proof over prose

Every completed branch arrives with a verifiable receipt — exact command, exit code, and commit SHA — measured against `cli/kernel.js`, the 57-line 5D health manifold, and the repo contract. A thread turns `VERIFIED` strictly when a passing check attests to that exact commit. Open any thread to trace the unbroken cryptographic spine from first intent to final proof.

<p align="center"><img src="assets/readme-ledger.png" width="900" alt="A verified thread opened to its event chain: intent, dispatched, progress, and evidence with command, exit 0 and commit"></p>

### 5. Outline: catch lightning mid-flight without breaking rhythm

Brilliant ideas arrive at random moments. Every workspace keeps its own Markdown scratchpad (`outlines/<repo>.md`) beside the ledger — capture a spark from the web right rail, your phone, the Herdr panel, or `loomr outline add`:

- **Clarify right on cue:** notes stay calm until you send or queue them; the Lead inspects the real repo, restates goal and acceptance, and waits for your nod before launching a worker.
- **WIP-gated idle pull:** `loomr serve` hands over the next queued item strictly when the repo has 0 `BLOCKED` threads, 0 working workers, and an idle Lead.
- **Code-owned WORM strikethrough:** delivered items stay right where you wrote them, struck through by delivery code alone — UI saves can never forge, clear, or rewrite a sent line (you can still delete the row).

---

## Three-minute Quickstart

Three minutes from bare terminal to full orbital lift-off with a guarded Lead and the entire Pure Functional Control Plane humming at your command. Pick your path:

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

Once it finishes, run the command it hands back, then open your flight deck as in step 4 of [Option B](#option-b-wire-it-up-by-hand).

### Option B: Wire it up by hand

**Install Herdr and `herdr-core` (`hc`) first, then Loomr and its native Herdr mod.** Loomr stays razor-lean and bundles neither: `hc` keeps agent terminals live and persistent across reconnects, and the Herdr desktop app hosts the native `loomr` mod.

Requirements: macOS or Linux, [Bun](https://bun.sh), and at least one agent CLI — Claude Code (`claude`), Antigravity (`agy`), Codex (`codex`), or Pi (`pi`). Every single one can lead or work.

**1. Install Herdr, `hc`, and Bun**

- **Herdr desktop app:** grab it from [herdr.dev](https://herdr.dev).
- **`herdr-core` (`hc`):** run the installer below, then confirm `hc --version` answers.
- **[Bun](https://bun.sh):** compiles the native `loomr` binary.

```sh
curl -fsSL https://releases.herdr.dev/core/install.sh | sh
```

**2. Clone once, install everything (CLI + native Herdr mod)**

```sh
cd ~ && git clone https://github.com/victorGPT/loomr.git && cd loomr && ./install.sh
```

One clone holds both the CLI and the native `loomr` mod. Keep it at `~/loomr` — your immutable ledger lives at `~/loomr/.state/feed-v2.jsonl` — and make sure `~/.local/bin` is on your `PATH`.

**3. Lock the repo contract and boot your Lead** (inside a Herdr terminal)

```sh
cd ~/your-repo
loomr init          # generates .loomr/contract.json from your stack — review and commit to main
loomr lead          # auto-picks an installed agent CLI; or force one: --agent claude|agy|codex|pi
```

**4. Open your flight deck**

- **Desktop:** switch Herdr to the `loomr` layout.
- **Phone, tablet, or remote machine:** run `loomr serve` and open `http://127.0.0.1:4200`. Across devices over Tailscale, run `loomr serve --host <tailnet IP>` or put `127.0.0.1` behind `tailscale serve`. Your tailnet is the access boundary, and any foreign `Origin` write gets `403`.

Now tell the Lead what you want shipped.

| Tab | What it holds |
| --- | --- |
| **Chat** | Direct 1:1 line to your Lead; text, screenshots, pinned prompt buttons, and `/` fuzzy-completed skills & prompts |
| **Inbox** | Strictly the decisions and `L2` gates awaiting your call; snooze `1d` or `3d` and they resurface on cue |
| **Threads** | Every piece of work, instantly searchable; `Quote` drops any thread straight into the Chat composer |
| **Outline** | Per-workspace scratchpad (`outlines/<repo>.md`); on a phone it opens cleanly from the top bar |

<details>
<summary><b>Every byte <code>install.sh</code> touches on your machine (total transparency)</b></summary>

- Compiles `bin/loomr` atomically via temp-and-rename and symlinks `~/.local/bin/loomr`, plus aliases `loom` and `feed`.
- Links Loomr's layout (`layouts/loomr.json`) and mods (`mods/loomr`, `mods/spec01-panel`) into `~/.config/herdr-app`, and prunes dead links from older installs. Nothing else to clone; `LOOMR_MOD_SRC=<dir> ./install.sh` points at another mod checkout.
- Downloads the SHA256-verified `flockbook-modfeed` chat helper from the [Flockbook release](https://github.com/minchenlee/flockbook/releases/latest) into `~/.config/herdr-app/flockbook/bin` if missing (that single binary only — no Flockbook mod, layout, or theme). Offline? Run `LOOMR_SKIP_MODFEED=1 ./install.sh`; Chat resumes reading sessions once you rerun `./install.sh` online.
- Runs `loomr guard install`: wires `PreToolUse`, `Stop`, and `SessionStart` hooks into `~/.claude/settings.json`; wires `PreToolUse` hooks into `~/.gemini/config/hooks.json` (AGY) and `~/.codex/hooks.json` (Codex) where present; and writes `~/.pi/agent/extensions/loomr-guard.ts` when Pi is present.
- Links the `loomr` and `lead` skills into `~/.claude/skills` and `~/.agents/skills` when those folders exist.

Idempotent to re-run, and [uninstall](#clean-zero-residue-uninstall) reverses every single line cleanly.

</details>

### Configure your agents & models

Zero vendor lock-in. With no config file, Loomr selects the first installed CLI on `PATH` (Lead order: `agy`, `claude`, `codex`, `pi`; worker order: `claude`, `codex`, `agy`, `pi`). Pin exact engines — or compose heterogeneous frontier portfolios for `L0` and `L1` races — in `~/.config/loomr/config.json`:

**Claude Code only**

```json
{
  "lead":   { "agent": "claude", "model": "opus" },
  "worker": { "agent": "claude", "model": "opus" }
}
```

**Codex only**

```json
{
  "lead":   { "agent": "codex" },
  "worker": { "agent": "codex" }
}
```

**Antigravity (`agy`) only**

```json
{
  "lead":   { "agent": "agy" },
  "worker": { "agent": "agy" }
}
```

**Mixed: AGY leads, Claude Code works — with autonomous `auto` portfolio (`L0` / `L1` / `wip`)**

```json
{
  "lead":   { "agent": "agy" },
  "worker": { "agent": "claude", "model": "opus" },
  "auto":   { "wip": 2, "l0": ["claude:opus"], "l1": ["claude:opus", "agy"] }
}
```

`model` is optional — omit it to use the CLI's default. The sole exception is a `claude` worker (or any `claude` slot in `auto.l0` / `auto.l1`), which requires an explicit model.

```sh
loomr config                          # inspect active Lead / worker / decision / auto values & exact sources
loomr config set worker.agent codex   # flip one key without touching the file
```

- **Strict precedence, top down:** `--agent` / `--model` flags → `LOOMR_LEAD_AGENT`, `LOOMR_LEAD_MODEL`, `LOOMR_WORKER_AGENT`, `LOOMR_WORKER_MODEL` → config file (`LOOMR_CONFIG` relocates it) → `PATH`.
- **Models stay bound to their engine:** With the Claude setup above, `loomr lead --agent codex` boots Codex on its own default model — never leaking `opus` across engines.
- **Cross-vendor validation before launch:** `--agent agy --model claude-opus-5-5-high` fails immediately before creating a thread or worktree, naming the right agent. **Pi** routes across every model vendor, so it is never vendor-locked.
- **Optional monotonic decision model:** Off by default. Set `decision.provider` (e.g. `gemini-decision-2`, or `LOOMR_DECISION_PROVIDER`) with its API key to activate Gate 5's one-way semantic brake in `cli/kernel.js` and `cli/policy.js`, plus optional `decision.light_model` / `decision.heavy_model` routing on `--launch` without `--model`.

---

## Everyday commands

Every lever of Loomr's Pure Functional Control Plane is a razor-sharp, composable Unix CLI command — driven by your Lead and workers, or fired straight from your own terminal.

| Command | What it does |
| --- | --- |
| `loomr init [--dir <path>] [--force]` | Detect stack and generate `.loomr/contract.json`; review and commit to `main` |
| `loomr lead [--agent agy\|claude\|codex\|pi] [--model <m>] [--name <label>]` | Boot the repo's single guarded Lead with L0 `brief` warm-start |
| `loomr ls [--repo <r>] [--filter blocked\|live\|all]` | List threads, blocked pinned first (`--ready`, `--stale`, `--all`) |
| `loomr show <T> [--since <id>] [--full]` | Inspect derived status, Tabu dead ends, and event chain (`loomr body <event_id>` reads >1 KB blobs) |
| `loomr post --repo <r> --title "..." --launch --model <m>` | Post a thread and launch a worker in its own isolated git worktree |
| `loomr post --repo <r> --title "..." --auto --tier L0\|L1\|L2 --owns <p1,p2>` | Hand a goal to the autonomous reconciler (`L0` default; `L0`/`L1` must declare `--owns`) |
| `loomr apply [<file>\|-] [--repo <r>] [--dry-run]` | Atomically materialize an approved multi-step JSON plan as an autonomous DAG |
| `loomr reply <T> --kind evidence\|blocked\|decision\|progress` | File evidence (`--cmd "..." --exit 0 --head <sha>`), raise an Inbox card (`--blocked-kind needs_input\|awaiting_approval --option A --option B --recommend A`), or record a Tabu dead end (`--dead-end "<tried X; failed because Y>"`, disallowed on `--kind reply`) |
| `loomr verify --repo <r> --head <sha> --cmd "..." --exit 0 --retire` | Attest a commit (flips matching threads `VERIFIED`, runs Auto-Ratchet 2-strike check, and `--retire` reclaims terminals and worktrees) |
| `loomr retire [<T>\|--all] [--dry-run] [--force]` | Reclaim terminals and worktrees of verified/retired threads, honoring both local branches and `refs/remotes/*` backups (`cli/retire.js`) |
| `loomr ratchet <T> [--files <a,b>] [--repo-dir <d>]` | Run the 2-strike pitfall detector on a thread and print its red-before-green regression brief |
| `loomr auto status\|tick [--repo <r>] [--dry-run]` | Inspect every autonomous goal's energy (`E4`–`E0`), orthogonal proof batch, and next action, or advance one tick now |
| `loomr auto hold\|resume <T>` · `auto pause\|unpause --repo <r>` | Park/resume one goal (`--reason "..."`), or freeze/unfreeze a whole repo (also resets the 2-failure Circuit Breaker) |
| `loomr outline [read]` · `outline add <text>\|- [--queue]` | Read or append to `outlines/<repo>.md` (`--queue` arms WIP-gated idle pull) |
| `loomr withdraw <T> [<reason>]` | Permanently retire a thread (appends an immutable fact, never rewrites history) |
| `loomr serve [--host 127.0.0.1] [--port 4200]` | Serve the web/mobile flight deck, prompt library, outline idle pull, and 10 s reconciler loop |

Fire a full manual round trip straight from your shell:

```sh
loomr post --repo your-repo --title "Fix login redirect" --body "Done when bun test passes" --launch --model opus
loomr ls
loomr show <T>
loomr verify --repo your-repo --head <sha> --cmd "bun test" --exit 0 --retire
```

Core facts about `loomr lead`:

- **Strictly one Lead per repo:** Start a second while one is live and `loomr lead` refuses, naming the active terminal; pass `--force` only for a deliberate handoff.
- **Code-enforced edit boundaries across all four engines:** `claude` strips `Edit,Write,NotebookEdit`, `agy` denies `write_file(*)`, `pi` excludes `edit,write`, and `codex` runs `--no-daemon` behind its `PreToolUse` guard hook.
- **Rename on the fly:** `loomr lead rename <terminal> --name <label>`, or double-click the Lead in the web rail or Herdr sidebar.
- **Aliases:** `loomr orch` and `LOOMR_ORCH_AGENT` resolve cleanly alongside `loomr lead`.

Run `loomr --help` for the full reference of commands, flags, and environment variables.

---

## Clean, zero-residue uninstall

Clean architecture leaves zero trace when asked to step aside. `uninstall.sh` reverses `install.sh` line by surgical line — and shows every single touch before changing a byte.

```sh
./uninstall.sh --dry-run       # inspect every removal or restore; touches nothing
./uninstall.sh                 # undo install.sh item by item; preserves .state (threads & history)
./uninstall.sh --purge-state   # also wipe .state, bin/, and Herdr data for Loomr's mods
```

It strips **only** what Loomr planted: symlinks pointing into a Loomr checkout (or the linked `loomr` mod), any marked legacy `loomr-flockbook` copy, the `loomr guard` hooks and extension across Claude Code, AGY, Codex, and Pi, its `keys.json` entries, and the `com.local.loomr-serve` launchd service if present. It deletes `flockbook-modfeed` strictly if Loomr installed it and Flockbook itself has not been installed since. **Stock Herdr mods (including Flockbook's own `mods/flockbook`) and every other file on your machine stay untouched.** Anything unrecognized prints `keep` and stays right where it is, along with your `~/.config/loomr/config.json`.

---

## Built on & Credits

Clean foundations, radiant craft, full credit where credit is earned:

- **[Herdr](https://herdr.dev) & [`herdr-core` (`hc`)](https://github.com/herdrdev/herdr-core)**: the persistent terminal runtime and desktop host keeping Loomr's live agent sessions and native `loomr` mod aloft.
- **[Flockbook](https://github.com/minchenlee/flockbook)** by Minchen Lee (MIT, see [`mods/loomr/LICENSE`](mods/loomr/LICENSE)): the upstream project Loomr's native Herdr mod (`mods/loomr`) is forked from. Chat also reads agent sessions through Flockbook's `flockbook-modfeed` helper, downloaded SHA256-verified from Flockbook's release when missing.
- **[Kubai Icons](https://github.com/kubai087/kubai-icons)** by Kubai087: the line-style UI icon system shared across Loomr's web workbench and native Herdr mod.
- **Loomr** builds the Pure Functional Control Plane: the append-only thread ledger (`feed-v2.jsonl`), the stateless level-triggered reconciler with `orthogonalBatch` (`cli/reconciler.js`), the 214-line independent verification kernel (`cli/kernel.js`), the 57-line pure 5D health manifold (`cli/manifold.js`) sealed by `tests/purity.test.js`, the Bazel-grade Merkle action cache (`cli/cache.js`) wired into `scripts/harness.sh`, universal repo contracts (`.loomr/contract.json`), remote-backed PR retirement (`cli/retire.js`), atomic DAG pipelines (`loomr apply`), 4-engine Lead and Stop guards (`cli/guard.js`), Tabu + Auto-Ratchet compounding memory (`cli/ratchet.js`), per-workspace WORM Outlines, Amp-style named prompts (`cli/prompts.js`), and the iOS-ready web/mobile flight deck.

---

Agent protocol, event schema, and state rules: [AGENT.md](AGENT.md).
License: [MIT](LICENSE), Copyright (c) 2026 victorGPT.
