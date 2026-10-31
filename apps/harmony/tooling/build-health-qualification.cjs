/** Owned local qualification only. Uses the existing project/caches; default
 * sources/rawfiles are restored by exact SHA guards before returning. No install,
 * data reset, key reset, TLS override or release signing operation occurs here. */
const fs = require("node:fs"),
  path = require("node:path"),
  crypto = require("node:crypto"),
  { spawnSync } = require("node:child_process"),
  { pathToFileURL } = require("node:url");
const app = path.resolve(__dirname, ".."),
  repo = path.resolve(app, "../..");
const appId = "com.playlet.foundation.harmony.healthqualification.r1";
const sha = (data) => crypto.createHash("sha256").update(data).digest("hex");
const canonical = (value) =>
  value === null || typeof value !== "object"
    ? JSON.stringify(value)
    : Array.isArray(value)
      ? "[" + value.map(canonical).join(",") + "]"
      : "{" +
        Object.keys(value)
          .sort()
          .map((k) => JSON.stringify(k) + ":" + canonical(value[k]))
          .join(",") +
        "}";
async function main() {
  if (process.env.FOUNDATION_OWNED_HEALTH_QUALIFICATION !== appId)
    throw Error("Explicit owned application identity required");
  const round = process.env.FOUNDATION_QUALIFICATION_ROUND ?? "r1";
  if (!/^r[1-9][0-9]*$/.test(round)) throw Error("Invalid qualification round");
  const output = path.join(
    repo,
    "artifacts/foundation-v2/harmony-health-qualification-20261031",
    round,
  );
  fs.mkdirSync(output, { recursive: true });
  const owned = path.join(app, ".health-qualification-r1");
  fs.mkdirSync(owned, { recursive: true, mode: 0o700 });
  const keyPath = path.join(owned, "test-signer.pem");
  let privateKey;
  if (fs.existsSync(keyPath)) {
    if (
      !fs.lstatSync(keyPath).isFile() ||
      fs.lstatSync(keyPath).isSymbolicLink()
    )
      throw Error("Invalid owned signer");
    privateKey = crypto.createPrivateKey(fs.readFileSync(keyPath));
  } else {
    privateKey = crypto.generateKeyPairSync("ec", {
      namedCurve: "prime256v1",
    }).privateKey;
    fs.writeFileSync(
      keyPath,
      privateKey.export({ format: "pem", type: "pkcs8" }),
      { flag: "wx", mode: 0o600 },
    );
  }
  const publicKey = crypto
    .createPublicKey(privateKey)
    .export({ format: "der", type: "spki" })
    .toString("base64");
  const sign = (value) => ({
    algorithm: "ecdsa-p256-sha256",
    keyId: "qualification",
    value: crypto
      .sign("sha256", Buffer.from(canonical(value)), privateKey)
      .toString("base64"),
  });
  const artifactAPI = await import(
    pathToFileURL(
      path.join(repo, "packages/module-contracts/artifact-manifest.mjs"),
    )
  );
  const originalIndex = fs.readFileSync(
    path.join(app, "index.production.js"),
    "utf8",
  );
  const nativeBase = "harmony/entry/src/main/ets/foundation/";
  const closureFiles = [
    "index.production.js",
    "release/ReleaseModuleRegistry.js",
    "release/ReleaseModuleSlots.js",
    "release/ReleaseModuleResourceSample.js",
    nativeBase + "FoundationReleaseRuntime.ets",
    nativeBase + "HarmonyReleaseRealm.ets",
    nativeBase + "HarmonyReleaseAdmission.ets",
    nativeBase + "HarmonyReleaseAuthorityStore.ets",
    nativeBase + "HarmonyNativeReleaseHealth.ets",
    "harmony/entry/src/main/cpp/CMakeLists.txt",
    "harmony/entry/src/main/cpp/FoundationReleaseHealth.cpp",
    "harmony/entry/src/main/cpp/FoundationReleaseHealthComponents.h",
    "harmony/entry/src/main/cpp/FoundationReleaseRender.cpp",
  ];
  const closure = Object.fromEntries(
    closureFiles.map((p) => [p, sha(fs.readFileSync(path.join(app, p)))]),
  );
  const closureDigest = sha(canonical(closure));
  const runtime = artifactAPI.createRuntimeFingerprint(
    "harmony",
    "hermes-rnoh-0.84.4",
    "metro-js",
    {
      rn: sha(
        fs.readFileSync(
          path.join(app, "node_modules/react-native/package.json"),
        ),
      ),
      engine: sha(
        fs.readFileSync(
          path.join(
            app,
            "node_modules/@react-native-oh/react-native-harmony/react_native_openharmony.har",
          ),
        ),
      ),
      nativeDependencies: closureDigest,
      codegen: sha(
        fs.readFileSync(
          path.join(app, "harmony/entry/src/main/cpp/FoundationPackage.h"),
        ),
      ),
      sharedDependencies: sha(
        fs.readFileSync(path.join(app, ".release-build/production.graph.json")),
      ),
      configuration: sha(
        canonical({
          appId,
          publicKey,
          purpose: "owned-native-health-qualification",
        }),
      ),
    },
  );
  const host = {
    platform: "harmony",
    engineId: runtime.engineId,
    bundleFormat: "metro-js",
    runtimeId: runtime.runtimeId,
    runtimeScope: "build-inputs",
    basePackageFingerprint: closureDigest,
    sdkVersion: "1.0.0",
    sdkCapabilities: [],
    osApi: 23,
  };
  const scope = { appId, environment: "production", channel: "qualification" };
  const policy = {
    schemaVersion: 1,
    enabled: true,
    scope,
    host,
    audienceId: "foundation-health-qualification",
    releaseOrigin: "https://healthqualification.invalid",
    trustedArtifactOrigins: ["https://healthqualification.invalid"],
    releasePublicKeys: { qualification: publicKey },
    artifactPublicKeys: { qualification: publicKey },
  };
  const control = JSON.parse(
    fs.readFileSync(
      path.join(app, "harmony/production/release-control-config.json"),
      "utf8",
    ),
  );
  control.enabled = true;
  control.scope = {
    ...scope,
    platform: "harmony",
    audienceId: "foundation-health-qualification-config",
  };
  control.publicKeys = { qualification: publicKey };
  const artifacts = [];
  const blobs = [];
  for (const module of ["module-a", "module-b"]) {
    const dir = path.join(app, ".release-build/artifacts", module);
    const { sdkVersion, osApi, ...metadata } = host;
    const manifest = artifactAPI.createArtifactManifest(dir, {
      ...metadata,
      moduleId: module,
      moduleVersion: "1.0.0",
      buildId: "owned-health-qualification-r1",
      entry: module + ".bundle.js",
      routes: ["/qualification"],
      dependencies: module === "module-b" ? { "module-a": "1.0.0" } : {},
      sdkVersionRange: "^1.0.0",
    });
    artifacts.push({ manifest, signature: sign(manifest) });
    blobs.push({
      manifest,
      files: manifest.files.map((file) => ({
        path: file.path,
        base64: fs.readFileSync(path.join(dir, file.path)).toString("base64"),
      })),
    });
  }
  const spec = {
    schemaVersion: 1,
    buildSource: closureDigest,
    variants: {
      harmony: {
        runtimeId: host.runtimeId,
        host,
        artifacts: Object.fromEntries(
          artifacts.map((a) => [a.manifest.moduleId, a.manifest.artifactId]),
        ),
      },
    },
  };
  const releaseId = "r-" + sha(canonical(spec));
  const combo = {
    schemaVersion: 1,
    ...scope,
    generation: 1,
    releaseId,
    platform: "harmony",
    runtimeId: host.runtimeId,
    spec,
    releaseSignature: sign({
      schemaVersion: 1,
      appId,
      environment: scope.environment,
      releaseId,
      spec,
    }),
    artifacts,
  };
  const now =
    Number(process.env.FOUNDATION_QUALIFICATION_DEVICE_SECONDS) * 1000;
  if (!Number.isSafeInteger(now) || now < 1700000000000)
    throw Error("Actual device seconds required");
  const payload = {
    schemaVersion: 1,
    ...control.scope,
    runtimeId: host.runtimeId,
    declarationSha256: sha(canonical(control.declaration)),
    revision: 1,
    issuedAt: now - 1000,
    expiresAt: now + 21600000,
    config: {
      features: {},
      disabledModules: [],
      disableMode: "new-entry-and-next-restart",
    },
  };
  const candidate = { payload, signature: sign(payload) };
  const material = { policy, combo, blobs, candidate };
  const helper = `import {canonicalJson} from '@foundation/module-runtime';\nconst material=${JSON.stringify(material)};\nexport const qualificationConfiguration={session:{appId:${JSON.stringify(appId)},environment:'production',baseUrl:'https://healthqualification.invalid/',authProvider:{validate:async()=>{throw Error('qualification-auth-not-requested');},refresh:async()=>{throw Error('qualification-auth-not-requested');}}},release:{credentials:async()=>({audienceId:material.policy.audienceId,expiresAt:Date.now()+3600000,token:'owned-qualification-metadata-token'}),policyCandidate:async()=>material.candidate}};\nexport async function seedQualification(getNative,refresh=false){const f=getNative('FoundationFiles'),s=getNative('FoundationSecurity'),app=await getNative('FoundationAppInfo').getInfo({protocolVersion:1});if(app.appId!==material.policy.scope.appId)throw Error('owned-qualification-app-id');const scope=await s.sha256(canonicalJson(material.policy.scope)),target='pointers/release-combos/'+scope+'.json';const existingRaw=await f.readText(target);let before=existingRaw?JSON.parse(existingRaw).state:null;if(before&&(!refresh||before.decisionReleaseId===material.combo.releaseId))return;if(before&&(before.launching||before.failureCommit||before.healthCommit||before.policyCancellation))throw Error('owned-qualification-unsettled');for(const artifact of material.combo.artifacts){const blob=material.blobs.find(b=>b.manifest.moduleId===artifact.manifest.moduleId),stage='staging/health-qualification-'+artifact.manifest.moduleId;await f.mkdir(stage);for(const file of blob.files)await f.writeBase64(stage+'/'+file.path,file.base64);await f.writeTextAtomic(stage+'/signed-artifact.json',canonicalJson(artifact));await f.moveDirectory(stage,'installed/release/'+artifact.manifest.moduleId+'/'+artifact.manifest.artifactId.slice(7));}const generation=(before?.maxGeneration??0)+1;const combo={...material.combo,generation};const state=before?{...before,revision:before.revision+1,maxGeneration:generation,decisionReleaseId:combo.releaseId,candidate:combo.releaseId,records:{...before.records,[combo.releaseId]:combo}}:{schemaVersion:1,revision:1,maxGeneration:generation,decisionReleaseId:combo.releaseId,current:null,previous:null,candidate:combo.releaseId,launching:null,records:{[combo.releaseId]:combo}};const domain=await s.sha256(canonicalJson({domain:'harmony-release-combo-v1',scope:material.policy.scope}));const seal=await s.seal(domain,canonicalJson(state));await s.write('harmony-release-enroll-v1',scope,canonicalJson({schemaVersion:1,scopeKey:scope,installationId:app.installationId}));await f.writeTextAtomic(target,canonicalJson({state,seal}));}\n`;
  const seedPath = path.join(owned, "seed.js");
  fs.writeFileSync(seedPath, helper, { mode: 0o600 });
  const mutations = new Map();
  function change(relative, transform) {
    const p = path.join(app, relative),
      before = fs.readFileSync(p),
      after = Buffer.from(transform(before.toString()));
    mutations.set(p, { before, after, relative });
    fs.writeFileSync(p, after);
  }
  const generated = [
    "harmony/entry/src/production/resources/rawfile/release/base.bundle.js",
    "harmony/entry/src/production/resources/rawfile/harmony-release-config.json",
    "harmony/entry/src/production/resources/rawfile/harmony-release-control-config.json",
    "harmony/entry/src/production/resources/rawfile/harmony-release-layout.json",
  ];
  const generatedBackups = new Map(
    generated.map((p) => [
      p,
      fs.existsSync(path.join(app, p))
        ? fs.readFileSync(path.join(app, p))
        : null,
    ]),
  );
  let buildStatus = 1;
  const restored = [];
  try {
    change("harmony/AppScope/app.json5", (s) =>
      s.replace('"com.playlet.foundation.harmony"', JSON.stringify(appId)),
    );
    change(
      "harmony/production/release-config.json",
      () => JSON.stringify(policy, null, 2) + "\n",
    );
    change(
      "harmony/production/release-control-config.json",
      () => JSON.stringify(control, null, 2) + "\n",
    );
    change(
      "production-host-config.js",
      () =>
        `export {qualificationConfiguration as productionHostConfiguration} from './.health-qualification-r1/seed.js';\n`,
    );
    change(
      "index.production.js",
      (s) =>
        `import {seedQualification} from './.health-qualification-r1/seed.js';\n` +
        s
          .replace(
            "await markHarmonyHostReady(getNative);",
            "await markHarmonyHostReady(getNative);await seedQualification(getNative);",
          )
          .replace(
            "await release.reconcileNativeHealth();",
            "await release.reconcileNativeHealth();await seedQualification(getNative,true);",
          )
          .replace(
            "await release.synchronize(controller.signal).catch(() => {});",
            "/* Offline signed qualification cache was installed natively above. */",
          )
          .replace(
            '() => alive && setStatus("Host recovery or configuration required")',
            '(error) => { console.error("Owned qualification failure", String(error?.message ?? error)); return alive && setStatus("Host recovery or configuration required"); }',
          )
          .replace(
            'native: getNative("FoundationReleaseRuntime")',
            'healthReportSender:async()=>{throw Error("owned-qualification-offline");},native: getNative("FoundationReleaseRuntime")',
          ),
    );
    change(
      "harmony/entry/src/main/cpp/CMakeLists.txt",
      (s) =>
        s.replace(
          'add_subdirectory("${RNOH_CPP_DIR}" ./rn)',
          'set(ENABLE_COMPILE_OPTIMIZATIONS ON CACHE BOOL "Restore official SDK default" FORCE)\nadd_subdirectory("${RNOH_CPP_DIR}" ./rn)',
        ) +
        "\ntarget_compile_definitions(rnoh_app PRIVATE FOUNDATION_NATIVE_HEALTH_QUALIFICATION_DIAGNOSTICS=1)\ntarget_compile_definitions(foundation_release_health PRIVATE FOUNDATION_NATIVE_HEALTH_QUALIFICATION_DIAGNOSTICS=1)\n",
    );
    fs.writeFileSync(
      path.join(output, "qualification-inputs.json"),
      JSON.stringify(
        {
          appId,
          publicKeySHA256: sha(Buffer.from(publicKey, "base64")),
          closure,
          declaredRuntime: runtime,
          qualificationOnly: true,
          noCompatibilityOrHardwareAttestation: true,
          releaseId,
          sourceMutations: [...mutations.values()].map((v) => ({
            path: v.relative,
            defaultSHA256: sha(v.before),
            qualificationSHA256: sha(v.after),
          })),
          helperSHA256: sha(helper),
        },
        null,
        2,
      ) + "\n",
    );
    const fd = fs.openSync(path.join(output, "build.log"), "w");
    const child = spawnSync(
      path.join(repo, "tools/with-node24.sh"),
      [path.join(app, "build-production.sh")],
      { cwd: repo, env: process.env, stdio: ["ignore", fd, fd] },
    );
    fs.closeSync(fd);
    buildStatus = child.status ?? 1;
    if (buildStatus !== 0)
      throw Error("Qualification build failed; see build.log");
    const hap = path.join(
        app,
        "harmony/entry/build/production/outputs/production/entry-production-unsigned.hap",
      ),
      target = path.join(output, "health-qualification-r1-unsigned.hap");
    if (fs.existsSync(target))
      throw Error("Qualification archive already exists; do not overwrite");
    fs.copyFileSync(hap, target, fs.constants.COPYFILE_EXCL);
    fs.writeFileSync(
      path.join(output, "hap.json"),
      JSON.stringify(
        {
          appId,
          path: target,
          sha256: sha(fs.readFileSync(target)),
          signed: false,
          qualificationOnly: true,
        },
        null,
        2,
      ) + "\n",
    );
  } finally {
    for (const [p, v] of [...mutations].reverse()) {
      if (sha(fs.readFileSync(p)) !== sha(v.after))
        throw Error(
          "Parallel source mutation: refusing overwrite " + v.relative,
        );
      fs.writeFileSync(p, v.before);
      restored.push({
        path: v.relative,
        sha256: sha(fs.readFileSync(p)),
        restoredToExactDefaultSHA256: sha(v.before) === sha(fs.readFileSync(p)),
      });
    }
    for (const [p, b] of generatedBackups) {
      if (b === null) {
        try {
          fs.unlinkSync(path.join(app, p));
        } catch (e) {
          if (e.code !== "ENOENT") throw e;
        }
      } else fs.writeFileSync(path.join(app, p), b);
    }
    fs.writeFileSync(
      path.join(output, "restored-sources.json"),
      JSON.stringify({ buildStatus, restored }, null, 2) + "\n",
    );
  }
  console.log(JSON.stringify({ appId, output, buildStatus, restored: true }));
}
if (require.main === module)
  main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
