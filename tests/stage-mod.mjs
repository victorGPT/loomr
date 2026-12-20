// A mod as install.sh lays it out, in a temp folder: the mod's own files, the pure kernel copied in as ./core (Herdr loads
// nothing from outside a mod's folder), and for spec01-panel its kit as ./kit. What an install left beside the mod in this
// checkout (core/, kit/) is not copied: the source is.
import { cpSync, mkdirSync, readdirSync } from "node:fs";
import { join, relative, sep } from "node:path";

export function stageMod(root, name, dir) {
  const src = join(root, "mods", name);
  cpSync(src, dir, { recursive: true, filter: (p) => !["kit", "core"].includes(relative(src, p).split(sep)[0]) });
  mkdirSync(join(dir, "core"), { recursive: true });
  for (const f of readdirSync(join(root, "core")).filter((x) => x.endsWith(".js"))) cpSync(join(root, "core", f), join(dir, "core", f));
  if (name === "spec01-panel") cpSync(join(root, "mods/spec01-kit"), join(dir, "kit"), { recursive: true });
  return dir;
}
