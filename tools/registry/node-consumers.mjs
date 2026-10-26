import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";

const sessionClosure = [
  "@foundation/session",
  "@foundation/scoped-storage",
  "@foundation/core",
  "@foundation/image",
];
const bootClosure = ["@foundation/boot", "@foundation/release-contracts"];

/** Validate flags before verify.mjs creates state, starts a server or publishes. */
export function parseConsumerProfile(flags) {
  const allowed = [
    "--node-consumers",
    "--minimal-session-consumers",
    "--minimal-boot-consumers",
  ];
  if (flags.length > 1) throw Error("Select exactly one consumer profile");
  if (flags.length && !allowed.includes(flags[0]))
    throw Error("Unknown consumer profile");
  return {
    nodeConsumers: flags.length === 1,
    minimalSession: flags[0] === "--minimal-session-consumers",
    minimalBoot: flags[0] === "--minimal-boot-consumers",
  };
}

export function nodeConsumerPlan(
  packages,
  { minimalSession = false, minimalBoot = false } = {},
) {
  if (minimalSession && minimalBoot)
    throw Error("Minimal consumer profiles are mutually exclusive");
  const names = packages.map((item) => item.name);
  if (new Set(names).size !== names.length)
    throw Error("Duplicate frozen package identity");
  const selected = minimalBoot
    ? bootClosure
    : minimalSession
      ? sessionClosure
      : names;
  for (const name of selected)
    if (!names.includes(name))
      throw Error("Missing frozen closure package: " + name);
  const actualPackages = packages.filter((item) =>
    selected.includes(item.name),
  );
  const publicSessionStorageImports = !minimalBoot;
  const publicBootContractsImports =
    minimalBoot || (!minimalSession && names.includes("@foundation/boot"));
  for (const name of [
    ...(publicSessionStorageImports ? sessionClosure : []),
    ...(publicBootContractsImports ? bootClosure : []),
  ])
    if (!selected.includes(name))
      throw Error("Public probe requires closure package: " + name);
  return {
    packages: actualPackages,
    directPackages: minimalBoot
      ? actualPackages.filter((p) => p.name === "@foundation/boot")
      : minimalSession
        ? sessionClosure
            .slice(0, 2)
            .map((name) => actualPackages.find((p) => p.name === name))
        : actualPackages,
    minimal: minimalBoot || minimalSession,
    profile: minimalBoot
      ? "ordinary-boot-minimal-closure"
      : minimalSession
        ? "ordinary-session-scoped-storage-minimal-closure"
        : "ordinary-node-exact-dependencies",
    publicSessionStorageImports,
    publicBootContractsImports,
  };
}

