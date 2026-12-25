#!/usr/bin/env bash
# Loomr acceptance and close-out harness. Fast path: every contract holds, one short GREEN summary (<= 1 KB, stdout).
# Slow path: the first broken contract stops the run with a RED diagnosis (<= 2 KB, stderr) naming the stage, the breach
# and the log to open. On drift, stop the line: change the contract here and in tests/harness.test.js in one commit.
#   check  read-only: builds go to a temp dir, and a run that changes the checkout is RED. GREEN names the commit it holds for.
#          A clean tree that already passed is GREEN from its receipt (cli/cache.js). Any other run is the only check on this
#          machine while it lasts: it waits its turn, looks for the receipt again, then runs everything and files one.
#   ship   main checkout only: policy -> [merge] -> gate -> install.sh -> restart -> live GET -> [retire] -> [push].
#          The merge is made and gated in a worktree of its own, and main moves to that very commit only once it is green.
#          policy is cli/policy.js as main has it before the merge, so a branch cannot reclassify itself. Its tier picks
#          the gate: docs runs the fast gate, standard and critical the full check. Its review line says whether the commit
#          must have passed a review (loomr reviewed): critical, high-risk and large changes must. Critical also needs a
#          human's approval on the web page (loomr approved).
# The whole script is parsed before main runs, so a merge that rewrites this file cannot change a run in progress.
set -uo pipefail

usage() {
  cat <<'EOF'
usage: harness.sh check
       harness.sh ship [--merge <branch>] [--retire] [--head <sha>] [--push] [--message <text>]
  --merge    move main to the merge with <branch> once that commit passed the gate; until then main stays as it is. A clean
             <branch> checked out here is left for main first, unless it changes scripts/harness.sh, cli/policy.js or cli/main.js
  --retire   loomr verify --retire once live, then remove the merged worktree, then its branch
  --head     the evidence head to verify (default: tip of --merge, else HEAD)
  --push     publish main's tree as one commit on origin/main as LOOMR_PUSH_USER, then restore the gh account
  --message  that commit's message (default: HEAD's)
A critical, high-risk or large change (core/policy.js) ships only as a commit that passed a review by someone other than its author,
and a critical one only as the very commit a human approved on the web page too. Without either, ship exits 2, leaves main alone and prints the
command that asks for it; nothing waits, so run ship again after the answer.
env: LOOMR_NO_CACHE=1 runs everything even if it passed on the same inputs; the receipts are in LOOMR_CACHE_DIR
     LOOMR_CHECK_WAIT (default 1800) is how many seconds to wait for another check on this machine; LOOMR_CHECK_LOCK is its lock
     LOOMR_SMOKE_JOBS is passed on to the browser smoke
     LOOMR_LOG_BASE (default TMPDIR, else /tmp) LOOMR_ROOT LOOMR_LIVE_URL LOOMR_LIVE_WAIT LOOMR_SERVICE LOOMR_REPO LOOMR_PUSH_URL LOOMR_PUSH_USER LOOMR_LAUNCHCTL
EOF
}

# --- diagnosis -------------------------------------------------------------------------------------------------------
NEXT='next: fix the breach; if the contract drifted, stop the line and fix scripts/harness.sh and tests/harness.test.js in one commit, then rerun. Do not bypass it.'
KEY='\(fail\)|^FAIL | lint/[a-zA-Z]+/|^fatal:|^refuse|^ *\[plugin [^]]*\] /|error:|Error:|CONFLICT|not found|rejected|denied|Expected|Received'
PASSED='^[0-9]+:(\(pass\)|PASS )'

utf8() { iconv -c -f UTF-8 -t UTF-8 2>/dev/null; true; }
excerpt() { # <log>: a short log whole; a long one as its key lines (numbered) and its tail
  local plain="$WORK/plain"
  sed $'s/\x1b\\[[0-9;]*[A-Za-z]//g' "$1" > "$plain"
  if [ "$(wc -c < "$plain")" -le 1100 ]; then cat "$plain"; return; fi
  echo "-- key lines"
  grep -nE "$KEY" "$plain" | grep -vE "$PASSED" | cut -c1-200 | head -c 650 | utf8
  echo; echo "-- tail"
  tail -c 450 "$plain" | utf8
}

fail() { # <breach> [log] [exit code]; $NEXT is the advice line
  {
    echo "RED $MODE · stage: $STAGE"
    printf 'breach: %s' "$1" | head -c 419 | utf8; echo
    if [ -n "${2:-}" ] && [ -s "$2" ]; then excerpt "$2"; echo; echo "log: $2"; fi
    [ "$STAGE" = arguments ] || echo "$NEXT"
  } >&2
  exit "${3:-1}"
}

