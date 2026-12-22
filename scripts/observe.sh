#!/bin/sh
set -u

if [ -z "${LOOMR_THREAD:-}" ] || [ -z "${LOOMR_HEAD:-}" ]; then
  echo "observe.sh: LOOMR_THREAD and LOOMR_HEAD are required" >&2
  exit 2
fi

BASE_URL="${LOOMR_OBSERVE_URL:-http://127.0.0.1:4200}"
while [ "${BASE_URL%/}" != "$BASE_URL" ]; do BASE_URL="${BASE_URL%/}"; done
LOOMR_CMD="${LOOMR_BIN:-loomr}"

tmp=$(mktemp -d "${TMPDIR:-/tmp}/loomr-observe.XXXXXX") || exit 1
cleanup() { rm -rf "$tmp"; }
trap cleanup EXIT HUP INT TERM

failures=""
add_fail() {
  if [ -z "$failures" ]; then
    failures="$1"
  else
    failures="$failures, $1"
  fi
}

fetch() {
  name="$1"
  path="$2"
  host_header="${3:-}"
  out="$tmp/$name.body"
  if [ -n "$host_header" ]; then
    code=$(curl -sS --noproxy '*' --max-time 5 -H "Host: $host_header" -o "$out" -w '%{http_code}' -- "$BASE_URL$path" 2>/dev/null)
  else
    code=$(curl -sS --noproxy '*' --max-time 5 -o "$out" -w '%{http_code}' -- "$BASE_URL$path" 2>/dev/null)
  fi
  rc=$?
  printf '%s\n' "${code:-000}" > "$tmp/$name.code"
  return "$rc"
}

check_body() {
  bun -e '
    const fs = require("node:fs");
    const [mode, path] = process.argv.slice(1);
    const text = fs.readFileSync(path, "utf8");
    let ok = false;
    if (mode === "html") {
      ok = text.trim().length > 0 && /<[a-z!]/i.test(text);
    } else {
      try {
        const data = JSON.parse(text);
        if (mode === "ok") ok = data !== null && typeof data === "object" && !Array.isArray(data) && data.ok === true;
        else if (mode === "state") ok = data !== null && typeof data === "object" && !Array.isArray(data) && Array.isArray(data.threads);
      } catch {
        ok = false;
      }
    }
    process.exit(ok ? 0 : 1);
  ' "$1" "$2"
}

probe_json() {
  name="$1"
  path="$2"
  mode="$3"
  if fetch "$name" "$path"; then
    code=$(cat "$tmp/$name.code")
  else
    rc=$?
    code=$(cat "$tmp/$name.code")
    add_fail "$name (curl exit $rc, HTTP $code)"
    return
  fi
  if [ "$code" != "200" ]; then
    add_fail "$name (HTTP $code)"
    return
  fi
  if ! check_body "$mode" "$tmp/$name.body"; then
    if [ "$mode" = "state" ]; then
      add_fail "$name (HTTP 200, invalid JSON or missing threads array)"
    else
      add_fail "$name (HTTP 200, expected ok === true)"
    fi
  fi
}

probe_json health /api/health ok
probe_json state /api/state state
probe_json orch /api/orch/list ok

if fetch root /; then
  code=$(cat "$tmp/root.code")
  if [ "$code" != "200" ]; then
    add_fail "root (HTTP $code)"
  elif ! check_body html "$tmp/root.body"; then
    add_fail "root (HTTP 200, empty or non-HTML body)"
  fi
else
  rc=$?
  code=$(cat "$tmp/root.code")
  add_fail "root (curl exit $rc, HTTP $code)"
fi

if fetch evil_host /api/health evil.example; then
  code=$(cat "$tmp/evil_host.code")
  if [ "$code" != "403" ]; then
    add_fail "evil_host (expected HTTP 403, got HTTP $code)"
  fi
else
  rc=$?
  code=$(cat "$tmp/evil_host.code")
  add_fail "evil_host (curl exit $rc, HTTP $code)"
fi

if [ -z "$failures" ]; then
  "$LOOMR_CMD" observe ok "$LOOMR_THREAD" \
    --head "$LOOMR_HEAD" \
    --summary "live probe green: health/state/orch/root 200, evil Host 403" \
    --url "$BASE_URL/api/health" \
    --witness '{"health":200,"state":200,"orch":200,"root":200,"evil_host":403}'
else
  summary=$(bun -e 'const s = "live probe failed: " + process.argv[1]; console.log(s.length > 480 ? s.slice(0, 477) + "..." : s);' "$failures")
  "$LOOMR_CMD" observe drift "$LOOMR_THREAD" \
    --head "$LOOMR_HEAD" \
    --summary "$summary" \
    --dead-end "$failures"
fi
