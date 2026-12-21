# Agent rules for loomr

These are the rules the code does not show. For commands and flags, run `loomr --help`. For behavior, read the source in the code map below. The worker loop is in `skills/loomr/SKILL.md`, and the Lead rules are in `skills/lead/SKILL.md`.

## Data invariants

- The feed is one append-only JSONL log, `~/loomr/.state/feed-v2.jsonl` by default. Each line is one event. Never edit, reorder or delete a line.
- Read and write the log only through `loomr` (aliases `loom` and `feed`). A write takes a `flock`, checks the idempotency key and appends. A hand edit skips both checks and can race another writer.
- A body over 1 KB is stored in `blobs/<sha256>` beside the log, and the log line keeps a preview. Read the whole body with `loomr body <event_id>`.
- No event closes a thread. Status is derived from the events, the live terminals in `hc` or `rex`, and the repo's verify results.
- Retirement is an event: `withdraw` or `supersede`. It is final. Post a new thread instead of reviving an old one.
- `evidence.head` is a content address. It is the git commit for code and the SHA-256 of the file for anything else. A thread is verified only when a passing `verify` in its repo names that head.
- Autonomous delivery is ledger facts too. On an `intent`: `tier` (L0, L1 or L2; only a thread that has one is ever touched) and `owns` (the paths its branch may change). A `proof` event binds the kernel's verdict to one branch head. `auto_hold` parks a goal until `auto_resume`. `cli/reconciler.js` keeps no state of its own: each tick folds the log and takes one step.
- An approval is versioned. A `blocked` event may pin `blocked_head` (an awaiting_approval one pins the evidence head by default), and the human reply that clears an awaiting_approval names it in `approval_of` and `approved_head`. A newer question voids the approval. An answer pinned with `--for-event` / `--for-head` (the web page always pins) is refused once the thread asks something else, and the reconciler does not ship a proof whose head differs from the approved one: it asks again and holds the goal.
- A reader ignores a key it does not know, so old logs keep working. Never give an old key a new meaning. For that reason the Lead's stored `role` stays `orchestrator`.
- `FEED_FILE` points every command at another log. Use a copy of the log for trial writes, never the real one.
- The CLI, the web page and the Herdr mods share the pure kernel in `core/`. A change there changes all of them.

## Hard rules