run() { # <breach> <command...>: output goes to the stage's log, a non-zero exit breaks the contract
  local breach=$1 code; shift
  LOG="$LOGS/$STAGE.log"
  "$@" >> "$LOG" 2>&1 < /dev/null
  code=$?
  [ "$code" -eq 0 ] || fail "$breach (exit $code)" "$LOG"
}

note() { SUMMARY+="$(printf '%-8s %s' "$STAGE" "$1")"$'\n'; }
sha1() { shasum -a 1 "$1" | cut -d' ' -f1; }
need() { local c; for c in "$@"; do command -v "$c" > /dev/null || fail "missing dependency: $c is not on PATH" "" 2; done; }
# Hooks and fsmonitor off: a merged branch, or anything else that wrote .git, must not run code in the main checkout.
git_() { git -C "$ROOT" -c core.hooksPath=/dev/null -c core.fsmonitor=false -c status.showUntrackedFiles=normal "$@"; }

# Every run leaves its log directory to be read, so only the newest 10 of a log base are kept, this run's among them. One with a
# work directory is still in use, perhaps by a ship whose candidate is in it; a day later its run was killed.
rotate_logs() {
  local d kept=1
  ls -1dt "${LOGS%/*}"/loomr-harness.* 2> /dev/null | while IFS= read -r d; do
    [ "$d" != "$LOGS" ] && [ -d "$d" ] || continue
    [ ! -d "$d/work" ] || [ -z "$(find "$d" -maxdepth 0 -mtime -1)" ] || continue
    kept=$((kept + 1))
    [ "$kept" -le 10 ] || rm -rf "$d"
  done
}

# --- undo, on every exit -----------------------------------------------------------------------------------------------
gh_user() { gh config get -h github.com user 2> /dev/null; }
restore_gh() {
  [ -n "$GH_ORIG" ] || return 0
  local want=$GH_ORIG
  [ "$(gh_user)" = "$want" ] || gh auth switch -h github.com -u "$want" > /dev/null 2>&1
  [ "$(gh_user)" = "$want" ] || return 1
  GH_ORIG=''
}

finish() {
  local code=$?
  trap - EXIT; trap '' HUP INT TERM
  if [ -n "$GH_ORIG" ]; then
    if restore_gh; then echo "restored: gh account" >&2
    else echo "NOT RESTORED: run gh auth switch -h github.com -u $GH_ORIG" >&2; [ "$code" -ne 0 ] || code=1; fi
  fi
  ROOT=$MAIN_ROOT
  drop_candidate
  if [ -n "$LEFT" ] && [ -z "$MERGED" ]; then
    # Whoever switched or edited this checkout meanwhile keeps it as it is.
    if ! on_main; then echo "NOT RESTORED: $ROOT is no longer a clean checkout of main; once it is free, run git -C $ROOT checkout $LEFT" >&2; [ "$code" -ne 0 ] || code=1
    elif git_ checkout -q "$LEFT" 2> /dev/null; then echo "restored: $LEFT is checked out again" >&2
    else echo "NOT RESTORED: run git -C $ROOT checkout $LEFT" >&2; [ "$code" -ne 0 ] || code=1; fi
  fi
  [ -z "$LOCK" ] || rm -rf "$LOCK"
  lane_unlock
  [ -z "$WORK" ] || rm -rf "$WORK"
  exit "$code"
}

# --- check -----------------------------------------------------------------------------------------------------------
# A live agent session exports its own feed and terminal; the suites must never see them.
sealed() {
  local v drop=()
  for v in $(compgen -e | grep -E '^(FEED_|HC_|LOOM_|LOOMR_)'); do drop+=(-u "$v"); done
  (cd "$ROOT" && env ${drop[@]+"${drop[@]}"} "$@")
}
# Subshells: run calls these in this shell, which must not stay in a candidate that ship is about to remove.
install_in() (cd "$1" && bun install --frozen-lockfile)
build_to() (cd "$ROOT/web" && bun run build --outDir "$1" --emptyOutDir)

# What a verdict is about: the commit, the uncommitted paths and their content.
tree_state() { git_ rev-parse HEAD && git_ status --porcelain && git_ diff --binary HEAD | shasum -a 1; }

