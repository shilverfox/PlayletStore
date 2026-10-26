import fs from "node:fs";
import path from "node:path";
import { root, android, ios } from "./mobile-source-locations.mjs";
const androidNames = new Set(
  fs.readdirSync(android).filter((n) => n.endsWith(".kt")),
);
const iosNames = new Set(
  fs.readdirSync(ios).filter((n) => /\.(h|mm|m)$/.test(n)),
);
/** Exact ownership, never a silent old-source fallback. Non-Session host files
 * stay with their real owner (e.g. Debug directory IO or DeepLink inbox). */
export function sessionNativeSource(file) {
  const name = path.basename(file);
  if (file.includes("/android/") && androidNames.has(name))
    return path.join(android, name);
  if (file.includes("/ios/") && iosNames.has(name)) return path.join(ios, name);
  return file;
}
export function sessionRelativeSource(file) {
  return path
    .relative(root, sessionNativeSource(path.join(root, file)))
    .split(path.sep)
    .join("/");
}
export function iosPublicHeaderArguments() {
  return ["-I", path.join(root, "apps/mobile/ios/Pods/Headers/Public")];
}
