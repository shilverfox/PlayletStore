import {
  constants,
  openSync,
  closeSync,
  fstatSync,
  readFileSync,
} from "node:fs";
import path from "node:path";
import {
  plainPath,
  readModuleDefinitions,
  projectRoot,
} from "./module-definitions.mjs";
import { validateHostModuleDeclarations } from "../foundation-module-runtime/src/host-declarations.ts";

export function readHostModuleDeclarations(root = projectRoot) {
  const file = path.join(root, "apps/mobile/host-modules.json"),
    before = plainPath(file);
  if (before.size > 65536) throw Error("Host module declarations exceed 64KiB");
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
      throw Error("Host module declarations changed");
    raw = readFileSync(fd);
    const after = fstatSync(fd);
    if (
      raw.length !== stat.size ||
      raw.length > 65536 ||
      stat.size !== after.size ||
      stat.mtimeMs !== after.mtimeMs ||
      stat.ctimeMs !== after.ctimeMs
    )
      throw Error("Host module declarations changed");
  } finally {
    closeSync(fd);
  }
  const declarations = validateHostModuleDeclarations(
    JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(raw)),
  );
  const definitions = readModuleDefinitions(root);
  for (const [id, declaration] of Object.entries(declarations.modules)) {
    const definition = definitions.find((item) => item.moduleId === id);
    if (
      !definition ||
      declaration.runtimeIdentity !== definition.runtimeIdentity ||
      !definition.routes.includes(declaration.entryRoute)
    )
      throw Error("Compiled Host declaration differs from module descriptor");
  }
  return declarations;
}