contract() {
  local p
  STAGE=contract
  need bun shasum git
  for p in install.sh package.json bun.lock biome.json web/package.json web/bun.lock web/smoke.js web/dist/index.html tests/public-surface.test.js; do
    [ -f "$ROOT/$p" ] || fail "missing required path: $ROOT/$p" "" 2
  done
  tree_state > "$WORK/before" 2> "$LOGS/contract.log" || fail "not a git checkout with a commit: $ROOT" "$LOGS/contract.log" 2
}

suites() { # <bun test args...>: the run must report passes and 0 fail
  run "bun test --timeout 30000 failed" sealed bun test --timeout 30000 "$@"
  { grep -Eq '^ *[1-9][0-9]* pass' "$LOG" && grep -Eq '^ *0 fail' "$LOG"; } || fail "bun test exited 0 without reporting passes and 0 fail" "$LOG"
  SUITE_PASS=$(grep -E '^ *[0-9]+ (pass|skip|fail)' "$LOG" | tr -s ' \n' ' ' | sed 's/^ //; s/ $//')
  note "$SUITE_PASS"
}

unchanged() {
  local p
  STAGE=tree
  tree_state > "$WORK/after" 2>&1
  diff "$WORK/before" "$WORK/after" > "$LOGS/tree.log" || fail "the checkout changed during the run, so the result holds for no commit" "$LOGS/tree.log"
  p=$(git_ status --porcelain | wc -l | tr -d ' ')
  if [ "$p" = 0 ]; then note "$(git_ rev-parse HEAD) clean"; else note "$(git_ rev-parse HEAD) + $p uncommitted path(s): not evidence for that commit"; fi
}

# What passed on these inputs has passed on them for ever, so its receipt stands in for the run. The key covers HEAD, so a dirty
# tree has none, and the inputs git does not hold: bun, the system and the browser. Any doubt is a live run. The receipts are
# read and written by the cli/cache.js beside this script's own checkout, never by a candidate's.
cache() { bun "$MAIN_ROOT/cli/cache.js" "$@" 2>> "$LOG"; }
pass_key() { # <action>
  local dirty
  [ -z "${LOOMR_NO_CACHE:-}" ] && dirty=$(git_ status --porcelain 2>> "$LOG") && [ -z "$dirty" ] || return 0
  cache key "$1" --repo-dir "$ROOT" --extra "$(bun --version)" --extra "$(uname -msr)" \
    --extra "${SMOKE_ENGINE:-}" --extra "${CHROME_PATH:-}" --extra "${WEBKIT_PATH:-}" \
    --extra "$(ls "${HOME:-}/Library/Caches/ms-playwright" "${HOME:-}/.cache/ms-playwright" 2> /dev/null)"
}
passed() { # <action> <key>: notes its receipt and leaves what it says in PASS, fails without one
  [ -n "$2" ] && PASS=$(cache get "$CACHE_DIR" "$1" "$2") && [ -n "$PASS" ] || return
  note "cached ${2:0:12} ($PASS)"
}
file_pass() { # <action> <key> <summary>: only after unchanged, as a pass on a tree that moved under it is no pass of HEAD
  [ -z "$2" ] || cache put "$CACHE_DIR" "$@" || note "$1 receipt not filed: see cache.log"
}

# One check at a time on this machine, whichever worktree asks: two at once starve each other into timeouts. A sandboxed worker has
# a TMPDIR of its own, so the lock is in the user's temp dir, which they all share. The owner is a pid and its start time, so a pid
# used again is not taken for it.
born() { LC_ALL=C TZ=UTC ps -o lstart= -p "$1" 2> /dev/null; }
lane_owner() { cat "$LANE/owner" 2> /dev/null; }
lane_take() { mkdir "$LANE" 2> /dev/null && (set -C; echo "$1" > "$LANE/owner") 2> /dev/null; }
# Only one waiter reaps a lock, and it looks again once it is the one: the lock may be a new one by then.
lane_reap() { # <the owner it saw>: fails when another waiter is at it
  mkdir "$LANE/reap" 2> /dev/null || return
  if [ "$(lane_owner)" = "$1" ]; then rm -rf "$LANE"; else rmdir "$LANE/reap" 2> /dev/null; fi
}
lane_lock() {
  local me owner pid blank=0 end=$((SECONDS + ${LOOMR_CHECK_WAIT:-1800}))
  STAGE=lane
  me=$(born $$)
  [ -n "$me" ] || fail "ps does not show this run, so it cannot own the check lock" "" 2
  LANE=$(getconf DARWIN_USER_TEMP_DIR 2> /dev/null) || LANE=/tmp
  LANE=${LOOMR_CHECK_LOCK:-${LANE%/}/loomr-check.lock}
  until lane_take "$$ $me"; do
    owner=$(lane_owner) pid=${owner%% *}
    if [ -n "$owner" ]; then
      blank=0
      [ "$owner" = "$pid $(born "$pid")" ] || ! lane_reap "$owner" || continue
    else # taken and not yet signed, or its taker died in between
      blank=$((blank + 1))
      [ "$blank" -lt 6 ] || lane_reap ''
      [ "$blank" -lt 12 ] || fail "cannot take the check lock $LANE" "" 2
    fi
    [ "$SECONDS" -lt "$end" ] || fail "another check still runs (pid ${pid:-unknown}, $LANE)" "" 2
    sleep 1
  done
  LANE_HELD=1
}
lane_unlock() { [ -z "$LANE_HELD" ] || rm -rf "$LANE"; LANE_HELD=''; }