export function nodeConsumerProbe({
  publicSessionStorageImports,
  publicBootContractsImports,
}) {
  return `import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
const root=createRequire(import.meta.url);
const exportsChecked={};
const evidence={status:'PASSED',nativeBuild:false,nativePortsOnly:true,publicSessionStorageImports:${publicSessionStorageImports},publicBootContractsImports:${publicBootContractsImports}};
${
  publicSessionStorageImports
    ? `
const {ModuleScope}=await import('@foundation/core');
const {SessionManager}=await import('@foundation/session');
const session=createRequire(root.resolve('@foundation/session'));
assert.equal(session.resolve('@foundation/core'),root.resolve('@foundation/core'));
assert.equal(session.resolve('@foundation/scoped-storage'),root.resolve('@foundation/scoped-storage'));
const manager=new SessionManager({id:'registry',store:{write:async()=>{},clear:async()=>{}},cleanup:async()=>{},refresh:async()=>({accessToken:'test-only'}),refreshTimeoutMs:100});
assert.ok(manager.scope instanceof ModuleScope);
for(const name of ['@foundation/session','@foundation/session/restoration','@foundation/session/fenced-v2','@foundation/session/storage-cleanup','@foundation/session/image-cleanup','@foundation/scoped-storage']) exportsChecked[name]=Object.keys(await import(name)).sort();
evidence.coreClassIdentity=true;
evidence.storageResolutionIdentity=true;
`
    : ""
}
${
  publicBootContractsImports
    ? `
const {createNativeBoot,BootError}=await import('@foundation/boot');
const {ReleaseError,validateHealthCommit}=await import('@foundation/release-contracts');
const {ReleaseError:ValidationError,object,fail}=await import('@foundation/release-contracts/validation');
assert.equal(typeof createNativeBoot,'function');
assert.equal(typeof BootError,'function');
assert.strictEqual(ReleaseError,ValidationError);
const bootRequire=createRequire(root.resolve('@foundation/boot'));
const leafRequire=createRequire(root.resolve('@foundation/release-contracts'));
assert.equal(bootRequire.resolve('@foundation/release-contracts'),root.resolve('@foundation/release-contracts'));
assert.equal(leafRequire.resolve('./validation.js'),root.resolve('@foundation/release-contracts/validation'));
object({},[]);
assert.throws(()=>fail('registry-validation'),error=>error instanceof ReleaseError && error.code==='registry-validation');
validateHealthCommit({kind:'healthy',scopeKey:'a'.repeat(64),releaseId:'r-'+'b'.repeat(64),id:'launch',generation:1,bootId:'registry-boot',status:'pending'});
const required=['getState','markHostReady','beginRelease','markRelease'];
const state={schemaVersion:1,revision:1,bootId:'registry-boot',hostFailures:0,hostPending:false,recoveryRequired:false,blockedReleaseIds:[],reason:'normal'};
const ticket={releaseId:'r-'+'b'.repeat(64),id:'launch',generation:1};
for(const method of required){
 const calls=[];
 const binding=Object.fromEntries(required.map(name=>[name,async()=>{calls.push(name);if(name===method)throw Error('private-port-error');return structuredClone(state);} ]));
 const boot=createNativeBoot(binding);
 const invoke=method==='getState'?()=>boot.attach():async()=>{await boot.attach();return method==='markHostReady'?boot.markHostReady():method==='beginRelease'?boot.beginRelease(ticket):boot.markRelease(ticket,false);};
 await assert.rejects(invoke,error=>error instanceof BootError && error.code==='native-unavailable' && !error.message.includes('private-port-error'));
 assert.deepEqual(calls,method==='getState'?['getState']:['getState',method]);
 const incomplete={...binding};delete incomplete[method];
 assert.throws(()=>createNativeBoot(incomplete),error=>error instanceof BootError && error.code==='capability-unavailable');
}
for(const name of ['@foundation/boot','@foundation/release-contracts','@foundation/release-contracts/validation']) exportsChecked[name]=Object.keys(await import(name)).sort();
evidence.releaseErrorConstructorIdentity=true;
evidence.bootLeafResolutionIdentity=true;
evidence.validationResolutionIdentity=true;
evidence.requiredBindingNativeErrorFence=required;
`
    : ""
}
assert.ok(Object.values(exportsChecked).every(keys=>keys.length));
console.log(JSON.stringify({...evidence,exportsChecked},null,2));\n`;
}

/** Ordinary npm lock/physical checks; minimal profiles allow exactly the expected closure. */
export function verifyNodeConsumerLock(destination, plan, registry, lock) {
  const manifest = JSON.parse(
    fs.readFileSync(path.join(destination, "package.json")),
  );
  const expectedDirect = Object.fromEntries(
    plan.directPackages.map((p) => [p.name, p.version]),
  );
  if (
    JSON.stringify(Object.entries(manifest.dependencies ?? {}).sort()) !==
      JSON.stringify(Object.entries(expectedDirect).sort()) ||
    JSON.stringify(
      Object.entries(lock.packages?.[""]?.dependencies ?? {}).sort(),
    ) !== JSON.stringify(Object.entries(expectedDirect).sort())
  )
    throw Error("Ordinary consumer direct dependencies differ from profile");
  const expectedLocations = plan.packages.map((p) => "node_modules/" + p.name);
  if (
    plan.minimal &&
    JSON.stringify(Object.keys(lock.packages).filter(Boolean).sort()) !==
      JSON.stringify(expectedLocations.sort())
  )
    throw Error(
      "Minimal closure unexpectedly installed non-closure dependencies",
    );
  if (plan.minimal) {
    const installedLocations = [];
    const modules = path.join(destination, "node_modules");
    for (const name of fs.readdirSync(modules)) {
      if (name === ".package-lock.json") continue;
      if (
        name === ".bin" &&
        fs.readdirSync(path.join(modules, name)).length === 0
      )
        continue;
      if (name.startsWith("@")) {
        for (const child of fs.readdirSync(path.join(modules, name)))
          installedLocations.push("node_modules/" + name + "/" + child);
      } else installedLocations.push("node_modules/" + name);
    }
    if (
      JSON.stringify(installedLocations.sort()) !==
      JSON.stringify(expectedLocations.sort())
    )
      throw Error(
        "Minimal physical node_modules contains non-closure dependencies",
      );
  }
  const installedPackages = {};
  for (const item of plan.packages) {
    const entry = lock.packages["node_modules/" + item.name];
    const location = path.join(destination, "node_modules", item.name);
    if (
      entry?.version !== item.version ||
      entry?.integrity !== item.integrity ||
      !entry.resolved?.startsWith(registry + "/") ||
      entry.link ||
      fs.lstatSync(location).isSymbolicLink()
    )
      throw Error("Wrong exact registry version/SRI: " + item.name);
    const actual = JSON.parse(
      fs.readFileSync(path.join(location, "package.json")),
    );
    if (actual.name !== item.name || actual.version !== item.version)
      throw Error(
        "Installed package identity differs from frozen version: " + item.name,
      );
    installedPackages[item.name] = entry;
  }
  for (const [key, entry] of Object.entries(lock.packages))
    if (entry.link) throw Error("Workspace link in ordinary consumer: " + key);
  const singletons = {};
  for (const name of [
    "@foundation/core",
    "@foundation/scoped-storage",
    "@foundation/native-storage",
    ...bootClosure,
  ]) {
    if (!plan.packages.some((item) => item.name === name)) continue;
    const locations = Object.keys(lock.packages).filter(
      (key) =>
        key === "node_modules/" + name || key.endsWith("/node_modules/" + name),
    );
    if (locations.length !== 1)
      throw Error("Duplicate or missing singleton dependency: " + name);
    singletons[name] = locations;
  }
  return { installedPackages, singletons };
}

