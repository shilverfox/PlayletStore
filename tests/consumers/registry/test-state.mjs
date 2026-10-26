import fs from "node:fs";
import path from "node:path";
import os from "node:os";
const markerName = ".foundation-registry-test-state.json";
function identity(state) {
  return {
    schemaVersion: 1,
    purpose: "foundation-registry-integration-test",
    ownerUid: process.getuid?.() ?? null,
    realPath: fs.realpathSync(state),
  };
}
export function createTestState(parent = path.join(os.homedir(), ".cache")) {
  const state = fs.mkdtempSync(path.join(parent, "foundation-registry-test-"));
  fs.chmodSync(state, 0o700);
  fs.writeFileSync(
    path.join(state, markerName),
    JSON.stringify(identity(state)),
    { mode: 0o600, flag: "wx" },
  );
  return state;
}
export function reuseTestState(state) {
  if (!path.isAbsolute(state))
    throw Error("Test state must be an absolute path");
  const marker = path.join(state, markerName);
  if (!fs.existsSync(marker) || fs.lstatSync(marker).isSymbolicLink())
    throw Error("Refusing non-test registry state");
  const value = JSON.parse(fs.readFileSync(marker, "utf8"));
  const expected = identity(state);
  if (Object.keys(expected).some((key) => value[key] !== expected[key]))
    throw Error("Invalid test state identity");
  if (fs.existsSync(path.join(state, "htpasswd")))
    throw Error("Refusing active or uncleared test state: auth exists");
  return fs.realpathSync(state);
}
