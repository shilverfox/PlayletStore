import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { spawnSync } from "node:child_process";

test("production wrapper locks RN CLI command config and bundle name after environment loading", (t) => {
  const root = fs.mkdtempSync(
    path.join(os.tmpdir(), "production-bundle-wrapper-"),
  );
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const ios = path.join(root, "ios");
  fs.mkdirSync(path.join(ios, "scripts"), { recursive: true });
  fs.copyFileSync(
    new URL(
      "../../apps/mobile/ios/scripts/production-preflight.sh",
      import.meta.url,
    ),
    path.join(ios, "scripts/production-preflight.sh"),
  );
  fs.writeFileSync(
    path.join(root, "index.production.js"),
    "// fixed production entry",
  );
  fs.writeFileSync(
    path.join(root, "rspack.production.mjs"),
    "// fixed production bundler",
  );
  const rn = path.join(root, "node_modules/react-native/scripts");
  fs.mkdirSync(rn, { recursive: true });
  fs.writeFileSync(
    path.join(rn, "react-native-xcode.sh"),
    'set -eu\nprintf "RN_INVOKED|%s|%s|%s|%s|%s" "$ENTRY_FILE" "$BUNDLE_CONFIG" "$CLI_PATH" "$BUNDLE_COMMAND" "$BUNDLE_NAME"\n',
  );
  const env = {
    ...process.env,
    PROJECT_DIR: ios,
    SRCROOT: ios,
    CONFIGURATION: "Production",
    FOUNDATION_INTERNAL_HOST: "NO",
    INFOPLIST_FILE: "Boilerplate/Info.Production.plist",
    ENTRY_FILE: "index.production.js",
    EXCLUDED_SOURCE_FILE_NAMES:
      "FoundationDebug.mm FoundationScannerViewController.mm",
    GCC_PREPROCESSOR_DEFINITIONS: "FOUNDATION_PRODUCTION=1",
    SKIP_BUNDLING: "",
    DEV: "false",
    BUNDLE_CONFIG: "",
    EXTRA_PACKAGER_ARGS: "",
    CLI_PATH: "",
    BUNDLE_COMMAND: "",
    BUNDLE_NAME: "",
  };
  const wrapper = new URL(
    "../../apps/mobile/ios/scripts/production-bundle.sh",
    import.meta.url,
  );
  const run = (changes) =>
    spawnSync("/bin/sh", [wrapper.pathname], {
      env: { ...env, ...changes },
      encoding: "utf8",
    });
  const valid = run({});
  assert.equal(valid.status, 0, valid.stderr);
  assert.match(valid.stdout, /^RN_INVOKED\|index.production.js\|/);
  assert.ok(valid.stdout.endsWith("|bundle|main"));
  for (const override of [
    { CLI_PATH: "/unapproved/cli.js" },
    { BUNDLE_COMMAND: "ram-bundle" },
    { BUNDLE_NAME: "alternate" },
    { BUNDLE_CONFIG: "/unapproved/config.mjs" },
    { EXTRA_PACKAGER_ARGS: "--entry-file index.js" },
    { FOUNDATION_INTERNAL_HOST: "YES" },
  ]) {
    const result = run(override);
    assert.notEqual(result.status, 0);
    assert.doesNotMatch(result.stdout, /RN_INVOKED/);
    assert.match(result.stderr, /Production/);
  }
});
