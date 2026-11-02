import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { candidateSigningPolicyHash } from "@foundation/federation-build/runtime-identity";

const directory = new URL("./templates/foundation/native/", import.meta.url);
const policyNames = [
  "native-host-manifest.json",
  "host-modules.json",
  "module-host-acceptance.json",
];
const json = (value) => JSON.stringify(value, null, 2) + "\n";
const fail = (ok, message) => {
  if (!ok) throw Error(message);
};
const exact = (value, keys) =>
  value &&
  typeof value === "object" &&
  !Array.isArray(value) &&
  Object.keys(value).length === keys.length &&
  keys.every((key) => Object.hasOwn(value, key));
function readFile(directory, filename) {
  fail(
    /^[A-Za-z0-9][A-Za-z0-9._-]*\.json$/u.test(filename),
    "Invalid native policy filename",
  );
  const file = path.join(directory, filename),
    stat = fs.lstatSync(file);
  fail(
    stat.isFile() && !stat.isSymbolicLink() && stat.size <= 1048576,
    "Native policy must be a regular JSON file <= 1 MiB",
  );
  const bytes = fs.readFileSync(file),
    value = JSON.parse(bytes.toString("utf8"));
  return {
    filename,
    bytes,
    value,
    sha256: createHash("sha256").update(bytes).digest("hex"),
  };
}

/** Explicit native build inputs. No app/device discovery establishes a trusted policy. */
export function readFoundationNativePolicy(options, identity, platforms) {
  const input = options["foundation-native-policy-directory"];
  const defaults = new Map([
    [
      "native-host-manifest.json",
      json({
        schemaVersion: 1,
        hostModules: ["host-session"],
        internalModules: [],
        artifactPublicKeys: {},
        controlServices: {},
      }),
    ],
    ["host-modules.json", json({ schemaVersion: 1, modules: {} })],
    ["module-host-acceptance.json", json({ schemaVersion: 1, enabled: false })],
  ]);
  if (!input)
    return {
      enabled: false,
      resources: defaults,
      hashes: {},
      policies: {},
      inputs: [],
      reviewedFiles: new Map(),
    };
  fail(
    !platforms.includes("harmony") &&
      platforms.some((p) => p === "android" || p === "ios"),
    "Native policy directory requires Android/iOS Foundation",
  );
  fail(
    path.isAbsolute(input) &&
      fs.lstatSync(input).isDirectory() &&
      !fs.lstatSync(input).isSymbolicLink(),
    "Native policy directory must be an existing absolute directory",
  );
  const host = readFile(input, "host-policy.json");
  fail(
    exact(host.value, [
      "schemaVersion",
      "applicationId",
      "resourceProtocol",
      "authentication",
      "candidateSigningPolicies",
    ]) &&
      host.value.schemaVersion === 1 &&
      host.value.applicationId === identity &&
      host.value.resourceProtocol === 3 &&
      host.value.authentication === "anonymous-only",
    "Invalid reviewed host-policy.json; app identity and explicit V3 anonymous-only mode must match",
  );
  const selected = platforms.filter((p) => p === "android" || p === "ios");
  fail(
    exact(host.value.candidateSigningPolicies, selected),
    "Signing policies must match exactly the selected mobile platforms",
  );
  const policies = {},
    hashes = {},
    inputs = [{ file: host.filename, sha256: host.sha256 }];
  const reviewedFiles = new Map([[host.filename, host.bytes]]);
  const resources = new Map();
  for (const platform of selected) {
    const entry = host.value.candidateSigningPolicies[platform];
    fail(
      exact(entry, ["file", "hash"]) &&
        /^[a-f0-9]{64}$/u.test(entry.hash) &&
        !/^0{64}$/u.test(entry.hash),
      "Invalid explicit candidate signing policy hash",
    );
    const policy = readFile(input, entry.file);
    fail(
      policy.value.appId === identity &&
        policy.value.platform.startsWith(
          platform === "ios" ? "ios-" : "android-",
        ),
      "Candidate signing policy appId/platform mismatch",
    );
    fail(
      candidateSigningPolicyHash(policy.value) === entry.hash,
      "Candidate signing policy canonical hash mismatch",
    );
    policies[platform] = policy.value;
    hashes[platform] = entry.hash;
    inputs.push({
      file: policy.filename,
      sha256: policy.sha256,
      canonicalPolicyHash: entry.hash,
    });
    reviewedFiles.set(policy.filename, policy.bytes);
  }
  for (const name of policyNames) {
    const resource = readFile(input, name);
    // Public native policy validates the full installed schema again. Reject missing
    // host identity, internal-only grants or enabled diagnostics at generation too.
    if (name === "native-host-manifest.json") {
      fail(
        exact(resource.value, [
          "schemaVersion",
          "hostModules",
          "internalModules",
          "artifactPublicKeys",
          "controlServices",
        ]) &&
          resource.value.schemaVersion === 1 &&
          Array.isArray(resource.value.hostModules) &&
          resource.value.hostModules.includes("host-session") &&
          Array.isArray(resource.value.internalModules) &&
          (options.devtools === "true"
            ? resource.value.internalModules.length === 1 &&
              resource.value.internalModules[0] === "debug-host"
            : resource.value.internalModules.length === 0),
        "Native host policy must authorize host-session and exclude internal modules",
      );
    } else if (name === "host-modules.json") {
      fail(
        exact(resource.value, ["schemaVersion", "modules"]) &&
          resource.value.schemaVersion === 1,
        "Invalid host-modules policy",
      );
    } else {
      fail(
        exact(resource.value, ["schemaVersion", "enabled"]) &&
          resource.value.schemaVersion === 1 &&
          resource.value.enabled === false,
        "Production consumer cannot enable module acceptance diagnostics",
      );
    }
    resources.set(name, resource.bytes);
    inputs.push({ file: name, sha256: resource.sha256 });
  }
  return { enabled: true, resources, hashes, policies, inputs, reviewedFiles };
}