# Leaves SMOKE_KEY and SMOKE_PASS set when there is a pass to file.
smoke() {
  STAGE=smoke LOG="$LOGS/smoke.log"
  SMOKE_KEY=$(pass_key web-smoke)
  if passed web-smoke "$SMOKE_KEY"; then SMOKE_PASS=$PASS SMOKE_KEY=''; return; fi
  run "bun web/smoke.js failed" sealed ${LOOMR_SMOKE_JOBS:+env "LOOMR_SMOKE_JOBS=$LOOMR_SMOKE_JOBS"} bun web/smoke.js
  SMOKE_PASS=$(grep -Eo '[1-9][0-9]*/[0-9]+ checks passed' "$LOG" | tail -1)
  [ -n "$SMOKE_PASS" ] || fail "smoke exited 0 without reporting its checks" "$LOG"
  note "$SMOKE_PASS"
}

# The static gate: biome.json enables only the correctness, suspicious and security rules, so a finding is a defect to fix.
lint() {
  STAGE=lint
  run "biome lint failed" sealed "$ROOT/node_modules/.bin/biome" lint --error-on-warnings --colors=off
  note "$(grep -Eo 'Checked [0-9]+ files? in [0-9.]+[a-zµ]*s' "$LOG" | tail -1)"
}

# The receipt is looked for twice: whoever waited for the lane may have waited for a check of this very tree.
check() {
  contract
  STAGE=check LOG="$LOGS/cache.log"
  CHECK_KEY=$(pass_key full-check)
  ! checked || return 0
  lane_lock
  STAGE=check
  checked || full_check
  lane_unlock
}
checked() { passed full-check "$CHECK_KEY" && unchanged; }

# Deps, the lint gate, two builds against the committed page, every suite, the browser smoke, an unchanged checkout, the receipts.
full_check() {
  local a b dist="$ROOT/web/dist/index.html"

  STAGE=deps
  run "bun install --frozen-lockfile failed at the root" install_in "$ROOT"
  run "bun install --frozen-lockfile failed in web" install_in "$ROOT/web"

  lint

  STAGE=build
  run "first bun run build failed" build_to "$WORK/a"
  run "second bun run build failed" build_to "$WORK/b"
  [ -s "$WORK/a/index.html" ] && [ -s "$WORK/b/index.html" ] || fail "bun run build left no index.html" "$LOG"
  a=$(sha1 "$WORK/a/index.html"); b=$(sha1 "$WORK/b/index.html")
  [ "$a" = "$b" ] || fail "build is not deterministic: index.html sha1 $a then $b" "$LOG"
  [ "$a" = "$(sha1 "$dist")" ] || fail "web/dist/index.html is stale: sha1 $(sha1 "$dist"), the sources build $a; run bun run build in web and commit it" "$LOG"
  note "2 builds and web/dist/index.html agree, sha1 $a"

  STAGE='test'
  suites --parallel=8

  smoke
  unchanged
  STAGE=cache LOG="$LOGS/cache.log"
  file_pass web-smoke "$SMOKE_KEY" "$SMOKE_PASS"
  file_pass full-check "$CHECK_KEY" "$SUITE_PASS, $SMOKE_PASS"
}

# The docs gate: a docs-only change cannot touch the page, the code or its tests, so no build, full suite or smoke.
fast_check() {
  contract
  STAGE='test'
  suites tests/public-surface.test.js
  unchanged
}

# --- ship -----------------------------------------------------------------------------------------------------------
worktree_of() { git_ worktree list --porcelain | awk -v b="branch refs/heads/$1" '/^worktree /{w=substr($0,10)} $0==b{print w}'; }