/** Registry-only ordinary Node consumers. Does not invoke generators or native tools. */
export function verifyNodeConsumers({
  scratch,
  output,
  registry,
  packages,
  run,
  minimalSession = false,
  minimalBoot = false,
}) {
  const plan = nodeConsumerPlan(packages, { minimalSession, minimalBoot });
  const consumers = [];
  for (const suffix of ["a", "b"]) {
    const destination = path.join(scratch, "node-consumer-" + suffix);
    fs.mkdirSync(destination);
    fs.writeFileSync(
      path.join(destination, "package.json"),
      JSON.stringify(
        {
          name: "foundation-registry-node-consumer-" + suffix,
          version: "0.0.1",
          private: true,
          type: "module",
          dependencies: Object.fromEntries(
            (plan.minimal ? [] : plan.directPackages).map((item) => [
              item.name,
              item.version,
            ]),
          ),
        },
        null,
        2,
      ) + "\n",
    );
    const installArgs = plan.minimal
      ? [
          "install",
          "--save-exact",
          ...plan.directPackages.map((p) => p.name + "@" + p.version),
          "--registry",
          registry,
          "--no-audit",
          "--no-fund",
        ]
      : ["install", "--no-audit", "--no-fund"];
    run("node-install-" + suffix, installArgs, destination);
    const initialLock = fs.readFileSync(
      path.join(destination, "package-lock.json"),
    );
    const ciArgs = ["ci", "--no-audit", "--no-fund"];
    run("node-ci-" + suffix, ciArgs, destination);
    if (
      !initialLock.equals(
        fs.readFileSync(path.join(destination, "package-lock.json")),
      )
    )
      throw Error("npm ci changed frozen consumer lock");
    const { installedPackages, singletons } = verifyNodeConsumerLock(
      destination,
      plan,
      registry,
      JSON.parse(initialLock),
    );
    const probe = nodeConsumerProbe(plan);
    fs.writeFileSync(path.join(destination, "registry-contract.mjs"), probe);
    const probeArgs = ["exec", "--", "node", "registry-contract.mjs"];
    run("node-contract-" + suffix, probeArgs, destination);
    for (const file of ["package-lock.json", "package.json"])
      fs.copyFileSync(
        path.join(destination, file),
        path.join(output, "node-consumer-" + suffix + "-" + file),
      );
    fs.writeFileSync(
      path.join(output, "node-consumer-" + suffix + "-execution-source.json"),
      JSON.stringify(
        {
          profile: plan.profile,
          commands: { install: installArgs, ci: ciArgs, probe: probeArgs },
          probe: {
            sha256: crypto.createHash("sha256").update(probe).digest("hex"),
            utf8Source: probe,
          },
          scope:
            "Ordinary installed JS exports and explicit JS native-binding ports only; no native build or OS execution",
        },
        null,
        2,
      ) + "\n",
    );
    consumers.push({
      name: "foundation-registry-node-consumer-" + suffix,
      profile: plan.profile,
      installedPackages,
      singletons,
      normalInstall: true,
      normalCi: true,
      lockUnchangedAfterCi: true,
      noWorkspaceLinks: true,
      publicSessionStorageImports: plan.publicSessionStorageImports,
      publicBootContractsImports: plan.publicBootContractsImports,
      nativeBuild: false,
    });
  }
  return consumers;
}
