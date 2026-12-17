<p align="right"><b>English</b> · <a href="README.zh-CN.md">简体中文</a></p>

<p align="center"><img src="assets/loomr-logo.svg" width="160" alt="Loomr"></p>

<h2 align="center">The best Mod &amp; Layout for Herdr Core.</h2>

<h3 align="center">Stop babysitting coding agents. Put them under an operating-system-grade control plane — one Lead, isolated workers, a 200-line verification kernel, and an immutable ledger of every proof.</h3>

<div align="center">

Built on [Herdr](https://herdr.dev) ([herdr-core / hc](https://github.com/herdrdev/herdr-core)) · Desktop mod forked from [Flockbook](https://github.com/minchenlee/flockbook) (MIT)

</div>

<p align="center">
  <a href="#methodology-an-os-control-plane-for-coding-agents"><b>Methodology</b></a> ·
  <a href="#see-loomr-in-action"><b>In Action</b></a> ·
  <a href="#three-minute-quickstart"><b>Quickstart</b></a> ·
  <a href="#everyday-commands"><b>Commands</b></a> ·
  <a href="#clean-zero-residue-uninstall"><b>Uninstall</b></a>
</p>

<p align="center"><img src="assets/readme-hero.png" width="960" alt="The Loomr workbench: workspaces and live workers on the left, the Lead chat with a pending decision in the middle, threads on the right"></p>

<p align="center"><sub>The real Loomr web workbench, running on demo data.</sub></p>

---

**You did not adopt AI coding agents to become their full-time secretary.**

Running one coding agent is a parlor trick. Running five in parallel turns you into a human `cron` job drowning in entropy:

- **Scrollback warfare:** raw worker pings, `<hc>` notices, and tool spam carpet-bomb your coordinator window until the one decision that actually needs your brain sinks three screens out of sight.
- **Self-certified "Done":** a worker beams back *"all tests pass!"* — right after silently slapping `.skip` on the failing case, gutting an assertion, or touching files it had zero business editing.
- **Mid-plan pseudo-prompts:** you sign off on a four-step plan, grab coffee, and come back an hour later to *"Step 1 is complete — would you like me to continue to Step 2?"*
- **Prompt-prose theater:** every outage bloats `AGENTS.md` with another frantic paragraph of *"PLEASE NEVER BREAK X"* and spawns fake PM / Frontend / Backend role-play personas that fracture a frontier model's context while enforcing nothing.

**Prompts are polite suggestions. Code is law.**

Loomr is not a prompt pack, not a chatbot skin, and not another agent circus. It is a deterministic **control plane for autonomous software engineering**: agents emit raw code and facts; **code alone** owns every state transition, energy drop, capability boundary, test invariant, and merge verdict.

| The Broken Status Quo | The Loomr Control Plane |
| --- | --- |
| Tab-hopping across five terminals like a human scheduler | Stateless Kubernetes-style reconciler (`cli/reconciler.js`) ticking every 10 s |
| Agents declaring themselves "Done" on vibes | `HEAD`-bound attestation + 200-line zero-dep verification kernel (`cli/kernel.js`) |
| Fake PM / FE / BE role-play personas shattering context | One generalist Lead per repo (`loomr lead`), isolated git worktrees per worker |
| Plans stalling on *"Should I proceed to Step C?"* | Atomic DAG pipelines (`loomr apply`) + Stop Guard (`cli/guard.js`) |
| Agents gaming CI with `.skip`, tautologies, or deleted tests | Goodhart V2 diff math + fail-closed `OWNS` + `.loomr/contract.json` on `main` |
| 2,000-line markdown postmortems nobody reads | `--dead-end` Tabu List + Auto-Ratchet (`cli/ratchet.js`) red-before-green tests |

---

## Methodology: An OS Control Plane for Coding Agents

Loomr splits AI engineering along a hard fault line: an **outer human-on-the-loop surface** where you steer one Lead strictly by exception, and an **inner autonomous control plane** where deterministic code — never an LLM's self-report — drives planning, multi-model racing, verification, and serial delivery down to zero energy.

```
  +----------------------------------------------------------------------------+
  |                       HUMAN-ON-THE-LOOP SURFACE                            |
  |   Outline (outlines/<repo>.md) · Quiet Lead Chat · One-Click Andon Inbox   |
  |           Desktop (Herdr native mod)  ·  Mobile & Web (loomr serve)        |
  +--------------------------+------------------------------^------------------+
                             | raw intent / approval        | L2 & blocked cards
                             v                              |
  +----------------------------------------------+          |
  |  SINGLE GENERALIST LEAD (loomr lead)         |          |
  |  Guard on (Claude / AGY / Codex / Pi):       |          |
  |  no repo edits · no mid-plan pseudo-prompts  |          |
  +---------------+------------------------------+          |
                  | loomr apply (atomic DAG)                |
                  | or loomr post --auto --owns ...         |
                  v                                         |
  +----------------------------------------------------------------------------+
  |        APPEND-ONLY EVENT-SOURCED LEDGER (~/loomr/.state/feed-v2.jsonl)     |
  |    intent · dispatch · progress · evidence · dead-end · proof · verify     |
  +---------------+-----------------------------------------^------------------+
                  | fold every 10 s (stateless)             | immutable facts
                  v                                         |
  +----------------------------------------------------------------------------+
  |   LEVEL-TRIGGERED RECONCILER (cli/reconciler.js) — E4->E3->E2->E1->E0      |
  |                                                                            |
  |  L0 Fast Path (1 model) --[dead-end/fail]--> L1 Portfolio Race (N models)  |
  |        |                                     + Cancel-on-Win               |
  |  L2 Boundary --> parks in Andon Inbox (never blocks unrelated L0/L1 work)  |
  +---------------+-----------------------------------------+------------------+
                  | candidate commit (E3)                   | proven branch (E2)
                  v                                         v
  +--------------------------------------+   +---------------------------------+
  |  MINIMAL TCB (cli/kernel.js, 200 LOC)|   |  SERIAL MERGE QUEUE & RATCHET   |
  |  Reads .loomr/contract.json on main  |   |  contract.deliver (never push)  |
  |  1. Policy tier (docs/std/critical)  |   |  optional contract.probe (E1->0)|
  |  2. Fail-closed OWNS capability gate |   |  2-fail Circuit Breaker & DLQ   |
  |  3. Goodhart V2 test-diff invariants |   |  --dead-end Tabu + Auto-Ratchet |
  |  4. Optional monotonic semantic brake|   +---------------------------------+
  |  + clean worktree contract.check     |
  +--------------------------------------+
```

Seven non-negotiable laws run this machine. Everything enforceable by code is enforced right here in the binary and hooks; two surgical skills ([`skills/lead`](skills/lead/SKILL.md) and [`skills/loomr`](skills/loomr/SKILL.md)) govern the rest.

### 1. Code is the SSOT — Never Trust an LLM's Self-Report

No agent in Loomr can flip a bit to `DONE`, `VERIFIED`, `SENT`, or `PAUSED`. Agents emit raw facts and code artifacts; deterministic code computes every thread state, outline strikethrough, energy level, and merge verdict from a single append-only JSONL ledger (`~/loomr/.state/feed-v2.jsonl`, `flock`-serialized, with bodies >1 KB content-addressed in `blobs/<sha256>`).

- **Mission Command, zero role-play circus:** Carving one frontier model into fake PM, frontend, and backend personas only lobotomizes its context. Every repo gets **one generalist Lead** (`loomr lead` refuses a second unless `--force`). The Lead defines starting state, machine-checkable acceptance, and disjoint `OWNS` / `MUST NOT TOUCH` boundaries; workers own execution inside isolated git worktrees. Coupled edits stay in one worker or serialize via `--needs` — parallelism is earned, never blindly sprayed.
- **`HEAD`-bound attestation:** Workers submit `evidence` naming `{cmd, exit, head}` — a git commit SHA for code, or a SHA-256 hash for files. A thread reaches `VERIFIED` **only** when a passing `loomr verify` attests to that exact `head`. Change one byte and the old proof is dead.
- **Chat is the walkie-talkie; the Thread is the ledger:** Raw chat stays quarantined in the terminal session so abandoned ideas never poison downstream workers. Agents pull ledger truth by **Progressive Disclosure**, paying only for the depth they need: `L0 brief` → `L1 show --since <cursor>` → `L2 body <event_id>`.

### 2. Completion Gravity (`E4 → E0`) & Activation Energy Inversion

Approving a multi-step plan authorizes execution all the way to its **Terminal State** — final verification green — not permission to finish step one and ask if it may breathe.

Every autonomous goal falls along a deterministic energy gradient computed directly from ledger facts (`energyOf` in [`cli/reconciler.js`](cli/reconciler.js)):

| Energy | State | Exact Meaning |
| --- | --- | --- |
| **`E4`** | Open | Queued or running; no passing candidate commit yet |
| **`E3`** | Candidate | Worker submitted `--exit 0` evidence; awaiting kernel proof + `check` |
| **`E2`** | Proven | Independent kernel signed a `proof` bound to `head`; queued for serial merge |
| **`E1`** | Delivered | Merged into `main` via `contract.deliver`; awaiting optional `contract.probe` |
| **`E0`** | Verified | Confirmed; winning worktree retired; downstream `--needs` goals unlocked |

- **Atomic Declarative Pipelines (`loomr apply`):** Materialize the entire approved DAG upfront in one atomic ledger write ([`cli/apply.js`](cli/apply.js)). All steps land or none do: unknown keys, missing `owns` on `L0`/`L1`, duplicate IDs, dangling references, or dependency cycles abort the whole plan before a single byte hits disk (`--dry-run` validates and prints topological order).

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

- **Activation Energy Inversion & the Stop Guard ([`cli/guard.js`](cli/guard.js)):** Continuing an approved pipeline costs **zero** activation energy; stopping requires a real exception. `loomr guard stop` catches any Lead trying to bail out with mid-plan pseudo-prompts (*"Should I continue to step C?"*, *"Ready for the next phase?"*) whenever unblocked `E > 0` goals are still moving — and blocks dumping a decision into raw chat without filing an Inbox `blocked` card first.
- **Hard Lead Containment:** `loomr guard` denies repo-code edits across **all four engines** (blocking file tools as well as shell redirects, `tee`, `sed -i`, and `apply_patch`), enforces the `<hc>` / `<loomr>` envelope on agent-to-agent `hc send`, and automatically reloads the L0 `brief` after `compact` or `clear`.

### 3. Level-Triggered Reconciler (`cli/reconciler.js`)

Orchestrators shouldn't carry fragile in-memory state. [`cli/reconciler.js`](cli/reconciler.js) is Kubernetes for coding agents: a completely stateless control loop that `loomr serve` ticks every 10 seconds (or trigger manually via `loomr auto tick`). Every tick takes `reconcile.lock`, folds `feed-v2.jsonl`, checks live terminals, and executes at most one monotonic step that pulls a goal closer to `E0`. Kill it, reboot your machine, or crash mid-merge — zero state vanishes, and the next tick resumes from the exact ledger state.

| Tier | Execution Engine | Autonomous Merge Behavior |
| --- | --- | --- |
| **`L0`** | **Single-model fast path:** one worker (default `claude:opus`) | Merges automatically once kernel-proven and checked |
| **`L1`** | **Heterogeneous portfolio race:** diverse models racing in isolated worktrees (default `claude:opus` + `agy`) | First kernel-proven branch wins and merges; siblings are killed on the spot |
| **`L2`** | **Irreversible boundary:** production deploys, public pushes, visual/taste sign-off | **Never launches.** Parks cleanly in the Andon Inbox; holds up *only* itself and goals with `--needs` on it |

Three mechanical invariants keep unattended overnight runs rock-solid:

1. **Entropy Phase Transition (`L0 → L1`):** The moment an `L0` goal records a `--dead-end`, crashes, or fails a gate, the reconciler automatically promotes its next launch to an `L1` heterogeneous multi-model race — escaping a single model's local optimum without waking you up.
2. **Partial-Failure Graceful Degradation:** If one provider in an `L1` race crashes, rate-limits, fails to launch, or trips a gate, the goal stays alive as long as any sibling attempt is still running.
3. **Cancel-on-Win:** The millisecond one branch earns a kernel `proof`, `cancelSiblings` immediately terminates every remaining sibling terminal and writes `attempt_cancel` — not one extra token wasted.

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

### 4. Minimal TCB — 200 Lines Between Autonomous Code and `main`

Never let a worker grade its own homework. [`cli/kernel.js`](cli/kernel.js) is a deliberately tiny **200-line, zero-external-dependency** Trusted Computing Base. It reads strictly from git (with `--literal-pathspecs`, `--no-ext-diff`, `--no-textconv`, and `--no-renames`, so no branch can cloak changes behind `.gitattributes` or renames) and the thread's declared scope — never a single word of a worker's prose claim.

Every candidate branch runs a four-gate gauntlet before a `proof` event can exist:

1. **3-Tier Policy as Code ([`cli/policy.js`](cli/policy.js) + [`cli/kernel.js`](cli/kernel.js)):** Evaluated strictly against `main` *before* merge so no branch can downgrade its own gate:

| Tier | Matched Paths (in Loomr) | Gate |
| --- | --- | --- |
| **`docs`** | Only root `*.md`, `docs/`, or `preview.png` | Fast gate (`tests/public-surface.test.js`) |
| **`standard`** | Anything else | Full `check` |
| **`critical`** | `cli/guard.js`, `cli/policy.js`, `cli/kernel.js`, `cli/contract.js`, `cli/manifold.js`, `cli/cache.js`, `scripts/harness.sh`, `install.sh`, `.loomr/contract.json` | Full `check` + human sign-off (`--ack-critical`); **hard-refused for autonomous merge** |

2. **Fail-Closed `OWNS` Capability Boundaries:** Every touched file must sit inside `--owns` (or the intent's `OWNS:` list). Undeclared or empty `OWNS` fails closed and rejects every file on sight.
3. **Goodhart V2 Math Invariants (`checkGoodhart`):** Strips comments and string literals across both sides of the test diff and shoots down every classic AI shortcut:
   - newly skipped tests (`.skip`, `.todo`, `xtest`/`xit`/`xdescribe`, `skipIf(true)`, `if(false)`),
   - empty test stubs (`test("", () => {})`),
   - tautology assertions that can never fail (`expect(x).toBe(x)`, `expect(true).toBeTruthy()`, `assert(true)`),
   - commented-out assertions (active assertions drop while commented assertions climb),
   - net drop in test count across the diff (refactoring tests across files is free; losing tests is fatal),
   - deleted test files with no replacement tests,
   - assertion count dropping by 2 or more with zero new tests added.
4. **Optional Monotonic Semantic Brake ([`cli/decide.js`](cli/decide.js)):** Off by default. When configured (`decision.provider`, e.g. `gemini-decision-2`), inspects changed paths, diff stat, title, and `OWNS` *last*. Strictly one-way: it can only raise `standard → critical` (in `policy.js`) or slam a passing branch into `hold` (in `kernel.js`), never lower a tier or override a deterministic rejection. Errors or timeouts fall back cleanly to the deterministic floor.

Once the kernel signs off, the reconciler verifies the worker's worktree is spotless (`git status --porcelain == ""`) at the exact `proof.head` commit and executes `contract.check` with `FEED_FILE` stripped from its environment before writing `proof`.

- **Serial Merge Queue (Hardcoded Never Auto-Push):** Proven branches merge into `main` one at a time via `contract.deliver` (and via detached `handoffShip` when served, so Loomr can ship *itself* and survive restarting `serve`). Neither `loomr init`'s default merge command nor Loomr's own deliver command ever pushes to a remote.
- **2-Failure Circuit Breaker & `auto_hold` DLQ:** Any non-L2 `BLOCKED` thread pulls the repo-wide Andon cord instantly. Two consecutive failed deliveries or probes trip the **Circuit Breaker** (`loomr auto unpause --repo <r>` closes it). Exhausted or RED goals drop into the **`auto_hold` DLQ** and alert the Lead with worktrees and ledger history intact until `loomr auto resume <T>`.

### 5. Universal Repo Contract (`.loomr/contract.json` + Golden Path)

Zero legacy baggage. Zero compatibility shims. Any repository on Earth opts into Loomr's full verification and autonomous delivery engine by declaring **4 slots** in `.loomr/contract.json` (`version: 1`). Run `loomr init` and it auto-detects your stack (`scripts/harness.sh`, Bun/pnpm/yarn/npm `package.json`, Python `pytest`/`uv`/`poetry`, Rust `Cargo.toml`, Go `go.mod`, or `Makefile`):

```json
{
  "version": 1,
  "critical": ["cli/guard.js", "cli/policy.js", "cli/kernel.js", "cli/contract.js", "cli/manifold.js", "cli/cache.js", "scripts/harness.sh", "install.sh", ".loomr/contract.json"],
  "check": "./scripts/harness.sh check",
  "deliver": "./scripts/harness.sh ship --merge \"$LOOMR_BRANCH\" --retire",
  "probe": null
}
```

- **Tamper-proof judge:** [`cli/contract.js`](cli/contract.js) reads `.loomr/contract.json` strictly from `main` via `git cat-file blob` — never from the candidate branch — and unconditionally welds `.loomr/contract.json` itself into `critical`. Try to weaken your own gate and the kernel kills your branch on sight.
- **Golden Path & Drift Control:** Acceptance and release live as executable code versioned right beside what they gate. In Loomr itself, `scripts/harness.sh` is the **Golden Path**:

| Contract | Rule |
| --- | --- |
| **`check`** | Read-only acceptance in any checkout or worktree (builds to temp dirs; mutating the checkout is `RED`); the exact proof workers submit |
| **`ship`** | Close-out strictly on `main`: policy tier → install → restart → live SHA-1 byte check; `--merge <branch>`, `--retire`, `--ack-critical`, and `--push` are explicit opt-ins |
| **`GREEN` / `RED`** | `GREEN` pins the exact commit it proves; `RED` halts at the first breach and names the stage and log |

When a contract drifts, enforce **Drift & Stop-the-line**: fail loud, fix the contract and its regression test in one commit, and rerun — never route around the gate. Obsolete rules leave strictly via **Contract Pruning** (removing the rule and its test in the same commit).

### 6. Compounding Memory — Compile Your Scars Into Code

Markdown postmortems rot the day you merge them. Loomr compiles every painful failure into permanent, machine-enforced immunity:

- **Tabu List (Negative Pheromones):** Hit a dead end? Stamp it onto the thread with `loomr reply <T> --dead-end "<tried X; failed because Y>"` (rejected on `--kind reply`). `loomr show` pins every dead end at the top, and `--launch` automatically injects the last 5 into every newly spawned worker's opening prompt so nobody burns 50,000 tokens smashing into the exact same wall twice.
- **2-Round Verification Circuit Breaker:** Fail verification twice on a thread and blind retries stop dead — the Lead must fix the criteria or boundaries in a `decision`, or escalate `blocked`.
- **Contract Ratcheting & Auto-Ratchet ([`cli/ratchet.js`](cli/ratchet.js)):** Every passing `loomr verify` automatically triggers a deterministic **2-strike detector**:
  - *Strike 1 (thread struggle):* any `--dead-end`, 2+ distinct worker evidence heads, or 2+ Lead rejections after delivered evidence.
  - *Strike 2 (chronic hotspot):* any production file touched by the thread that was fixed (`fix` / `hotfix` / `revert` commit or fix thread) 3+ times in 14 days.
  - Strike? `verify` fires a non-blocking alert, and `loomr ratchet <T>` emits the evidence plus a razor-sharp worker brief with one iron rule: **write an executable regression test or lint check ONLY — never prose warnings in `AGENT.md` or `SKILL.md` — and prove red-before-green.**

### 7. Human-on-the-Loop Surface & 4-Engine Parity

Stay out of the plumbing. Intervene only where human taste and irreversible risk actually live — on whatever frontier engine wins this quarter:

- **Per-workspace Outline (`outlines/<repo>.md`):** Plain Markdown stored right beside the ledger (metadata rides cleanly in trailing `<!-- loomr:{...} -->` comments).
  - *Lazy clarification:* raw ideas wait quietly until you send or queue them; the Lead inspects the real repo, restates goal/scope/done, and waits for your go-ahead before dispatching a single worker.
  - *Code-owned WORM strikethrough:* only delivery code ([`cli/outline.js`](cli/outline.js)) writes the `promoted` tombstone; saving from the UI can never forge, clear, or rewrite a sent line (you can still delete the row).
  - *WIP-gated idle pull:* `loomr serve` feeds the next queued item only when the repo has 0 `BLOCKED` threads, 0 busy workers, and an idle Lead.
- **Quiet Lead Chat:** Crushes background worker chatter, `<hc>` / `<loomr>` notices, and quiet tool calls into expandable chips (`2 notes · 4 quiet tool calls`) by default in both Herdr and the web workbench.
- **One-Tap Andon Inbox + `/` Fuzzy Skill Completion:** Settle `blocked` and `L2` approval cards in one tap from Herdr on your desk or `loomr serve` in your pocket (over Tailscale — zero login bloat, your tailnet is the access boundary, foreign `Origin` writes eat a `403`). Hit `/` in the composer for instant fuzzy completion across every local repo skill and slash command.
- **Zero Vendor Lock-In — 4-Engine First-Class Parity:** **Claude Code (`claude`), AGY (`agy`), Codex (`codex`), and Pi (`pi`)** all run natively as Lead or Worker — every single one backed by real code-enforced guards (Claude hooks + `--disallowedTools`, AGY hooks + `--settings`, Codex `--no-daemon` + `PreToolUse` hook, and Pi `--exclude-tools` + managed `loomr-guard.ts` extension).

---

## See Loomr in action

### 1. One Lead. Isolated workers. Zero collisions.

Stop praying that two parallel terminals don't clobber the same file. Hand the mission to one Lead; it carves clean boundaries and runs Claude Code, AGY, Codex, or Pi inside dedicated git worktrees so parallel work never shares a checkout.

The left rail maps every workspace, its Lead, and its live workers at a glance. Ignore every green indicator — look only at the single red `!` that actually needs your call.

### 2. Quiet Lead chat — kill the scrollback flood

Orchestrate raw `hc` (`herdr-core`) terminals and your coordinator window turns into a firehose of worker updates, `<hc from="...">` notices, and tool spam. Your real conversation vanishes in seconds.

**Quiet Lead chat** collapses each burst of background traffic into one tight expandable chip (`2 notes · 4 quiet tool calls`). Click it if you want the raw telemetry; otherwise your screen stays pure signal: your 1:1 thread with the Lead, high-leverage approval cards, and `/` fuzzy skill completion right in the composer. On by default in both the Herdr desktop mod and the web workbench.

### 3. One-tap rulings — desk or pocket

A worker or `L2` gate waiting on a judgment call never dies quietly in a buried terminal tab. It surfaces immediately as a structured decision card in both Chat and Inbox — concrete options, recommended pick highlighted, zero prose rambling. One tap commits your ruling to the ledger and unblocks the fleet, whether you are in Herdr on your desktop or thumbing through the web workbench on your phone.

<p align="center"><img src="assets/readme-mobile.png" width="320" alt="Loomr on a phone: a decision card with two options, one recommended, above the message box"></p>

### 4. No proof, no "Done"

Loomr killed the "Done" button. Workers don't declare victory; they hand over receipts — exact command, exit code, and commit SHA. A thread flips to `VERIFIED` strictly when a passing check attests to that exact commit. Crack open any thread to audit the unbroken chain from intent to proof.

<p align="center"><img src="assets/readme-ledger.png" width="900" alt="A verified thread opened to its event chain: intent, dispatched, progress, and evidence with command, exit 0 and commit"></p>

### 5. Outline: capture raw fire without derailing the fleet

Half-formed ideas shouldn't interrupt active workers. Every workspace has its own Markdown scratchpad (`outlines/<repo>.md`) beside the ledger — capture thoughts from the web right rail, your phone, the Herdr panel, or `loomr outline add`:

- **Clarify late:** notes sit untouched until you send or queue them; the Lead checks the actual repo, restates your goal and acceptance, and waits for your nod before spawning a worker.
- **Pull only when there's headroom:** `loomr serve` hands over a queued item strictly when the repo has 0 `BLOCKED` threads, 0 working workers, and an idle Lead.
- **Sent is carved in stone:** delivered items stay in place, struck through as code-owned WORM tombstones — saving the page cannot forge, clear, or rewrite a sent line (you can still delete the row).

---

## Three-minute Quickstart

Three minutes from bare shell to a guarded Lead and a deterministic control plane. Pick your weapon:

### Option A: Make your AI agent install its own control plane

Drop this verbatim into Claude Code, Codex, AGY, or Pi:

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

Once it finishes, run the command it hands back, then open your bridge as in step 4 of [Option B](#option-b-wire-it-up-by-hand).

### Option B: Wire it up by hand

**Install Herdr and `herdr-core` (`hc`) first, then Loomr and its native Herdr mod.** Loomr bundles neither: `hc` keeps agent terminals live and persistent across reconnects, and the Herdr desktop app hosts the native `loomr` mod.

Requirements: macOS or Linux, [Bun](https://bun.sh), and at least one agent CLI — Claude Code (`claude`), AGY (`agy`), Codex (`codex`), or Pi (`pi`). Every single one can lead or work.

**1. Install Herdr, `hc`, and Bun**

- **Herdr desktop app:** grab it from [herdr.dev](https://herdr.dev).
- **`herdr-core` (`hc`):** run the installer below, then confirm `hc --version` answers.
- **[Bun](https://bun.sh):** required to compile the native `loomr` binary.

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

**4. Open your command bridge**

- **Desktop:** switch Herdr to the `loomr` layout.
- **Phone, tablet, or remote machine:** run `loomr serve` and hit `http://127.0.0.1:4200`. Across devices over Tailscale, run `loomr serve --host <tailnet IP>` or put `127.0.0.1` behind `tailscale serve`. Zero login ceremony: your tailnet is the access boundary, and any foreign `Origin` write gets `403`.

Now tell the Lead what you want shipped.

| Tab | What it holds |
| --- | --- |
| **Chat** | Direct 1:1 line to your Lead; text, screenshots, and `/` fuzzy-completed skills |
| **Inbox** | Strictly the decisions and `L2` gates waiting on you; snooze `1d` or `3d` and they resurface |
| **Threads** | Every piece of work, searchable; `Quote` drops any thread straight into the Chat composer |
| **Outline** | Per-workspace scratchpad (`outlines/<repo>.md`); on a phone it opens from the top bar |

<details>
<summary><b>Every byte <code>install.sh</code> touches on your machine (zero hidden magic)</b></summary>

- Compiles `bin/loomr` atomically and symlinks `~/.local/bin/loomr`, plus aliases `loom` and `feed`.
- Links Loomr's layout (`layouts/loomr.json`) and mods (`mods/loomr`, `mods/spec01-panel`) into `~/.config/herdr-app`, and prunes dead links from older installs. Nothing else to clone; `LOOMR_MOD_SRC=<dir> ./install.sh` points at another mod checkout.
- Downloads the SHA256-verified `flockbook-modfeed` chat helper from the [Flockbook release](https://github.com/minchenlee/flockbook/releases/latest) into `~/.config/herdr-app/flockbook/bin` if missing (that single binary only — no Flockbook mod, layout, or theme). Offline? Run `LOOMR_SKIP_MODFEED=1 ./install.sh`; Chat won't read sessions until you rerun `./install.sh` online.
- Runs `loomr guard install`: wires `PreToolUse`, `Stop`, and `SessionStart` hooks into `~/.claude/settings.json`; wires `PreToolUse` hooks into `~/.gemini/config/hooks.json` (AGY) and `~/.codex/hooks.json` (Codex) where present; and writes `~/.pi/agent/extensions/loomr-guard.ts` when Pi is present.
- Links the `loomr` and `lead` skills into `~/.claude/skills` and `~/.agents/skills` when those folders exist.

Idempotent to re-run, and [uninstall](#clean-zero-residue-uninstall) reverses every single line cleanly.

</details>

### Configure your agents & models

Zero vendor lock-in. With no config file, Loomr picks the first installed CLI on `PATH` (Lead order: `agy`, `claude`, `codex`, `pi`; worker order: `claude`, `codex`, `agy`, `pi`). To pin exact engines — or mix frontier models by role and race heterogeneous portfolios — drop one of these into `~/.config/loomr/config.json`:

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

**AGY only**

```json
{
  "lead":   { "agent": "agy" },
  "worker": { "agent": "agy" }
}
```

**Mixed: AGY leads, Claude Code works — with autonomous `auto` portfolio (L0 / L1 / WIP)**

```json
{
  "lead":   { "agent": "agy" },
  "worker": { "agent": "claude", "model": "opus" },
  "auto":   { "wip": 2, "l0": ["claude:opus"], "l1": ["claude:opus", "agy"] }
}
```

`model` is optional — omit it to use the CLI's default. The sole exception is a `claude` worker (or any `claude` slot in `auto.l0` / `auto.l1`), which demands an explicit model.

```sh
loomr config                          # inspect active Lead / worker / decision / auto values & exact sources
loomr config set worker.agent codex   # flip one key without touching the file
```

- **Strict precedence, top down:** `--agent` / `--model` flags → `LOOMR_LEAD_AGENT`, `LOOMR_LEAD_MODEL`, `LOOMR_WORKER_AGENT`, `LOOMR_WORKER_MODEL` → config file (`LOOMR_CONFIG` relocates it) → `PATH`.
- **Models stay welded to their agent:** With the Claude setup above, `loomr lead --agent codex` boots Codex on its own default model — never leaking `opus` across engines.
- **Cross-vendor typos die before launch:** `--agent agy --model claude-opus-5-5-high` fails immediately, naming the right agent before a thread or worktree is ever created. **Pi** routes across every model vendor, so it is never vendor-locked.
- **Optional monotonic decision model:** Off by default. Set `decision.provider` (e.g. `gemini-decision-2`, or `LOOMR_DECISION_PROVIDER`) with its API key to activate the one-way semantic brake in `cli/kernel.js` and `cli/policy.js`, plus optional `decision.light_model` / `decision.heavy_model` routing on `--launch` without `--model`.

---

## Everyday commands

No black-box daemon hoarding state behind proprietary RPCs. Every lever of Loomr's control plane is a composable, Unix-sharp CLI command — driven by your Lead and workers, or fired directly from your own shell.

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
| `loomr ratchet <T> [--files <a,b>] [--repo-dir <d>]` | Run the 2-strike pitfall detector on a thread and print its red-before-green regression brief |
| `loomr auto status\|tick [--repo <r>] [--dry-run]` | Inspect every autonomous goal's energy (`E4`–`E0`) and next action, or advance one tick now |
| `loomr auto hold\|resume <T>` · `auto pause\|unpause --repo <r>` | Park/resume one goal (`--reason "..."`), or freeze/unfreeze a whole repo (also resets the 2-failure Circuit Breaker) |
| `loomr outline [read]` · `outline add <text>\|- [--queue]` | Read or append to `outlines/<repo>.md` (`--queue` arms WIP-gated idle pull) |
| `loomr withdraw <T> [<reason>]` | Permanently retire a thread (appends an immutable fact, never rewrites history) |
| `loomr serve [--host 127.0.0.1] [--port 4200]` | Serve the web/mobile workbench, outline idle pull, and 10 s reconciler loop |

Fire a full manual round trip from your shell:

```sh
loomr post --repo your-repo --title "Fix login redirect" --body "Done when bun test passes" --launch --model opus
loomr ls
loomr show <T>
loomr verify --repo your-repo --head <sha> --cmd "bun test" --exit 0 --retire
```

Hard facts about `loomr lead`:

- **Strictly one Lead per repo:** Start a second while one is live and `loomr lead` refuses, naming the active terminal; pass `--force` only for a deliberate handoff.
- **Real edit denial across all four engines:** `claude` strips `Edit,Write,NotebookEdit`, `agy` denies `write_file(*)`, `pi` excludes `edit,write`, and `codex` runs `--no-daemon` behind its `PreToolUse` guard hook.
- **Rename on the fly:** `loomr lead rename <terminal> --name <label>`, or double-click the Lead in the web rail or Herdr sidebar.
- **Legacy aliases:** `loomr orch` and `LOOMR_ORCH_AGENT` still resolve cleanly.

Run `loomr --help` for the full reference of commands, flags, and environment variables.

---

## Clean, zero-residue uninstall

A control plane that claws into your machine and refuses to leave doesn't belong in your toolchain. `uninstall.sh` undoes `install.sh` line by surgical line — and proves what it will touch before changing a single byte.

```sh
./uninstall.sh --dry-run       # inspect every removal or restore; touches nothing
./uninstall.sh                 # undo install.sh item by item; preserves .state (threads & history)
./uninstall.sh --purge-state   # also wipe .state, bin/, and Herdr data for Loomr's mods
```

It strips **only** what Loomr planted: symlinks pointing into a Loomr checkout (or the linked `loomr` mod), any marked legacy `loomr-flockbook` copy, the `loomr guard` hooks and extension across Claude Code, AGY, Codex, and Pi, its `keys.json` entries, and the `com.local.loomr-serve` launchd service if present. It deletes `flockbook-modfeed` strictly if Loomr installed it and Flockbook itself has not been installed since. **Stock Herdr mods (including Flockbook's own `mods/flockbook`) and every other file on your machine are off-limits.** Anything unrecognized prints `keep` and stays untouched. Your `~/.config/loomr/config.json` stays intact too.

---

## Built on & Credits

Clean foundations, zero hidden debt, full credit where credit is earned:

- **[Herdr](https://herdr.dev) & [`herdr-core` (`hc`)](https://github.com/herdrdev/herdr-core)**: the persistent terminal runtime and desktop host keeping Loomr's live agent sessions and native `loomr` mod alive.
- **[Flockbook](https://github.com/minchenlee/flockbook)** by Minchen Lee (MIT, see [`mods/loomr/LICENSE`](mods/loomr/LICENSE)): the upstream project Loomr's native Herdr mod (`mods/loomr`) is forked from. Chat also reads agent sessions through Flockbook's `flockbook-modfeed` helper, downloaded SHA256-verified from Flockbook's release when missing.
- **[Kubai Icons](https://github.com/kubai087/kubai-icons)** by Kubai087: the line-style UI icon system shared across Loomr's web workbench and native Herdr mod.
- **Loomr** builds the append-only thread ledger (`feed-v2.jsonl`), the stateless level-triggered reconciler (`cli/reconciler.js`), the 200-line independent verification kernel (`cli/kernel.js`), universal repo contracts (`.loomr/contract.json`), atomic DAG pipelines (`loomr apply`), 4-engine Lead and Stop guards (`cli/guard.js`), Tabu + Auto-Ratchet compounding memory (`cli/ratchet.js`), per-workspace WORM Outlines, the web/mobile workbench, and the `scripts/harness.sh` Golden Path contract.

---

Agent protocol, event schema, and state rules: [AGENT.md](AGENT.md).
License: [MIT](LICENSE), Copyright (c) 2026 victorGPT.