# A branch already shipped and deleted: HEAD's reflog names its merge, and that merge is still in HEAD. A human approved the
# branch's own tip, so while HEAD is that merge, TIP is the parent it brought in (HEAD itself when the tip was fast-forwarded to).
already_shipped() {
  local sha how
  read -r sha how < <(git_ reflog --format='%H %gs' HEAD | awk -v m="merge $1:" 'index($0, m)==42 && !s {s=$0} END {print s}')
  [ -n "$sha" ] && git_ merge-base --is-ancestor "$sha" HEAD || return 1
  case "$sha $how" in *" merge $1: Fast-forward") ;; "$TIP "*) TIP=$(git_ rev-parse -q --verify "$sha^2") ;; esac
}

preflight() {
  local common wt head at
  STAGE=preflight
  need git bun curl shasum "$LAUNCHCTL"
  common=$(git_ rev-parse --path-format=absolute --git-common-dir 2> /dev/null) || fail "not a git checkout: $ROOT" "" 2
  [ "$(git_ rev-parse --path-format=absolute --git-dir)" = "$common" ] || fail "ship runs from the main checkout, not the worktree $ROOT: install.sh would link it" "" 2
  mkdir "$common/harness-ship.lock" 2> /dev/null || {
    kill -0 "$(cat "$common/harness-ship.lock/pid" 2> /dev/null)" 2> /dev/null && fail "another ship is running (pid $(cat "$common/harness-ship.lock/pid"))" "" 2
    mkdir -p "$common/harness-ship.lock"
  }
  LOCK="$common/harness-ship.lock"; echo $$ > "$LOCK/pid"
  at=$(git_ symbolic-ref -q --short HEAD)
  [ "$at" = main ] || { [ -n "$BRANCH" ] && [ "$at" = "$BRANCH" ]; } || fail "ship needs main checked out in $ROOT" "" 2
  git_ status --porcelain > "$LOGS/preflight.log" 2>&1 || fail "git status failed in $ROOT" "$LOGS/preflight.log" 2
  [ ! -s "$LOGS/preflight.log" ] || fail "uncommitted changes in $ROOT" "$LOGS/preflight.log" 2
  # A direct worker leaves its branch checked out here. The script that is running came from that branch, so it may only go on
  # when the branch leaves the gate itself alone; otherwise main's own copy has to be the one that starts.
  if [ "$at" != main ]; then
    git_ diff --quiet refs/heads/main "refs/heads/$BRANCH" -- scripts/harness.sh cli/policy.js cli/main.js || fail "$BRANCH is checked out in $ROOT and differs from main in the ship gate itself: run git -C $ROOT checkout main, then ship again" "" 2
    run "git checkout main failed" git_ checkout -q main
    LEFT=$BRANCH
  fi
  # Pinned here: loomr verify takes a sha only, and a name such as HEAD would mean another commit once the merge moved it.
  if [ -n "$HEAD_SHA" ]; then
    head=$(git_ rev-parse -q --verify "$HEAD_SHA^{commit}") || fail "unknown --head: $HEAD_SHA" "" 2
    HEAD_SHA=$head
  fi
  if [ -n "$RETIRE" ]; then need loomr; fi
  if [ -n "$PUSH" ]; then
    need gh; unset GH_TOKEN GITHUB_TOKEN
    [ "$(git_ remote get-url --push origin 2> /dev/null)" = "$PUSH_URL" ] || fail "origin is not $PUSH_URL" "" 2
    [ -n "$(gh_user)" ] || fail "gh reports no active github.com account to restore" "" 2
    gh auth token -h github.com -u "$PUSH_USER" > /dev/null 2>&1 || fail "gh is not logged in as $PUSH_USER" "" 2
  fi
  TIP=$(git_ rev-parse HEAD)
  [ -n "$BRANCH" ] || return 0
  [ "$BRANCH" != main ] || fail "--merge main into itself" "" 2
  if ! git_ rev-parse -q --verify "refs/heads/$BRANCH" > /dev/null; then
    already_shipped "$BRANCH" || fail "unknown branch: $BRANCH" "" 2
    note "$BRANCH was already shipped"; BRANCH=''
    return 0
  fi
  TIP=$(git_ rev-parse "refs/heads/$BRANCH^{commit}")
  wt=$(worktree_of "$BRANCH")
  if [ -n "$wt" ] && [ -d "$wt" ]; then
    git -C "$wt" -c core.hooksPath=/dev/null -c core.fsmonitor=false -c status.showUntrackedFiles=normal status --porcelain > "$LOGS/preflight.log" 2>&1
    [ ! -s "$LOGS/preflight.log" ] || fail "uncommitted changes in the worktree of $BRANCH: $wt" "$LOGS/preflight.log" 2
  fi
}

