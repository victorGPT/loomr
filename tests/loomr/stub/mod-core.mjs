// A mod imports the pure kernel as ./core/<file> (install.sh copies core/ into the mod's folder). Where that lands in this
// checkout: <root>/core/<file>, the source, whether or not an install left a copy beside the mod. null for any other import.
import { dirname, join, relative, sep } from "node:path";

export function modCore(root, importer, spec) {
  if (!importer || !spec.startsWith(".")) return null;
  const rel = relative(root, join(dirname(importer), spec)).split(sep).join("/");
  const m = /^mods\/[^/]+\/core\/([^/]+\.js)$/.exec(rel);
  return m ? join(root, "core", m[1]) : null;
}