export function applyFoundationNativeV3(
  files,
  { name, identity, platforms, policy, bundler },
) {
  const template = (filename) =>
    fs
      .readFileSync(new URL(filename, directory), "utf8")
      .replaceAll("__IDENTITY__", identity)
      .replaceAll("__APP_NAME__", name)
      .replaceAll("__BUNDLER__", bundler)
      .replaceAll("__CANDIDATE_ENABLED__", String(policy.enabled))
      .replaceAll(
        "__ANDROID_POLICY_PLATFORM__",
        policy.policies.android?.platform ?? "",
      )
      .replaceAll(
        "__IOS_POLICY_PLATFORM__",
        policy.policies.ios?.platform ?? "",
      )
      .replaceAll("__ANDROID_POLICY_HASH__", policy.hashes.android ?? "")
      .replaceAll("__IOS_POLICY_HASH__", policy.hashes.ios ?? "");
  files.set(
    "scripts/foundation-runtime-ios.mjs",
    template("foundation-runtime-ios.mjs"),
  );
  files.set(
    "scripts/foundation-runtime-ios.sh",
    template("foundation-runtime-ios.sh"),
  );
  for (const [filename, content] of policy.resources)
    files.set("native-policy/" + filename, content);
  for (const [filename, content] of policy.reviewedFiles)
    files.set("native-policy-review/" + filename, content);
  files.set(
    "foundation-native-policy-inputs.json",
    json({
      schemaVersion: 1,
      resourceProtocol: policy.enabled ? 3 : 2,
      inputs: policy.inputs,
    }),
  );
  files.set(".gitignore", files.get(".gitignore") + "build/\n");
  if (platforms.includes("android")) {
    const folder = `android/app/src/main/java/${identity.replaceAll(".", "/")}`;
    for (const file of [
      "FoundationResourceHost.kt",
      "FoundationDebugPhysicalRuntime.kt",
      "FoundationDebugPackage.kt",
    ])
      files.set(`${folder}/${file}`, template(file));
    let main = files.get(`${folder}/MainApplication.kt`);
    const start = main.indexOf("  private val sessionConfiguration =");
    const end = main.indexOf("  private val bootConfiguration", start);
    fail(
      start >= 0 && end > start,
      "Missing native Session composition insertion point",
    );
    main =
      main.slice(0, start) +
      ("  protected open fun createNativeAuthenticationProvider(): org.foundation.session.SessionA" +
        "uthenticationProvider? = null\n  private val resources by lazy { FoundationResourceHost(thi" +
        "s, createNativeAuthenticationProvider()) }\n") +
      main.slice(end);
    main = main
      .replace("class MainApplication :", "open class MainApplication :")
      .replace(
        "add(FoundationNetworkPackage(HttpHostConfiguration(FoundationSessionHttpService(this@MainApplication), HttpsOnlyHttpTransportPolicy)))",
        "add(FoundationNetworkPackage(resources.http))",
      )
      .replace(
        "add(FoundationFilesPackage())",
        "add(FoundationFilesPackage(resources.files))",
      )
      .replace(
        "add(FoundationImagePackage())",
        "add(FoundationImagePackage(resources.image))\n      add(FoundationDebugPackage())",
      )
      .replace(
        "FoundationSessionHost.configure(sessionConfiguration)",
        "resources.configure()",
      );
    files.set(`${folder}/MainApplication.kt`, main);
    files.set(
      "android/app/build.gradle",
      files.get("android/app/build.gradle").replace(
        "defaultConfig {",
        `sourceSets.main.assets.srcDir('../../native-policy')
  defaultConfig {
    buildConfigField 'boolean', 'FOUNDATION_CANDIDATE_KEY_PROVIDER_ENABLED', '${policy.enabled}'
    buildConfigField 'String', 'FOUNDATION_CANDIDATE_KEY_SIGNING_POLICY_HASH', '${JSON.stringify(policy.hashes.android ?? "")}'
`,
      ) + "\napply from: 'foundation-runtime.gradle'\n",
    );
    files.set(
      "android/app/foundation-runtime.gradle",
      template("foundation-runtime.gradle"),
    );
  }
  if (platforms.includes("ios")) {
    files.set(
      `ios/${name}/FoundationResourceHost.inc`,
      template("FoundationResourceHost.inc"),
    );
    const host = `ios/${name}/FoundationBaseHost.mm`;
    files.set(
      host,
      files
        .get(host)
        .replace(
          "static NSDictionary *BaseBootSnapshot;",
          '#include "FoundationResourceHost.inc"\nstatic NSDictionary *BaseBootSnapshot;',
        )
        .replace(
          "BaseRequire(FoundationSessionConfigureHost([[FoundationSessionHostConfiguration alloc] ini" +
            "tWithModuleStorage:[FoundationBaseModuleStorage new] authenticationProvider:nil moduleAuth" +
            "orizer:nil domainOwners:nil anonymousOnly:YES]));",
          "BaseConfigureResourceHost([FoundationBaseModuleStorage new], [self authenticationProvider]);",
        )
        .replace(
          "    BaseRequire(FoundationNetworkConfigureHost([[FoundationNetworkHostConfiguration alloc] initWithTransportPolicy:FoundationNetworkTransportHTTPSOnly sessionFenceProvider:[FoundationBaseSessionFence new]]));\n",
          "",
        )
        .replace(
          "@implementation FoundationBaseHost\n",
          "@implementation FoundationBaseHost\n+ (id<FoundationSessionAuthenticationProvider>)authenticationProvider { return nil; }\n",
        ),
    );
    files.set(
      `ios/${name}/FoundationBaseHost.h`,
      files
        .get(`ios/${name}/FoundationBaseHost.h`)
        .replace(
          "#import <UIKit/UIKit.h>",
          "#import <UIKit/UIKit.h>\n#import <FoundationNativeSession/FoundationSessionAuthentication.h>",
        )
        .replace(
          "+ (NSDictionary *)prepare;",
          "+ (nullable id<FoundationSessionAuthenticationProvider>)authenticationProvider;\n+ (NSDictionary *)prepare;",
        ),
    );
    const project = `ios/${name}.xcodeproj/project.pbxproj`;
    files.set(
      project,
      files
        .get(project)
        .replace(
          "buildPhases = (000000000000000000000012,",
          "buildPhases = (000000000000000000000033, 000000000000000000000012,",
        )
        .replace(
          "}; rootObject =",
          "000000000000000000000033 = {isa = PBXShellScriptBuildPhase; buildActionMask = 2147483647; " +
            'files = (); inputPaths = (); name = "Foundation runtime build identity"; outputPaths = ();' +
            ' runOnlyForDeploymentPostprocessing = 0; shellPath = /bin/sh; shellScript = "/bin/sh \\"$SR' +
            'CROOT/../scripts/foundation-runtime-ios.sh\\"\\n";};\n}; rootObject =',
        ),
    );
    if (policy.enabled) {
      const p = policy.policies.ios;
      const xml = (s) =>
        s
          .replaceAll("&", "&amp;")
          .replaceAll("<", "&lt;")
          .replaceAll(">", "&gt;")
          .replaceAll('"', "&quot;");
      const fields = `<key>FoundationCandidateKeyProviderEnabled</key><true/>\n<key>FoundationCandidateKeyAccessGroup</key><string>${xml(p.accessGroup)}</string>\n<key>FoundationCandidateKeyAppIdentifierPrefix</key><string>${xml(p.appIdentifierPrefix)}</string>\n<key>FoundationCandidateKeySigningPolicyHash</key><string>${policy.hashes.ios}</string>`;
      files.set(
        `ios/${name}/Info.plist`,
        files
          .get(`ios/${name}/Info.plist`)
          .replace(
            "<key>FoundationCandidateKeyProviderEnabled</key><false/>",
            fields,
          ),
      );
      files.set(
        `ios/${name}/Foundation.entitlements`,
        `${
          '<?xml version="1.0" encoding="UTF-8"?><!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN"' +
          ' "http://www.apple.com/DTDs/PropertyList-1.0.dtd"><plist version="1.0"><dict><key>applicat' +
          "ion-identifier</key><string>"
        }${xml(p.appIdentifierPrefix)}.${xml(identity)}</string><key>keychain-access-groups</key><array><string>${xml(p.accessGroup)}</string></array>${p.teamIdentifier ? `<key>com.apple.developer.team-identifier</key><string>${xml(p.teamIdentifier)}</string>` : ""}</dict></plist>\n`,
      );
      files.set(
        `ios/${name}.xcodeproj/project.pbxproj`,
        files
          .get(`ios/${name}.xcodeproj/project.pbxproj`)
          .replaceAll(
            "SWIFT_VERSION = 5.0;",
            `SWIFT_VERSION = 5.0; CODE_SIGN_ENTITLEMENTS = "${name}/Foundation.entitlements";`,
          ),
      );
    }
  }
}
