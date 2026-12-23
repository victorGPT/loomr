#!/bin/sh
set -eu
src=$(cd "$(dirname "$0")" && pwd)
dst="${HERDR_APP_HOME:-$HOME/.config/herdr-app}"
command -v bun >/dev/null || { echo "refuse: bun is required to build bin/loomr" >&2; exit 1; }

# The chat helper: only the flockbook-modfeed binary of the Flockbook release, never its mod, layouts or themes. It comes
# before every other change, so a failed download or checksum leaves nothing installed. .loomr-installed marks it as
# ours for uninstall.sh. One that is already there is used as it is, without any network.
#   LOOMR_SKIP_MODFEED=1    install without it (offline)
#   FLOCKBOOK_RELEASE_URL   another place that holds SHA256SUMS and flockbook-modfeed-<target>, file:// included
modfeed="$dst/flockbook/bin/flockbook-modfeed"
tmp="" dl="" new="" cwd=""
trap 'rm -f "$tmp" "$new"; [ -z "$dl" ] || rm -rf "$dl"; [ -z "$cwd" ] || rm -rf "$cwd"' EXIT
no_modfeed() {
  echo "refuse: $1" >&2
  echo "  Chat in the Herdr desktop app and in loomr serve reads agent sessions through flockbook-modfeed. Nothing was installed." >&2
  echo "  Fix the cause and run ./install.sh again, or install without it: LOOMR_SKIP_MODFEED=1 ./install.sh" >&2
  exit 1
}
sha256() { if command -v sha256sum >/dev/null; then sha256sum "$1"; else shasum -a 256 "$1"; fi | cut -d' ' -f1; }
install_modfeed() {
  case "$(uname -s) $(uname -m)" in
    Darwin\ *) target=universal-apple-darwin ;;
    Linux\ x86_64|Linux\ amd64) target=x86_64-unknown-linux-musl ;;
    Linux\ aarch64|Linux\ arm64) target=aarch64-unknown-linux-musl ;;
    *) no_modfeed "there is no flockbook-modfeed build for $(uname -s) $(uname -m)" ;;
  esac
  command -v curl >/dev/null || no_modfeed "curl is required to download flockbook-modfeed"
  command -v sha256sum >/dev/null || command -v shasum >/dev/null || no_modfeed "sha256sum or shasum is required to check flockbook-modfeed"
  base="${FLOCKBOOK_RELEASE_URL:-https://github.com/minchenlee/flockbook/releases/latest/download}"
  asset="flockbook-modfeed-$target"
  dl=$(mktemp -d)
  for f in SHA256SUMS "$asset"; do
    curl -fsSL --connect-timeout 15 "$base/$f" -o "$dl/$f" || no_modfeed "cannot download $base/$f"
  done
  want=$(awk -v f="$asset" '$2 == f || $2 == "*" f { print $1; exit }' "$dl/SHA256SUMS")
  [ -n "$want" ] || no_modfeed "$base/SHA256SUMS does not list $asset"
  have=$(sha256 "$dl/$asset")
  [ "$have" = "$want" ] || no_modfeed "checksum mismatch for $base/$asset: SHA256SUMS says $want, the download is $have"
  mkdir -p "$dst/flockbook/bin"
  new="$modfeed.tmp.$$"
  cp "$dl/$asset" "$new"
  chmod 755 "$new"
  echo "$have  $asset" > "$dst/flockbook/bin/.loomr-installed"
  mv -f "$new" "$modfeed"
  echo "added  $modfeed (sha256 $have)"
}
if [ -f "$modfeed" ] && [ -x "$modfeed" ]; then
  echo "ok     $modfeed"
elif [ "${LOOMR_SKIP_MODFEED:-}" = 1 ]; then
  echo "skip   flockbook-modfeed: LOOMR_SKIP_MODFEED=1, so Chat cannot read agent sessions until ./install.sh runs without it"
elif [ -e "$modfeed" ] || [ -L "$modfeed" ]; then
  no_modfeed "$modfeed exists but is not an executable file; make it executable or move it away"
else
  install_modfeed
fi

mkdir -p "$dst/layouts" "$dst/mods"
# Build to a temp name, then rename over bin/loomr: rename(2) is atomic, so a running or just-launched loomr never sees a half-written binary.
tmp="$src/bin/loomr.tmp.$$"
head=$(git -C "$src" rev-parse HEAD 2>/dev/null || true)
# Its own cwd: with a read-only bun (Homebrew), --compile leaves a clone of bun in its cwd.
cwd=$(mktemp -d)
(cd "$cwd" && bun build --compile --minify --bytecode --define "__LOOMR_HEAD__=\"$head\"" "$src/cli/main.js" --outfile "$tmp" >/dev/null)
"$tmp" --help >/dev/null
mv -f "$tmp" "$src/bin/loomr"
echo "built  $src/bin/loomr"

link() {
  if [ -e "$2" ] && [ ! -L "$2" ]; then
    echo "refuse: $2 exists and is not a symlink" >&2
    exit 1
  fi
  if [ "$(readlink "$2" 2>/dev/null)" = "$1" ]; then
    echo "ok     $2"
    return
  fi
  ln -sfn "$1" "$2"
  echo "linked $2 -> $1"
}

