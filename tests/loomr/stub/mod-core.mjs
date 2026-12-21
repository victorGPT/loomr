import { dirname, join, relative, sep } from "node:path";

export function modCore(root, importer, spec) {
  if (!importer || !spec.startsWith(".")) return null;
  const rel = relative(root, join(dirname(importer), spec)).split(sep).join("/");
  const m = /^mods\/[^/]+\/core\/([^/]+\.js)$/.exec(rel);
  return m ? join(root, "core", m[1]) : null;
}
