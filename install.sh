#!/bin/sh
set -eu
src=$(cd "$(dirname "$0")" && pwd)
dst="${HERDR_APP_HOME:-$HOME/.config/herdr-app}"
mkdir -p "$dst/layouts" "$dst/themes" "$dst/mods"

command -v bun >/dev/null || { echo "refuse: bun is required to build bin/loomr" >&2; exit 1; }
# Build to a temp name, then rename over bin/loomr: rename(2) is atomic, so a running or just-launched loomr never sees a half-written binary.
tmp="$src/bin/loomr.tmp.$$"
trap 'rm -f "$tmp"' EXIT
bun build --compile --minify --bytecode "$src/cli/feed.js" --outfile "$tmp" >/dev/null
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

for old in "$dst"/mods/spec01-*; do
  [ -L "$old" ] || continue
  case "$(readlink "$old")" in
    "$src"/mods/*) if [ ! -f "$old/main.js" ]; then rm "$old"; echo "pruned $old"; fi ;;
  esac
done

mkdir -p "$HOME/.local/bin"
link "$src/bin/loomr" "$src/bin/loom"
link "$src/bin/loomr" "$src/bin/feed"
link "$src/bin/loomr" "$HOME/.local/bin/loomr"
link "$src/bin/loomr" "$HOME/.local/bin/loom"
link "$src/bin/loomr" "$HOME/.local/bin/feed"

# loomr-flockbook: a patched copy of the installed Flockbook (mods/loomr-flockbook/patch.js). Flockbook's own folder
# and layout are only read. No Flockbook here: neither the mod nor its layout.
if [ -f "$dst/mods/flockbook/main.js" ]; then
  bun "$src/mods/loomr-flockbook/patch.js" "$dst"
else
  echo "skip   loomr-flockbook: no Flockbook in $dst/mods/flockbook"
fi

# loomr: the native Herdr mod in this repo (mods/loomr, built on Flockbook, MIT), linked in place (never copied).
# LOOMR_MOD_SRC overrides the source, e.g. to try a mod checkout elsewhere.
loomr_mod="${LOOMR_MOD_SRC:-$src/mods/loomr}"
if [ -f "$loomr_mod/main.js" ]; then
  link "$loomr_mod" "$dst/mods/loomr"
  bun -e '
    const fs = require("fs"), p = process.argv[1];
    const keys = fs.existsSync(p) ? JSON.parse(fs.readFileSync(p, "utf8")) : {};
    if (keys["layout:loomr"]) process.exit(0);
    const from = keys["layout:loomr-flockbook"] ?? keys["layout:flockbook"];
    if (!from) process.exit(0);
    const map = (v) => (typeof v === "string" ? v.replace(/^(loomr-flockbook|flockbook)\./, "loomr.") : v);
    keys["layout:loomr"] = Object.fromEntries(Object.entries(from).map(([k, v]) => [k, map(v)]));
    fs.writeFileSync(p + ".tmp", JSON.stringify(keys, null, 2) + "\n");
    fs.renameSync(p + ".tmp", p);
    console.log("keys   " + p + ": added layout:loomr");
  ' "$dst/keys.json"
else
  echo "skip   loomr: no mod at $loomr_mod"
fi

for kind in layouts themes; do
  for f in "$src/$kind"/*.json; do
    [ "$(basename "$f")" = loomr-flockbook.json ] && [ ! -d "$dst/mods/loomr-flockbook" ] && continue
    [ "$(basename "$f")" = loomr.json ] && [ ! -e "$dst/mods/loomr" ] && continue
    link "$f" "$dst/$kind/$(basename "$f")"
  done
done
for mod in "$src"/mods/spec01-*; do
  [ -f "$mod/main.js" ] || continue
  mkdir -p "$mod/kit"
  rm -f "$mod"/kit/*.js
  cp "$src"/mods/spec01-kit/*.js "$mod/kit/"
  link "$mod" "$dst/mods/$(basename "$mod")"
done

"$src/bin/loomr" guard install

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
