import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import {
  rewriteConfigUpgradeFixture,
  captureConfigUpgradeFixtures,
  stageConfigUpgradeFixtures,
} from "./consumer-smoke.mjs";
import { sourceImports } from "./build-packages.mjs";

test("Config rewrite changes module addresses, preserving assertions and nonimport literals", () => {
  const source = `import {createConfigClient} from './src/index.ts';
import {integer} from "./src/schema.ts";
import type {NativeConfigStoreOptions} from './src/native-storage.ts';
import {createConfigService} from '../../services/config-api/service.mjs';
const marker = './src/index.ts';
assert.equal(marker, './src/index.ts');
assert.equal(integer(1), 1);
`;
  const result = rewriteConfigUpgradeFixture(source, "config");
  assert.deepEqual(
    sourceImports(result.source).items.map((x) => x.text),
    [
      "@foundation/config",
      "@foundation/config/schema",
      "@foundation/config/native-storage",
      "./config-api-test-port.mjs",
    ],
  );
  assert(
    result.source.endsWith(
      "const marker = './src/index.ts';\nassert.equal(marker, './src/index.ts');\nassert.equal(integer(1), 1);\n",
    ),
  );
  assert.equal(result.edits.length, 4);
});

test("native-store child subprocess resolves the installed public package including type imports", () => {
  const source = `const a = new URL("./src/native-storage.ts", import.meta.url).href;
const b = new URL('./src/native-storage.ts', import.meta.url).href;
type Options = import("./src/native-storage.ts").NativeConfigStoreOptions;
const helper = new URL("./test-files.mjs", import.meta.url).href;
`;
  const result = rewriteConfigUpgradeFixture(source, "config");
  assert.equal(result.childModuleResolutions, 2);
  assert.equal(
    result.source.match(
      /import\.meta\.resolve\("@foundation\/config\/native-storage"\)/g,
    ).length,
    2,
  );
  assert.match(
    result.source,
    /import\("@foundation\/config\/native-storage"\)/,
  );
  assert.match(
    result.source,
    /new URL\("\.\/test-files.mjs", import.meta.url\).href/,
  );
  assert(!result.source.includes("./src/"));
});

test("Upgrade schema/native/transport stay Upgrade subpaths and use public Config types", () => {
  const source = `import {createUpgradeController} from './src/index.ts';
import {version} from './src/schema.ts';
import {createNativeAppStoreOpener} from './src/native.ts';
import {createUpgradeTransport} from './src/transport.ts';
import type {Snapshot} from '../foundation-config/src/index.ts';
assert.equal(typeof createNativeAppStoreOpener(undefined, {}), 'undefined');
`;
  const result = rewriteConfigUpgradeFixture(source, "app-upgrade");
  assert.deepEqual(
    sourceImports(result.source).items.map((x) => x.text),
    [
      "@foundation/app-upgrade",
      "@foundation/app-upgrade/schema",
      "@foundation/app-upgrade/native",
      "@foundation/app-upgrade/transport",
      "@foundation/config",
    ],
  );
  assert(
    result.source.endsWith(
      "assert.equal(typeof createNativeAppStoreOpener(undefined, {}), 'undefined');\n",
    ),
  );
});

test("service fixture schema import is public and unknown product escapes are rejected", () => {
  assert.equal(
    rewriteConfigUpgradeFixture(
      'import {canonical} from "../../packages/foundation-config/src/schema.ts";\n',
      "config-service",
    ).source,
    'import {canonical} from "@foundation/config/schema";\n',
  );
  assert.throws(
    () =>
      rewriteConfigUpgradeFixture(
        'import x from "./src/not-public.ts";',
        "config",
      ),
    /Unmapped/,
  );
  assert.throws(
    () =>
      rewriteConfigUpgradeFixture(
        'const x=new URL("./src/unknown.ts",import.meta.url).href;',
        "config",
      ),
    /still resolves product source/,
  );
  assert.throws(() => rewriteConfigUpgradeFixture("", "unknown"), /Unknown/);
});

test("all eight actual fixtures retain original hashes, six test files, and both process URLs", () => {
  const inputs = captureConfigUpgradeFixtures();
  assert.equal(inputs.length, 8);
  const temporary = fs.mkdtempSync(
    path.join(os.tmpdir(), "foundation-config-fixture-test-"),
  );
  try {
    const result = stageConfigUpgradeFixtures(temporary, inputs);
    assert.equal(result.regressionFiles.length, 6);
    assert.equal(fs.readdirSync(temporary).length, 8);
    for (const input of inputs) {
      assert.equal(
        createHash("sha256").update(input.source).digest("hex"),
        input.sha256,
      );
      assert.equal(result.inputs[input.sourcePath], input.sha256);
      const emitted = fs.readFileSync(
        path.join(temporary, input.destination),
        "utf8",
      );
      assert.equal(
        result.transformations[input.sourcePath].stagedSha256,
        createHash("sha256").update(emitted).digest("hex"),
      );
      assert(
        !sourceImports(emitted).items.some(
          (x) => x.text.includes("/src/") || x.text.startsWith("../"),
        ),
      );
    }
    assert.equal(
      result.transformations[
        "packages/foundation-config/native-storage.test.ts"
      ].childModuleResolutions,
      2,
    );
    assert(result.transformations["services/config-api/service.mjs"].testPort);
    assert(
      result.transformations["packages/foundation-config/test-files.mjs"]
        .testPort,
    );
  } finally {
    fs.rmSync(temporary, { recursive: true, force: true });
  }
});
