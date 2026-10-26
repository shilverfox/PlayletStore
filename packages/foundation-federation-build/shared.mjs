import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";

export const CORE_SHARED_VERSION = "0.1.0-next.0";
const CORE = "@foundation/core";

/** Trusted build-time identity of the public package actually resolved by the host. */
export function readCoreShareIdentity(context) {
  if (typeof context !== "string" || !path.isAbsolute(context))
    throw Error("Federation Core requires an absolute resolution context");
  const entry = createRequire(path.join(context, "package.json")).resolve(CORE);
  let directory = path.dirname(fs.realpathSync(entry));
  while (!fs.existsSync(path.join(directory, "package.json"))) {
    const parent = path.dirname(directory);
    if (parent === directory)
      throw Error("Federation Core package metadata unavailable");
    directory = parent;
  }
  const manifestPath = path.join(directory, "package.json");
  const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  if (manifest.name !== CORE || manifest.version !== CORE_SHARED_VERSION)
    throw Error("Federation Core package identity/version mismatch");
  return {
    name: CORE,
    version: manifest.version,
    entry: fs.realpathSync(entry),
    manifestPath,
  };
}

/**
 * One eager host provider; remotes consume the exact version without a fallback.
 * Version flags are a Federation contract, not package-integrity/ABI attestation.
 */
export function createFederationShared({ remote, context }) {
  if (typeof remote !== "boolean")
    throw Error("Federation shared role must be an explicit boolean");
  const core = readCoreShareIdentity(context);
  return {
    // Preserve the existing React/React Native sharing policy.
    react: { singleton: true, eager: !remote, requiredVersion: "19.2.3" },
    "react-native": {
      singleton: true,
      eager: !remote,
      requiredVersion: "0.84.0",
    },
    [CORE]: {
      singleton: true,
      strictVersion: true,
      requiredVersion: core.version,
      eager: !remote,
      import: remote ? false : CORE,
      ...(remote ? {} : { version: core.version }),
    },
  };
}