# main's own cli/main.js asks the ledger about TIP, so a branch cannot answer for itself. The answer comes in its own time, so
# this never waits: it names the command that asks for it, and ship is run again. LOG keeps the answer.
from_ledger() { # <marker of a no> <what the ledger did not say> <what to add to the no> <question...>
  local marker=$1 unsaid=$2 more=$3; shift 3
  LOG="$LOGS/$1.log"
  (cd "$ROOT" && bun "$ROOT/cli/main.js" "$@") > "$LOG" 2>&1 < /dev/null && return
  grep -q "^$marker: " "$LOG" || fail "the ledger did not say whether $unsaid" "$LOG"
  NEXT="$(grep '^next: ' "$LOG")"$'\n''then: run the same ship again.'
  fail "$(head -n 1 "$LOG")$more" "" 2
}
review() { from_ledger review_missing "${TIP:0:7} passed a review" '' reviewed --head "$TIP"; }
approval() { # <why>
  from_ledger approval_missing "a human approved ${TIP:0:7}" ". critical change: $1" approved --head "$TIP" --summary "Ship ${BRANCH:-main} at ${TIP:0:7}? $1"
}

# Before the merge, by main's own cli/policy.js: a branch cannot reclassify itself. With no --merge, the change is HEAD's
# own commit (all of it on a root commit). Sets TIER; a change it wants reviewed goes on only with a passing review of TIP, and a critical tier
# with a human's approval of it as well. The review comes first, so a human is asked about reviewed work only.
classify() { (cd "$ROOT" && bun "$ROOT/cli/policy.js" "$@"); }
policy() {
  local base head why ask seen=''
  STAGE=policy
  if [ -n "$BRANCH" ]; then base=HEAD head=$TIP
  else base=$(git_ rev-parse -q --verify 'HEAD~1^{commit}' || git_ hash-object -t tree /dev/null) head=HEAD; fi
  run "cli/policy.js could not classify the change" classify --base "$base" --head "$head"
  TIER=$(sed -n 's/^tier //p' "$LOG") ask=$(sed -n 's/^review //p' "$LOG")
  case "$TIER $ask" in 'docs skip' | 'standard skip' | 'standard required' | 'critical required') ;; *) fail "cli/policy.js named no tier and review (got: $TIER $ask)" "$LOG" ;; esac
  why=$(sed -n 's/^reason //p' "$LOG" | paste -sd ';' - | sed 's/;/; /g')
  if [ "$ask" = required ]; then review; seen="; $(cat "$LOG")"; fi
  if [ "$TIER" = critical ]; then approval "$why"; seen+="; $(cat "$LOG")"; fi
  note "$TIER, review $ask: $why$seen"
}

# TIP, not the branch: a commit that landed on it since policy ran was never classified or approved. ROOT is the candidate from here
# until main takes it, so a conflict or a red gate leaves main as it was.
candidate() {
  STAGE=merge
  [ -n "$HEAD_SHA" ] || HEAD_SHA=$TIP
  CAND="$WORK/cand"
  run "git worktree add failed" git_ worktree add -q --detach "$CAND" HEAD
  ROOT=$(cd "$CAND" && pwd -P)
  run "git merge $BRANCH failed" git_ merge --ff -m "Merge branch '$BRANCH'" "$TIP"
}
# From here on this shell is in main's checkout, whatever directory it was in: install.sh needs one that exists.
drop_candidate() {
  [ -n "$CAND" ] || return 0
  cd "$MAIN_ROOT"
  git_ worktree remove --force "$CAND" > /dev/null 2>&1
  CAND=''
}
# The gate saw only the candidate, and may have run for long: main's own checkout is what install.sh builds from.
on_main() { local dirty; [ "$(git_ symbolic-ref -q HEAD)" = refs/heads/main ] && dirty=$(git_ status --porcelain 2> /dev/null) && [ -z "$dirty" ]; }
# The reflog names the branch, for already_shipped, and tells a merge commit from the branch's own tip.
move_main() { (export GIT_REFLOG_ACTION="merge $BRANCH$([ "$1" = "$TIP" ] || echo ': merged')"; git_ merge --ff-only "$1"); }
advance() {
  local new
  new=$(git_ rev-parse HEAD)
  STAGE=main ROOT=$MAIN_ROOT
  on_main || fail "$ROOT is no longer a clean checkout of main"
  run "main cannot fast-forward to ${new:0:7}, the commit that passed: it moved meanwhile" move_main "$new"
  # --ff-only also succeeds, and moves nothing, when main already went past it.
  [ "$(git_ rev-parse refs/heads/main)" = "$new" ] || fail "main is not ${new:0:7}, the commit that passed: it moved meanwhile"
  MERGED=1
  drop_candidate
  note "$BRANCH into main at $(git_ rev-parse --short HEAD)"
}

