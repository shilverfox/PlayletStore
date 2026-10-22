import { createHash } from "node:crypto";
import {
  constants,
  openSync,
  closeSync,
  fstatSync,
  readFileSync,
} from "node:fs";
import path from "node:path";
import { plainPath, projectRoot } from "./module-definitions.mjs";
import { readHostModuleDeclarations } from "./host-module-declarations.mjs";
import { validateHostAcceptance } from "../foundation-module-runtime/src/host-acceptance.ts";
export const acceptanceEntry = "./index.module-acceptance.js";
export function selectHostEntry({ entry, moduleId, acceptance }) {
  if (
    entry !== undefined &&
    entry !== "./index.js" &&
    entry !== acceptanceEntry
  )
    throw Error("Host entry not allowed");
  if (moduleId && entry !== undefined)
    throw Error("Remote build cannot select Host entry");
  if (entry === acceptanceEntry && !acceptance)
    throw Error("Host acceptance is disabled");
  return entry ?? "./index.js";
}
export function readHostAcceptanceSnapshot(root = projectRoot) {
  const file = path.join(root, "apps/mobile/module-host-acceptance.json"),
    before = plainPath(file);
  if (before.size > 65536) throw Error("Host acceptance exceeds 64KiB");
  const fd = openSync(
    file,
    constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
  );
  let raw;
  try {
    const stat = fstatSync(fd);
    if (
      !stat.isFile() ||
      stat.ino !== before.ino ||
      stat.dev !== before.dev ||
      stat.size > 65536
    )
      throw Error("Host acceptance changed");
    raw = readFileSync(fd);
    const after = fstatSync(fd);
    if (
      raw.length !== stat.size ||
      stat.size !== after.size ||
      stat.mtimeMs !== after.mtimeMs ||
      stat.ctimeMs !== after.ctimeMs
    )
      throw Error("Host acceptance changed");
  } finally {
    closeSync(fd);
  }
  const configuration = validateHostAcceptance(
    JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(raw)),
    readHostModuleDeclarations(root),
  );
  return Object.freeze({
    configuration,
    rawSha256: createHash("sha256").update(raw).digest("hex"),
  });
}
export function readHostAcceptance(root = projectRoot) {
  return readHostAcceptanceSnapshot(root).configuration;
}
