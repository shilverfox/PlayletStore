import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  ciValidationPlan,
  discoverFoundationNodeTests,
  foundationVerificationPlan,
  runVerificationPlan,
} from "./foundation-verification-plan.mjs";
import { lockFiles, run } from "./ci-foundation.mjs";
const root = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../..",
);
function temporary(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "foundation-plan-test-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}
function put(base, file, text) {
  const target = path.join(base, file);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, text);
  return target;
}
test("code-owned plan registers Node UI resources and each React/static suite exactly once; CI does not duplicate it", () => {
  const steps = foundationVerificationPlan(root),
    ci = ciValidationPlan(root);
  assert.equal(steps.length, 11);
  assert.ok(
    steps[0].argv.includes(
      path.join(root, "packages/foundation-ui/resources.test.mjs"),
    ),
  );
  assert.ok(!steps[0].argv.some((p) => p.endsWith(".renderer.cjs")));
  const configs = steps
    .filter((s) => s.argv.includes("--config") && s.name.startsWith("react-"))
    .map((s) => s.argv[s.argv.indexOf("--config") + 1]);
  assert.equal(configs.length, 7);
  assert.equal(new Set(configs).size, 7);
  assert.ok(configs.includes(path.join(root,"apps/harmony/tooling/module-resources.jest.cjs")));
  const wrapper=path.join(root,"apps/harmony/harmony/entry/src/test/credential-store.test.cjs");
  const implementation=path.join(root,"apps/harmony/tooling/credential-store.test.cjs");
  assert.equal(steps[0].argv.filter(p=>p===wrapper).length,1);
  assert.ok(!steps[0].argv.includes(implementation));
  const diagnosticsConfig=path.join(root,"apps/harmony/tooling/native-diagnostics.jest.cjs");
  assert.equal(configs.filter(p=>p===diagnosticsConfig).length,1);
  assert.equal(steps.filter(s=>s.name==='react-harmony-native-diagnostics').length,1);
  const harmonyTypes=steps.find(s=>s.name==='harmony-adapter-types');
  assert.ok(harmonyTypes.argv.includes('ES2022,DOM,DOM.Iterable'));
  assert.ok(harmonyTypes.argv.includes(path.join(root,'apps/harmony/harmony/entry/src/main/js/HarmonyModuleResources.ts')));
  assert.ok(
    configs.includes(path.join(root, "packages/foundation-ui/jest.config.cjs")),
  );
  assert.ok(
    configs.includes(
      path.join(root, "packages/tooling/jest.ui-host.config.cjs"),
    ),
  );
  assert.ok(steps.some((s) => s.name === "ui-types"));
  assert.ok(steps.some((s) => s.name === "ui-lint"));
  assert.equal(ci.length, 2);
  assert.equal(
    ci.filter((s) =>
      s.argv.includes(
        path.join(root, "packages/tooling/verify-foundation.mjs"),
      ),
    ).length,
    1,
  );
  assert.ok(!ci.some((s) => s.argv.some((a) => a.includes("jest"))));
  assert.equal(ci[1].cwd, path.join(root, "apps/mobile"));
});
test("discovery deterministically selects Node tests and excludes renderer files/builds/dependencies", (t) => {
  const base = temporary(t);
  for (const file of [
    "packages/foundation-ui/resources.test.mjs",
    "packages/foundation-ui/sub/a.test.ts",
    "packages/foundation-ui/ui.renderer.cjs",
    "packages/foundation-ui/jest.config.cjs",
    "packages/foundation-ui/build/no.test.mjs",
    "packages/foundation-ui/node_modules/no.test.mjs",
    "packages/tooling/plan.test.mjs",
    "services/config-api/c.test.mjs",
  ])
    put(base, file, "fixture");
  assert.deepEqual(
    discoverFoundationNodeTests(base).map((f) => path.relative(base, f)),
    [
      "packages/foundation-ui/resources.test.mjs",
      "packages/foundation-ui/sub/a.test.ts",
      "packages/tooling/plan.test.mjs",
      "services/config-api/c.test.mjs",
    ],
  );
});
test("real child steps execute sequentially and create owner-only immutable logs", (t) => {
  const base = temporary(t),
    marker = path.join(base, "order");
  const steps = ["first", "second"].map((name) => ({
    name,
    cwd: base,
    argv: [
      process.execPath,
      "-e",
      `require('node:fs').appendFileSync(${JSON.stringify(marker)},${JSON.stringify(name + "\n")});console.log(${JSON.stringify(name)})`,
    ],
  }));
  const logDirectory = path.join(base, "logs");
  assert.deepEqual(runVerificationPlan(steps, { logDirectory }).checks, [
    "first",
    "second",
  ]);
  assert.equal(fs.readFileSync(marker, "utf8"), "first\nsecond\n");
  assert.equal(
    fs.statSync(path.join(logDirectory, "validate-first.log")).mode & 0o077,
    0,
  );
  assert.match(
    fs.readFileSync(path.join(logDirectory, "validate-second.log"), "utf8"),
    /second/,
  );
  assert.throws(() => runVerificationPlan(steps, { logDirectory }), /EEXIST/);
  assert.equal(fs.readFileSync(marker, "utf8"), "first\nsecond\n");
});
for (const [name, failArgs, expected] of [
  [
    "nonzero",
    [process.execPath, "-e", "process.exit(7)"],
    (e) => e.step === "fail" && e.exitCode === 7,
  ],
  [
    "signal",
    [process.execPath, "-e", "process.kill(process.pid,'SIGTERM')"],
    (e) => e.step === "fail" && e.signal === "SIGTERM",
  ],
  [
    "spawn failure",
    ["/does-not-exist/foundation-validator"],
    (e) => e.step === "fail" && e.code === "ENOENT",
  ],
])
  test(
    "real " + name + " propagates failure and never runs the next step",
    (t) => {
      const base = temporary(t),
        sentinel = path.join(base, "must-not-run");
      assert.throws(
        () =>
          runVerificationPlan(
            [
              { name: "fail", argv: failArgs, cwd: base },
              {
                name: "later",
                argv: [
                  process.execPath,
                  "-e",
                  `require('node:fs').writeFileSync(${JSON.stringify(sentinel)},'bad')`,
                ],
                cwd: base,
              },
            ],
            { logDirectory: path.join(base, "logs") },
          ),
        expected,
      );
      assert.equal(fs.existsSync(sentinel), false);
      assert.equal(
        fs.existsSync(path.join(base, "logs/validate-later.log")),
        false,
      );
    },
  );