# GET and compare bytes: serve answers HEAD / with 404, and a 200 alone may be an old page. The page it wants is main's.
live() {
  local want code='' got='' deadline=$((SECONDS + LIVE_WAIT))
  STAGE=live
  git_ cat-file blob refs/heads/main:web/dist/index.html > "$WORK/main.html" 2> "$LOGS/live.log" || fail "main holds no web/dist/index.html" "$LOGS/live.log"
  want=$(sha1 "$WORK/main.html")
  while :; do
    rm -f "$WORK/live.html"
    code=$(curl -sS --noproxy '*' --max-time 5 -o "$WORK/live.html" -w '%{http_code}' "$LIVE_URL" 2>> "$LOGS/live.log")
    got=none; [ ! -f "$WORK/live.html" ] || got=$(sha1 "$WORK/live.html")
    [ "$code" != 200 ] || [ "$got" != "$want" ] || break
    [ "$SECONDS" -lt "$deadline" ] || fail "GET $LIVE_URL: want HTTP 200 sha1 $want, got HTTP $code sha1 $got" "$LOGS/live.log"
    sleep 0.5
  done
  note "GET $LIVE_URL is 200, sha1 $got"
}

# The gate and live have just passed on what main holds, so the receipt for a thread is only that main holds its commit. loomr
# measures that itself, from the main checkout, wherever ship was started.
landed() {
  (cd "$ROOT" && loomr verify --repo "$REPO" --head "$1" --retire --summary "shipped: gate green, page live" -- git merge-base --is-ancestor "$1" refs/heads/main)
}

# The worktree goes before its branch: git refuses to delete a branch that is checked out anywhere.
retire() {
  local wt
  STAGE=retire
  run "loomr verify --retire failed" landed "${HEAD_SHA:-$(git_ rev-parse HEAD)}"
  ! grep -Eq '^(kept|partial) ' "$LOG" || fail "loomr kept a finished thread's worktree or terminal" "$LOG"
  if [ -n "$BRANCH" ]; then
    wt=$(worktree_of "$BRANCH")
    if [ -n "$wt" ] && [ -d "$wt" ]; then run "git worktree remove $wt failed" git_ worktree remove "$wt"; fi
    run "git worktree prune failed" git_ worktree prune
    # loomr verify --retire already deleted the merged branch of a direct worker.
    if git_ show-ref --verify --quiet "refs/heads/$BRANCH"; then run "git branch -d $BRANCH failed" git_ branch -d "$BRANCH"; fi
  fi
  note "verified${BRANCH:+, worktree and branch $BRANCH removed}"
}

# Public history is one commit per push on origin/main with main's tree; local history stays local.
push() {
  local base tree new
  STAGE=push
  export GIT_TERMINAL_PROMPT=0
  run "git fetch origin main failed" git_ fetch origin main
  base=$(git_ rev-parse FETCH_HEAD); tree=$(git_ rev-parse 'HEAD^{tree}')
  if [ "$(git_ rev-parse "$base^{tree}")" = "$tree" ]; then note "origin/main already has this tree"; return; fi
  git_ log --format=%T HEAD | grep -xF "$(git_ rev-parse "$base^{tree}")" > /dev/null || fail "origin/main ${base:0:7} holds a tree local main never had; pushing would revert it"
  if [ -n "$MESSAGE" ]; then printf '%s\n' "$MESSAGE"; else git_ log -1 --format=%B HEAD; fi > "$WORK/message"
  new=$(git_ commit-tree "$tree" -p "$base" -F "$WORK/message" 2>> "$LOG") || fail "git commit-tree failed" "$LOG"
  GH_ORIG=$(gh_user)
  if [ "$GH_ORIG" != "$PUSH_USER" ]; then run "gh auth switch to $PUSH_USER failed" gh auth switch -h github.com -u "$PUSH_USER"; fi
  run "git push to $PUSH_URL failed" git_ -c credential.helper= -c credential.helper='!gh auth git-credential' push origin "$new:refs/heads/main"
  [ "$(git_ ls-remote origin refs/heads/main | cut -f1)" = "$new" ] || fail "origin/main is not ${new:0:7} after the push" "$LOG"
  restore_gh || fail "pushed ${new:0:7}, but the gh account was not restored" "$LOG"
  note "origin/main is ${new:0:7}, gh account restored"
}