- Code is the single source of truth. Agents emit only facts and artifacts; code alone derives and enforces state, transitions and gates.
- No legacy baggage and no compatibility shims. Build and refactor straight to the target state, with no fallback paths, deprecation wrappers or transitional shims. The append-only log invariants above still hold: old events are never rewritten and stay readable.
- The product code (`core/`, `cli/`, `web/src/`, `mods/`) has no import cycle, static or dynamic (`tests/acyclic.test.js`). When a module needs one above it, split the module; a lazy `import()` does not break a cycle.
- `core/` is the pure kernel (`tests/purity.test.js`): it imports only `core/`, and never touches the file system, processes, the network, the environment, timers, the DOM, the clock or chance. A caller passes `now` or `rand` in. Effects live in the shells: `cli/`, `web/src/`, `mods/`.
- The layers point down only (`tests/layers.test.js`): `cli/` and `web/src/` never import `mods/`; logic two shells share moves into `core/`, with no re-export shell left behind. A mod imports only its own folder, because Herdr loads nothing outside it: it reads the kernel as `./core/<f>.js`, the copy `install.sh` makes of `core/<f>.js` (gitignored, like `kit/`). A top-level helper is written once: no two product files define the same name with the same body.
- A comment in the JavaScript of `core/`, `cli/`, `web/src/`, `mods/` and `tests/` must name a URL (`https://...`); any other comment is refused by `tests/comments.test.js`.
- `biome.json` is the static lint gate: `check` runs the pinned `./node_modules/.bin/biome lint` before the build and the suites, with only the correctness, suspicious and security rules. Fix what it finds; a rule that misfires on this code is turned off in `biome.json`, never silenced by an inline ignore comment.
- `./scripts/harness.sh check` is the only acceptance path, and `./scripts/harness.sh ship` is the only release path. Do not assemble a substitute.
- Commit before you run `check`, and do not edit files while it runs. A run that changes the checkout is RED.
- When the harness contract drifts, change `scripts/harness.sh` and `tests/harness.test.js` in one commit. Never bypass the harness.
- After a change under `web/`, run `cd web && bun run build` and commit `web/dist/index.html`. `cli/serve.js` embeds that file, and `check` fails a stale copy.
- During development, do not write to installed state: the real feed under `~/loomr/.state`, `~/.claude/settings.json`, `~/.local/bin`, the Herdr mod folder or the launchd service `com.local.loomr-serve`. Only `install.sh`, `uninstall.sh` and `harness.sh ship` touch them. Tests use temp dirs and `FEED_FILE`.
- One clone is the whole install. `install.sh` links the binary, the skills, the Herdr mods and the guard hooks. `uninstall.sh` removes only what points into a loomr checkout.
- `loomr serve` ticks the autonomous goals of the log it reads, and a tick can launch workers and merge into `main`. Before you serve a copy of the real log, run `loomr auto pause --repo <r>` on that copy for every repo `loomr auto status` lists.
- A ship that `serve` starts runs in its own session (`handoffShip`), because shipping Loomr restarts `serve`. Do not move it back into the `serve` process.
- `loomr serve` has no login. The tailnet is the access boundary. Keep the host check (an IP, `localhost`, a bare MagicDNS name or `*.ts.net`) and the 403 for a foreign `Origin` on every write.
- A guarded Lead does not edit code. The guard hook refuses the edit, so dispatch a worker.
- A message that one agent sends another with `hc send` starts with `<hc>` or `<loomr>`, or passes `--from`. The guard refuses a bare one.
- `skills/`, `cli/`, `mods/`, `web/src`, `web/index.html`, `AGENT.md` and `README.md` stay in English (`tests/public-surface.test.js`). Chinese goes in `README.zh-CN.md`.
- `mods/loomr` is built on [Flockbook](https://github.com/minchenlee/flockbook) under its MIT license (`mods/loomr/LICENSE`). Keep that credit.

## Code map

| Path | Holds |
| --- | --- |
| `cli/ledger.js` | The ledger leaf: event schema, log I/O (`flock`, idempotency, blobs), thread fold and status rules. Imports no other `cli/` module |
| `cli/main.js` | The entry, and the one module that loads both the router and the server: `serve` starts `cli/serve.js`, every other command goes to `cli/feed.js`. Nothing imports it |
| `cli/commands.js` | The domain operations the CLI and the server share, structured in and out with no argv: `executeReply` (validation, rework gate, stale approval, idempotent write, the worker or Lead notice and the watchdog), `executeBrief`, `liveTerminals`. Imports neither adapter |
| `cli/feed.js` | CLI adapter: argv, routing and the `ls` and `show` views; `reply` and `brief` parse their flags and call `cli/commands.js`. Only `cli/main.js` imports it (`tests/layers.test.js`) |
| `cli/runtime.js` | `hc` and `rex` adapter: live terminals and send |
| `cli/launch.js`, `cli/retire.js` | `dispatch --launch` (worktree, worker start, first prompt) and its inverse |
| `cli/guard.js`, `cli/registry.js` | Hooks for Claude, AGY and Codex: Lead edit guard, `hc send` envelope, stop and brief; the Lead marker registry they read |
| `cli/store.js` | One small JSON file per key beside the log, with a per-key lock: lead cursors, watchdog arms, the Stop gate's breaker |
| `cli/terminals.js` | The live terminals as `hc` lists them, the repo each one is filed under, and the live Leads among them |
| `cli/orch.js`, `cli/orch-bridge.js`, `cli/config.js` | `loomr lead`, the bridge to a live Lead, agent and model choice |
| `cli/serve.js`, `cli/chat.js`, `cli/notify-queue.js` | `loomr serve` HTTP API and SSE (an HTTP adapter over `cli/commands.js`, never over `cli/feed.js`), the web Chat process, queued Lead notices |
| `core/bot-contract.js`, `core/bot-contract.lock.json`, `cli/bot.js` | The external bot contract: five verbs (inbox, card, answer, propose, events), the closed catalog of eleven error codes and the MCP and OpenAPI exports, all from one SPEC; the lock pins the export's hash, so a SPEC change bumps it in the same commit. `cli/bot.js` is its one engine, over `cli/ledger.js` only, mounted by `serve` at `/v1` (bearer token, apart from `/api`) as HTTP, MCP JSON-RPC and SSE. A bot writes as role `bot` and never approves: its approval is a relay ticket the human confirms in the Inbox. A bot talks to the Lead only: its answer notifies the repo's Lead and never reaches a worker's terminal. The roster is the config's `bots` (token sha256 and repos only). `tests/bot-contract.test.js` and `tests/bot-redteam.test.js` hold it |
| `core/bot-spike.js`, `cli/bot.js` (webhook) | A bot's outbound webhook: `loomr bot webhook set`, `clear` and `test`, pushed by `serve` once a second (`webhookTick`). Model B: an edge-triggered diff of the bot's attention set (the same `attentionOf` its `inbox` reads) plus what the Lead addressed to it (`loomr reply --to-bot`, an event with `to_bot`: `leadMessagesOf`, pushed as `lead_message` and never listed in the inbox), armed only by an in-scope write someone else made and merged over a window (10 s by default); only a 2xx delivers, a retryable failure backs off 5 s to 300 s, the spike_id is the Idempotency-Key. The secret lives in a 0600 file under `bot-webhooks/` beside the config, never in the config; wider modes are refused. Delivery state is `bot-webhook-state/` beside the log. `tests/bot-webhook.test.js` holds it: the seven invariants, a 2000-round DST and a red team against a real local peer |
| `core/` | The pure kernel: `view.js` (thread, card and panel rules), `herd.js` (the Herdr sidebar and chat rules), `agylog.js`, `outline.js` (outline tree, history), `slash.js`, `search.js`, `manifold.js`, `contract.js`, `policy.js`, `ratchet.js`, `bot-contract.js`. No I/O, no clock |
| `cli/contract.js`, `core/contract.js`, `.loomr/contract.json` | The per-repo contract is the SSOT for critical paths and the check, deliver and probe commands, read from `main`; `loomr init` writes it. `core/contract.js` holds CRITICAL and the pure parse |
| `cli/apply.js` | `loomr apply`: an approved multi-step plan posted as autonomous goals, all or none |
| `cli/prompts.js` | The web page's named prompts, one library beside the log |
| `cli/outline.js` | One outline per workspace, `outlines/<repo>.md`: read, add, queue |
| `cli/policy.js`, `core/policy.js`, `cli/decide.js` | Ship tier (docs, standard, critical) from the changed paths; the optional decision model |
| `cli/kernel.js` | Autonomous merge verdict, the minimal TCB: critical paths, OWNS, weakened tests, optional decision-model brake. Reads only git and the declared scope |
| `cli/cache.js` | Content-addressed receipts of passed actions and the closures they read: the harness skips a browser smoke that already passed, the reconciler batches changes that commute |
| `cli/reconciler.js` | `loomr auto` and the `serve` auto loop: projection, pure planner, one step per tick. A branch behind `main` is judged on its `git merge-tree` merge with `main`, made in a private `--shared` clone that is removed after (`integrate`); only a textual conflict is a `rebase` bounce. A red check runs once more on the same tree. The proof records `main`, `integrated` and `flaky_retry` |
| `core/version.js`, `cli/update.js` | The version: `package.json` is its one source, imported by `cli/update.js` (so `bun build --compile` embeds it). `core/version.js` holds the pure semver compare and the upgrade command; `cli/update.js` the GitHub latest-release check (24 h cache `update-check.json` beside the log via `cli/store.js`, 2.5 s timeout, silent on any failure, off under `LOOMR_NO_UPDATE_CHECK=1` and under `bun test` unless a fetch is injected), `loomr --version` (cache only) and `loomr update`. `serve` refreshes it hourly in the background and puts `update` on `/api/state`; `web/src/update.jsx` shows it |
| `cli/ratchet.js`, `core/ratchet.js` | 2-strike detector behind `ratchet` and `verify` (its rules pure in `core/`), and its red-before-green worker brief |
| `web/` | The served page. `bun run build` writes `web/dist/index.html`; `bun run smoke` drives it in a browser |
| `mods/loomr`, `mods/spec01-*` | Herdr mods; each holds the kernel as its own `./core/`, copied by `install.sh` |
| `install.sh`, `uninstall.sh`, `cli/uninstall.js` | Install and its item-by-item undo |
| `scripts/harness.sh`, `scripts/e2e.js`, `scripts/bench.js` | Check and ship, the end-to-end loop, the benchmark |
| `tests/` | `bun test`; `tests/loomr` covers the native mod |