test("entire plan is checked before executing any child", (t) => {
  const base = temporary(t),
    marker = path.join(base, "must-not-run"),
    good = {
      name: "same",
      cwd: base,
      argv: [
        process.execPath,
        "-e",
        `require('node:fs').writeFileSync(${JSON.stringify(marker)},'bad')`,
      ],
    };
  assert.throws(
    () => runVerificationPlan([good, good]),
    /Invalid verification step/,
  );
  assert.equal(fs.existsSync(marker), false);
});
function ciFixture(t, verifierExit = 0, typesExit = 0) {
  const directory = temporary(t),
    base = path.join(directory, "checkout"),
    out = path.join(directory, "archive"),
    marker = path.join(directory, "order");
  fs.mkdirSync(base);
  fs.mkdirSync(out, { mode: 0o700 });
  for (const file of [
    ...lockFiles,
    "apps/mobile/package.json",
    "apps/mobile/rspack.config.mjs",
    "apps/mobile/babel.config.js",
    "apps/harmony/package.json",
    "apps/harmony/metro.modules.config.js",
  ])
    put(base, file, "fixture");
  // Real subprocess stand-ins in an isolated checkout. This tests CI scheduling
  // and receipt failure behavior; it does not run or claim foundation tests.
  put(
    base,
    "packages/tooling/verify-foundation.mjs",
    `import fs from 'node:fs';fs.appendFileSync(${JSON.stringify(marker)},'contracts\\n');process.exit(${verifierExit});`,
  );
  put(
    base,
    "apps/mobile/node_modules/typescript/bin/tsc",
    `require('node:fs').appendFileSync(${JSON.stringify(marker)},'types\\n');process.exit(${typesExit});`,
  );
  return {
    base,
    out,
    marker,
    config: {
      scope: {
        appId: "fixture",
        environment: "staging",
        channel: "internal",
        runId: "plan-1",
      },
      outputDirectory: out,
    },
  };
}
for (const [name, verifierExit, typesExit, failedStep] of [
  ["unified failure", 17, 0, "contracts"],
  ["app TS failure", 0, 19, "types"],
])
  test(
    "CI validate propagates actual " +
      name +
      " and never writes a success receipt",
    async (t) => {
      const f = ciFixture(t, verifierExit, typesExit);
      await assert.rejects(
        run("validate", f.config, f.base),
        (e) =>
          e.step === failedStep && e.exitCode === (verifierExit || typesExit),
      );
      assert.equal(fs.existsSync(path.join(f.out, "validate.json")), false);
      assert.equal(
        fs.readFileSync(f.marker, "utf8"),
        verifierExit ? "contracts\n" : "contracts\ntypes\n",
      );
      if (verifierExit)
        assert.equal(
          fs.existsSync(path.join(f.out, "validate-types.log")),
          false,
        );
    },
  );