ship() {
  preflight
  policy
  [ -z "$BRANCH" ] || candidate
  if [ "$TIER" = docs ]; then fast_check; else check; fi
  [ -z "$BRANCH" ] || advance
  STAGE=install; run "./install.sh failed" sh "$ROOT/install.sh"; note "install.sh done"
  STAGE=restart; run "launchctl kickstart -k $SERVICE failed" "$LAUNCHCTL" kickstart -k "gui/$(id -u)/$SERVICE"; note "$SERVICE"
  live
  [ -z "$RETIRE" ] || retire
  [ -z "$PUSH" ] || push
}

main() {
  MODE=${1:-} STAGE=arguments SUMMARY='' WORK='' LOG='' LOCK='' GH_ORIG='' CAND='' LEFT='' MERGED=''
  BRANCH='' HEAD_SHA='' RETIRE='' PUSH='' MESSAGE='' TIER='' TIP='' CHECK_KEY='' SUITE_PASS='' SMOKE_KEY='' SMOKE_PASS='' LANE='' LANE_HELD=''
  case "$MODE" in
    check | ship) shift ;;
    -h | --help) usage; exit 0 ;;
    *) MODE=harness; usage >&2; fail "unknown command: ${1:-(none)}" "" 2 ;;
  esac
  while [ $# -gt 0 ]; do
    case "$MODE $1" in
      'ship --retire') RETIRE=1 ;;
      'ship --push') PUSH=1 ;;
      'ship --merge' | 'ship --head' | 'ship --message')
        case "${2:-}" in '' | --*) fail "$1 needs a value" "" 2 ;; esac
        case "$1" in --merge) BRANCH=$2 ;; --head) HEAD_SHA=$2 ;; --message) MESSAGE=$2 ;; esac
        shift ;;
      *) usage >&2; fail "unknown_flag: $MODE takes no $1" "" 2 ;;
    esac
    shift
  done
  [ -z "$HEAD_SHA" ] || [ -n "$RETIRE" ] || fail "--head goes with --retire" "" 2
  [ -z "$MESSAGE" ] || [ -n "$PUSH" ] || fail "--message goes with --push" "" 2

  ROOT=$(cd "${LOOMR_ROOT:-$(dirname "${BASH_SOURCE[0]}")/..}" 2> /dev/null && pwd -P) || fail "no such directory: LOOMR_ROOT=${LOOMR_ROOT:-}" "" 2
  MAIN_ROOT=$ROOT
  LIVE_URL=${LOOMR_LIVE_URL:-http://127.0.0.1:4200/} LIVE_WAIT=${LOOMR_LIVE_WAIT:-15}
  SERVICE=${LOOMR_SERVICE:-com.local.loomr-serve} LAUNCHCTL=${LOOMR_LAUNCHCTL:-launchctl} REPO=${LOOMR_REPO:-loomr}
  PUSH_URL=${LOOMR_PUSH_URL:-https://github.com/victorGPT/loomr.git} PUSH_USER=${LOOMR_PUSH_USER:-victorGPT}
  CACHE_DIR=${LOOMR_CACHE_DIR:-${HOME:-}/.cache/loomr-harness}
  # TMPDIR: a sandboxed check may write its own tmp dir and not /tmp.
  LOGS=${LOOMR_LOG_BASE:-${TMPDIR:-/tmp}}
  LOGS=$(mktemp -d "${LOGS%/}/loomr-harness.XXXXXX") || fail "cannot create a log directory" "" 2
  rotate_logs
  WORK="$LOGS/work"; mkdir "$WORK"
  trap finish EXIT
  # Trapped, a signal waits for the running child, so the account is never given back under a push still in flight.
  trap 'exit 129' HUP; trap 'exit 130' INT; trap 'exit 143' TERM

  case "$MODE" in check) check ;; ship) ship ;; esac
  printf 'GREEN %s · %ss · %s\n%slogs     %s\n' "$MODE" "$SECONDS" "$ROOT" "$SUMMARY" "$LOGS"
}
main "$@"; exit