# A mod this checkout no longer has (no main.js) can still hold what install.sh and Herdr generated in it, all gitignored
# and so left by git: core/, kit/, gpui-kit.d.ts, jsconfig.json. They go, and the folder too once empty.
for dir in "$src"/mods/*/; do
  dir=${dir%/}
  [ -f "$dir/main.js" ] && continue
  for junk in "$dir/core" "$dir/kit" "$dir/gpui-kit.d.ts" "$dir/jsconfig.json"; do
    [ -e "$junk" ] || continue
    rm -rf "$junk"
    echo "pruned $junk"
  done
  if rmdir "$dir" 2>/dev/null; then echo "pruned $dir"; fi
done
# What an older install linked from this checkout and the checkout no longer has: a layout or theme link whose file is
# gone, a mod link whose folder has no main.js (left behind or not).
for old in "$dst"/layouts/*.json "$dst"/themes/*.json "$dst"/mods/*; do
  [ -L "$old" ] || continue
  case "$old" in
    "$dst"/mods/*) [ -f "$old/main.js" ] && continue ;;
    *) [ -e "$old" ] && continue ;;
  esac
  case "$(readlink "$old")" in
    "$src"/*) rm "$old"; echo "pruned $old" ;;
  esac
done
# The loomr-flockbook copy an older install built from Flockbook, only with its own mark: no layout uses it now.
if [ -f "$dst/mods/loomr-flockbook/.loomr-flockbook" ]; then
  rm -rf "$dst/mods/loomr-flockbook"
  echo "pruned $dst/mods/loomr-flockbook"
fi

mkdir -p "$HOME/.local/bin"
link "$src/bin/loomr" "$src/bin/loom"
link "$src/bin/loomr" "$src/bin/feed"
link "$src/bin/loomr" "$HOME/.local/bin/loomr"
link "$src/bin/loomr" "$HOME/.local/bin/loom"
link "$src/bin/loomr" "$HOME/.local/bin/feed"

# The pure kernel, core/*.js, copied into a mod as its own ./core (gitignored, like kit/): Herdr loads no module from outside
# a mod's folder, a symlink out of it included, so a mod cannot import ../../core.
kernel() {
  mkdir -p "$1/core"
  rm -f "$1"/core/*.js
  cp "$src"/core/*.js "$1/core/"
}

# loomr: the native Herdr mod in this repo (mods/loomr, built on Flockbook, MIT), linked in place (never copied), and
# layouts/loomr.json, the one layout, which needs it. LOOMR_MOD_SRC overrides the mod's source, e.g. a mod checkout elsewhere.
loomr_mod="${LOOMR_MOD_SRC:-$src/mods/loomr}"
if [ -f "$loomr_mod/main.js" ]; then
  kernel "$loomr_mod"
  link "$loomr_mod" "$dst/mods/loomr"
  link "$src/layouts/loomr.json" "$dst/layouts/loomr.json"
  bun -e '
    const fs = require("fs"), p = process.argv[1];
    const keys = fs.existsSync(p) ? JSON.parse(fs.readFileSync(p, "utf8")) : {};
    if (keys["layout:loomr"]) process.exit(0);
    const from = keys["layout:flockbook"];
    if (!from) process.exit(0);
    const map = (v) => (typeof v === "string" ? v.replace(/^flockbook\./, "loomr.") : v);
    keys["layout:loomr"] = Object.fromEntries(Object.entries(from).map(([k, v]) => [k, map(v)]));
    fs.writeFileSync(p + ".tmp", JSON.stringify(keys, null, 2) + "\n");
    fs.renameSync(p + ".tmp", p);
    console.log("keys   " + p + ": added layout:loomr");
  ' "$dst/keys.json"
else
  echo "skip   loomr: no mod at $loomr_mod"
fi

# spec01-panel: the right panel, with the kernel in its core/ and mods/spec01-kit's tokens.js and skins.js copied into its kit/.
panel="$src/mods/spec01-panel"
if [ -f "$panel/main.js" ]; then
  mkdir -p "$panel/kit"
  rm -f "$panel"/kit/*.js
  cp "$src"/mods/spec01-kit/*.js "$panel/kit/"
  kernel "$panel"
  link "$panel" "$dst/mods/spec01-panel"
else
  echo "skip   spec01-panel: no mod at $panel"
fi

# The lead guard hooks: Claude Code's settings.json, and AGY's and Codex's hooks.json where those CLIs have run. One that is
# not valid JSON is left alone; the rest of the install goes on and the script exits 1.
guard=0
"$src/bin/loomr" guard install || guard=1

for target in "$HOME/.claude/skills" "$HOME/.agents/skills"; do
  [ -d "$target" ] || continue
  for old in "$target"/*; do
    [ -L "$old" ] || continue
    case "$(readlink "$old")" in
      "$src"/skills/*|"$HOME/loom"/skills/*|"$HOME/herdr-spec01"/skills/*)
        if [ ! -f "$old/SKILL.md" ]; then rm "$old"; echo "pruned $old"; fi ;;
    esac
  done
  for skill in "$src"/skills/*; do
    [ -f "$skill/SKILL.md" ] || continue
    link "$skill" "$target/$(basename "$skill")"
  done
done
echo "version $("$src/bin/loomr" --version | head -n 1)"
exit "$guard"