test("CI validate success records one unified execution and retained app types with releaseReady false", async (t) => {
  const f = ciFixture(t),
    receipt = await run("validate", f.config, f.base);
  assert.deepEqual(receipt.checks, ["contracts", "types"]);
  assert.equal(receipt.releaseReady, false);
  assert.equal(fs.readFileSync(f.marker, "utf8"), "contracts\ntypes\n");
  assert.equal(
    JSON.parse(fs.readFileSync(path.join(f.out, "validate.json"))).releaseReady,
    false,
  );
});

test("H19 native admission requires its actual Node contract wrapper exactly once",()=>{
 const steps=foundationVerificationPlan(root),wrapper=path.join(root,"apps/harmony/harmony/entry/src/test/release-control.test.cjs");
 assert.equal(steps[0].argv.filter(p=>p===wrapper).length,1);
 assert.ok(!steps[0].argv.includes(path.join(root,"apps/harmony/tooling/release-control.test.cjs")));
});

test("H19 missing actual wrapper rejects the plan before any child can execute", t=>{
 const base=fs.mkdtempSync(path.join(os.tmpdir(),"h19-plan-gate-"));t.after(()=>fs.rmSync(base,{recursive:true,force:true}));
 const source=path.join(base,"apps/harmony/harmony/entry/src/main/ets/foundation/HarmonyReleaseAdmission.ets");fs.mkdirSync(path.dirname(source),{recursive:true});fs.writeFileSync(source,"synthetic native source");
 const ordinary=path.join(base,"packages/foundation-ui/resources.test.mjs");fs.mkdirSync(path.dirname(ordinary),{recursive:true});fs.writeFileSync(ordinary,"synthetic test source");
 assert.throws(()=>foundationVerificationPlan(base),/contract wrapper required/);
 const wrapper=path.join(base,"apps/harmony/harmony/entry/src/test/release-control.test.cjs");fs.mkdirSync(path.dirname(wrapper),{recursive:true});fs.writeFileSync(wrapper,"synthetic wrapper");
 assert.equal(foundationVerificationPlan(base)[0].argv.filter(p=>p===wrapper).length,1);
});

test("H19 B2a signed content has exactly one CI wrapper and missing wrapper fails closed", t=>{
 const wrapper=path.join(root,"apps/harmony/harmony/entry/src/test/release-signed-content.test.cjs");
 assert.equal(foundationVerificationPlan(root)[0].argv.filter(p=>p===wrapper).length,1);
 assert.ok(!foundationVerificationPlan(root)[0].argv.includes(path.join(root,"apps/harmony/tooling/release-signed-content.test.cjs")));
 const base=fs.mkdtempSync(path.join(os.tmpdir(),"h19-b2a-plan-"));t.after(()=>fs.rmSync(base,{recursive:true,force:true}));
 const source=path.join(base,"apps/harmony/harmony/entry/src/main/ets/foundation/HarmonyReleaseSignedContent.ets");fs.mkdirSync(path.dirname(source),{recursive:true});fs.writeFileSync(source,"explicit synthetic discovery source");
 const ordinary=path.join(base,"packages/foundation-ui/resources.test.mjs");fs.mkdirSync(path.dirname(ordinary),{recursive:true});fs.writeFileSync(ordinary,"explicit synthetic test");
 assert.throws(()=>foundationVerificationPlan(base),/signed content contract wrapper required/);
 const target=path.join(base,"apps/harmony/harmony/entry/src/test/release-signed-content.test.cjs");fs.mkdirSync(path.dirname(target),{recursive:true});fs.writeFileSync(target,"explicit synthetic wrapper");assert.equal(foundationVerificationPlan(base)[0].argv.filter(p=>p===target).length,1);
});
