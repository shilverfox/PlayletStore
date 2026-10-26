import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import {
  parseConsumerProfile,
  nodeConsumerPlan,
  nodeConsumerProbe,
  verifyNodeConsumerLock,
  verifyNodeConsumers,
} from "./node-consumers.mjs";

const registry = "http://127.0.0.1:39991";
const names = [
  "@foundation/core",
  "@foundation/image",
  "@foundation/session",
  "@foundation/scoped-storage",
  "@foundation/boot",
  "@foundation/release-contracts",
  "@foundation/native-boot",
];
const packages = names.map((name) => ({
  name,
  version: "0.1.0-next.0",
  integrity: "sha512-fixture-" + name,
}));
function temporary(fn) {
  const directory = fs.mkdtempSync(
    path.join(os.tmpdir(), "registry-node-unit-"),
  );
  try {
    return fn(directory);
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
}
function fixturePackage(destination, item, files = {}) {
  const directory = path.join(destination, "node_modules", item.name);
  fs.mkdirSync(directory, { recursive: true });
  const exports = { ".": "./index.js" };
  if (item.name === "@foundation/release-contracts")
    exports["./validation"] = "./validation.js";
  if (item.name === "@foundation/session")
    for (const subpath of [
      "restoration",
      "fenced-v2",
      "storage-cleanup",
      "image-cleanup",
    ])
      exports["./" + subpath] = "./index.js";
  fs.writeFileSync(
    path.join(directory, "package.json"),
    JSON.stringify({
      name: item.name,
      version: item.version,
      type: "module",
      exports,
    }),
  );
  for (const [file, content] of Object.entries(files))
    fs.writeFileSync(path.join(directory, file), content);
}
// Deliberately tiny synthetic packages test the generated probe itself. These are
// not installed SDKs and are never evidence of package or native behavior.
function probeFixtures(destination, plan, fault) {
  for (const item of plan.packages)
    fixturePackage(destination, item, {
      "index.js": "export const fixture=true;",
    });
  if (plan.publicSessionStorageImports) {
    fs.writeFileSync(
      path.join(destination, "node_modules/@foundation/core/index.js"),
      "export class ModuleScope{};",
    );
    fs.writeFileSync(
      path.join(destination, "node_modules/@foundation/session/index.js"),
      "import {ModuleScope} from '@foundation/core'; export class SessionManager{constructor(){this.scope=new ModuleScope();}};",
    );
  }
  if (plan.publicBootContractsImports) {
    fs.writeFileSync(
      path.join(
        destination,
        "node_modules/@foundation/release-contracts/validation.js",
      ),
      "export class ReleaseError extends Error{constructor(code){super(code);this.code=code;}};export function object(){};export function fail(code){throw new ReleaseError(code);}",
    );
    fs.writeFileSync(
      path.join(
        destination,
        "node_modules/@foundation/release-contracts/index.js",
      ),
      fault === "constructor"
        ? "export class ReleaseError extends Error{};export function validateHealthCommit(){};"
        : "export {ReleaseError} from './validation.js';export function validateHealthCommit(){};",
    );
    fs.writeFileSync(
      path.join(destination, "node_modules/@foundation/boot/index.js"),
      `export class BootError extends Error{constructor(code){super(code);this.code=code;}};
export function createNativeBoot(binding){const names=['getState','markHostReady','beginRelease','markRelease'];if(names.some(n=>typeof binding[n]!=='function'))throw new BootError('capability-unavailable');const call=async(name,...args)=>{try{return await binding[name](...args)}catch(error){${fault === "native-error" ? "throw error;" : fault === "fallback" ? "return {};" : "throw new BootError('native-unavailable');"}}};return{attach:()=>call('getState'),markHostReady:()=>call('markHostReady'),beginRelease:(ticket)=>call('beginRelease',ticket),markRelease:(ticket,ok)=>call('markRelease',ticket,ok)}};`,
    );
    if (fault === "resolution") {
      const nested = path.join(
        destination,
        "node_modules/@foundation/boot/node_modules/@foundation/release-contracts",
      );
      fs.mkdirSync(nested, { recursive: true });
      fs.writeFileSync(
        path.join(nested, "package.json"),
        JSON.stringify({
          name: "@foundation/release-contracts",
          version: "0.1.0-next.0",
          main: "./index.js",
        }),
      );
      fs.writeFileSync(path.join(nested, "index.js"), "");
    }
  }
}
function lockFixture(destination, plan) {
  const direct = Object.fromEntries(
    plan.directPackages.map((p) => [p.name, p.version]),
  );
  fs.writeFileSync(
    path.join(destination, "package.json"),
    JSON.stringify({ name: "unit", type: "module", dependencies: direct }),
  );
  const lock = {
    lockfileVersion: 3,
    packages: { "": { name: "unit", dependencies: direct } },
  };
  for (const p of plan.packages) {
    fixturePackage(destination, p);
    lock.packages["node_modules/" + p.name] = {
      version: p.version,
      integrity: p.integrity,
      resolved: registry + "/" + p.name + "/-/fixture.tgz",
    };
  }
  return lock;
}

test("CLI profiles are explicit, mutually exclusive and reject trailing ignored flags", () => {
  assert.deepEqual(parseConsumerProfile([]), {
    nodeConsumers: false,
    minimalSession: false,
    minimalBoot: false,
  });
  assert.equal(parseConsumerProfile(["--node-consumers"]).nodeConsumers, true);
  assert.equal(
    parseConsumerProfile(["--minimal-session-consumers"]).minimalSession,
    true,
  );
  assert.equal(
    parseConsumerProfile(["--minimal-boot-consumers"]).minimalBoot,
    true,
  );
  for (const flags of [
    ["--minimal-boot-consumers", "--minimal-session-consumers"],
    ["--node-consumers", "--minimal-boot-consumers"],
    ["--minimal-boot-consumers", "--minimal-boot-consumers"],
    ["--unknown"],
  ])
    assert.throws(() => parseConsumerProfile(flags), /consumer profile/);
  assert.throws(
    () =>
      nodeConsumerPlan(packages, { minimalBoot: true, minimalSession: true }),
    /mutually exclusive/,
  );
});
test("Boot has one exact direct dependency and only the two-package closure", () => {
  const plan = nodeConsumerPlan(packages, { minimalBoot: true });
  assert.deepEqual(
    plan.directPackages.map((p) => p.name),
    ["@foundation/boot"],
  );
  assert.deepEqual(
    plan.packages.map((p) => p.name),
    ["@foundation/boot", "@foundation/release-contracts"],
  );
  assert.equal(plan.publicSessionStorageImports, false);
  assert.equal(plan.publicBootContractsImports, true);
  assert.throws(
    () =>
      nodeConsumerPlan(
        packages.filter((p) => p.name !== "@foundation/release-contracts"),
        { minimalBoot: true },
      ),
    /Missing frozen closure/,
  );
});
test("Session retains exactly its four packages and full profile adds Boot only when present", () => {
  const session = nodeConsumerPlan(packages, { minimalSession: true });
  assert.deepEqual(
    session.directPackages.map((p) => p.name),
    ["@foundation/session", "@foundation/scoped-storage"],
  );
  assert.equal(session.packages.length, 4);
  assert.equal(session.publicBootContractsImports, false);
  assert.equal(session.publicSessionStorageImports, true);
  const all = nodeConsumerPlan(packages);
  assert.equal(all.packages.length, 7);
  assert(all.publicBootContractsImports && all.publicSessionStorageImports);
  assert.equal(
    nodeConsumerPlan(
      packages.filter(
        (p) =>
          !["@foundation/boot", "@foundation/release-contracts"].includes(
            p.name,
          ),
      ),
    ).publicBootContractsImports,
    false,
  );
  assert.throws(
    () => nodeConsumerPlan([...packages, packages[0]]),
    /Duplicate frozen/,
  );
});
for (const options of [{ minimalBoot: true }, { minimalSession: true }, {}])
  test(
    "lock verifies exact URL/SRI/direct dependency/singleton boundary " +
      JSON.stringify(options),
    () =>
      temporary((directory) => {
        const plan = nodeConsumerPlan(packages, options),
          lock = lockFixture(directory, plan);
        assert.equal(
          Object.keys(
            verifyNodeConsumerLock(directory, plan, registry, lock)
              .installedPackages,
          ).length,
          plan.packages.length,
        );
        const p = plan.packages[0],
          key = "node_modules/" + p.name;
        for (const patch of [
          { integrity: "sha512-wrong" },
          { version: "99.0.0" },
          { resolved: "https://public.invalid/x.tgz" },
          { link: true },
        ]) {
          const bad = structuredClone(lock);
          Object.assign(bad.packages[key], patch);
          assert.throws(
            () => verifyNodeConsumerLock(directory, plan, registry, bad),
            /exact registry version\/SRI/,
          );
        }
        const wrongDirect = structuredClone(lock);
        wrongDirect.packages[""].dependencies.extra = "1.0.0";
        assert.throws(
          () => verifyNodeConsumerLock(directory, plan, registry, wrongDirect),
          /direct dependencies/,
        );
        const extra = structuredClone(lock);
        extra.packages["node_modules/react"] = { version: "19.0.0" };
        if (plan.minimal)
          assert.throws(
            () => verifyNodeConsumerLock(directory, plan, registry, extra),
            /non-closure/,
          );
        const singleton = plan.packages.find((p) =>
          ["@foundation/core", "@foundation/boot"].includes(p.name),
        );
        const duplicate = structuredClone(lock);
        duplicate.packages[
          "node_modules/nested/node_modules/" + singleton.name
        ] = duplicate.packages["node_modules/" + singleton.name];
        assert.throws(
          () => verifyNodeConsumerLock(directory, plan, registry, duplicate),
          /singleton|non-closure/,
        );
      }),
  );
test("physical symlink and installed manifest identity cannot hide behind a valid lock", () =>
  temporary((directory) => {
    const plan = nodeConsumerPlan(packages, { minimalBoot: true }),
      lock = lockFixture(directory, plan),
      location = path.join(directory, "node_modules/@foundation/boot");
    fs.writeFileSync(
      path.join(location, "package.json"),
      JSON.stringify({ name: "@foundation/boot", version: "wrong" }),
    );
    assert.throws(
      () => verifyNodeConsumerLock(directory, plan, registry, lock),
      /Installed package identity/,
    );
    fs.rmSync(location, { recursive: true });
    const target = path.join(directory, "linked");
    fs.mkdirSync(target);
    fs.symlinkSync(target, location);
    assert.throws(
      () => verifyNodeConsumerLock(directory, plan, registry, lock),
      /exact registry version\/SRI/,
    );
  }));
for (const [name, options] of [
  ["boot", { minimalBoot: true }],
  ["session", { minimalSession: true }],
  ["all", {}],
])
  test(
    "generated " +
      name +
      " public probe executes against synthetic JS-port fixtures only",
    () =>
      temporary((directory) => {
        const plan = nodeConsumerPlan(packages, options);
        probeFixtures(directory, plan);
        fs.writeFileSync(
          path.join(directory, "probe.mjs"),
          nodeConsumerProbe(plan),
        );
        const result = spawnSync(process.execPath, ["probe.mjs"], {
          cwd: directory,
          encoding: "utf8",
        });
        assert.equal(result.status, 0, result.stderr);
        const receipt = JSON.parse(result.stdout);
        assert.equal(
          receipt.publicBootContractsImports,
          plan.publicBootContractsImports,
        );
        assert.equal(
          receipt.publicSessionStorageImports,
          plan.publicSessionStorageImports,
        );
        assert.equal(receipt.nativeBuild, false);
        if (plan.publicBootContractsImports)
          assert.equal(receipt.requiredBindingNativeErrorFence.length, 4);
      }),
  );
for (const fault of ["constructor", "resolution", "native-error", "fallback"])
  test("generated Boot probe rejects " + fault + " regression", () =>
    temporary((directory) => {
      const plan = nodeConsumerPlan(packages, { minimalBoot: true });
      probeFixtures(directory, plan, fault);
      fs.writeFileSync(
        path.join(directory, "probe.mjs"),
        nodeConsumerProbe(plan),
      );
      const result = spawnSync(process.execPath, ["probe.mjs"], {
        cwd: directory,
        encoding: "utf8",
      });
      assert.notEqual(result.status, 0, "Broken fixture should be rejected");
      assert.match(result.stderr, /AssertionError|ERR_ASSERTION/);
    }),
  );
test("two isolated minimal Boot consumer commands use ordinary install then byte-stable ci", () =>
  temporary((directory) => {
    const scratch = path.join(directory, "scratch"),
      output = path.join(directory, "output");
    fs.mkdirSync(scratch);
    fs.mkdirSync(output);
    const calls = [];
    const run = (name, args, cwd) => {
      calls.push({ name, args, cwd });
      if (name.startsWith("node-install-")) {
        const initial = JSON.parse(
          fs.readFileSync(path.join(cwd, "package.json")),
        );
        assert.deepEqual(initial.dependencies, {});
        const plan = nodeConsumerPlan(packages, { minimalBoot: true });
        const lock = lockFixture(cwd, plan);
        fs.writeFileSync(
          path.join(cwd, "package-lock.json"),
          JSON.stringify(lock),
        );
      }
      return "";
    };
    const result = verifyNodeConsumers({
      scratch,
      output,
      registry,
      packages,
      run,
      minimalBoot: true,
    });
    assert.equal(result.length, 2);
    assert.notEqual(calls[0].cwd, calls[3].cwd);
    for (const suffix of ["a", "b"]) {
      const install = calls.find((c) => c.name === "node-install-" + suffix);
      assert.deepEqual(install.args, [
        "install",
        "--save-exact",
        "@foundation/boot@0.1.0-next.0",
        "--registry",
        registry,
        "--no-audit",
        "--no-fund",
      ]);
      const ci = calls.find((c) => c.name === "node-ci-" + suffix);
      assert.deepEqual(ci.args, ["ci", "--no-audit", "--no-fund"]);
      const source = JSON.parse(
        fs.readFileSync(
          path.join(
            output,
            "node-consumer-" + suffix + "-execution-source.json",
          ),
        ),
      );
      assert.equal(source.profile, "ordinary-boot-minimal-closure");
      assert(
        !source.probe.utf8Source.includes(
          "await import('@foundation/session')",
        ),
      );
    }
    assert(
      result.every(
        (c) =>
          c.publicBootContractsImports &&
          !c.publicSessionStorageImports &&
          Object.keys(c.installedPackages).length === 2,
      ),
    );
  }));
test("npm ci lock mutation prevents a green consumer receipt", () =>
  temporary((directory) => {
    const scratch = path.join(directory, "scratch"),
      output = path.join(directory, "output");
    fs.mkdirSync(scratch);
    fs.mkdirSync(output);
    const run = (name, args, cwd) => {
      if (name.startsWith("node-install-")) {
        const lock = lockFixture(
          cwd,
          nodeConsumerPlan(packages, { minimalBoot: true }),
        );
        fs.writeFileSync(
          path.join(cwd, "package-lock.json"),
          JSON.stringify(lock),
        );
      }
      if (name.startsWith("node-ci-"))
        fs.appendFileSync(path.join(cwd, "package-lock.json"), " ");
    };
    assert.throws(
      () =>
        verifyNodeConsumers({
          scratch,
          output,
          registry,
          packages,
          run,
          minimalBoot: true,
        }),
      /ci changed frozen consumer lock/,
    );
  }));

test("actual verify CLI rejects two minimal flags before creating output or registry state", () =>
  temporary((directory) => {
    const output = path.join(directory, "must-not-create");
    const result = spawnSync(
      process.execPath,
      [
        fileURLToPath(new URL("./verify.mjs", import.meta.url)),
        path.join(directory, "not-packages"),
        output,
        "--minimal-session-consumers",
        "--minimal-boot-consumers",
      ],
      { encoding: "utf8" },
    );
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /Select exactly one consumer profile/);
    assert.equal(fs.existsSync(output), false);
  }));
test("minimal lock cannot conceal an extraneous physical React/native/tool package", () =>
  temporary((directory) => {
    const plan = nodeConsumerPlan(packages, { minimalBoot: true }),
      lock = lockFixture(directory, plan);
    for (const name of [
      "react",
      "@foundation/native-boot",
      "some-build-tool",
    ]) {
      const target = path.join(directory, "node_modules", name);
      fs.mkdirSync(target, { recursive: true });
      assert.throws(
        () => verifyNodeConsumerLock(directory, plan, registry, lock),
        /physical node_modules/,
      );
      fs.rmSync(target, { recursive: true });
    }
  }));
