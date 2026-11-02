import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
const directory = new URL("./templates/foundation/devtools/", import.meta.url);
function ensure(condition, message) {
  if (!condition) throw Error(message);
}
/** Inputs come only from a pre-reviewed native policy directory, never discovered device state. */
export function readDevtoolsPolicy(
  options,
  identity,
  platforms,
  policy,
  bundler,
) {
  const value = options.devtools;
  ensure(
    value === undefined || value === "true" || value === "false",
    "--devtools must be true or false",
  );
  if (value !== "true") return undefined;
  ensure(
    bundler === "federation" &&
      policy.enabled &&
      platforms.every((p) => ["android", "ios"].includes(p)),
    "DevTools requires Federation, explicit native V3 signing policies and Android/iOS",
  );
  const file = path.join(
    options["foundation-native-policy-directory"],
    "native-devtools.json",
  );
  ensure(
    fs.lstatSync(file).isFile() && !fs.lstatSync(file).isSymbolicLink(),
    "DevTools requires reviewed native-devtools.json",
  );
  const bytes = fs.readFileSync(file);
  ensure(bytes.length <= 1048576, "DevTools policy budget exceeded");
  const config = JSON.parse(bytes);
  const keys = [
    "schemaVersion",
    "appId",
    "sdkVersion",
    "sdkCapabilities",
    "trustedSessionOrigins",
    "trustedArtifactOrigins",
    "artifactBaseUrls",
    "identities",
    "allowLoopbackHttp",
  ];
  ensure(
    JSON.stringify(Object.keys(config).sort()) ===
      JSON.stringify(keys.sort()) &&
      config.schemaVersion === 1 &&
      config.appId === identity &&
      /^\d+\.\d+\.\d+$/u.test(config.sdkVersion) &&
      Array.isArray(config.sdkCapabilities) &&
      config.sdkCapabilities.every(
        (x) => typeof x === "string" && x.length <= 256,
      ) &&
      typeof config.allowLoopbackHttp === "boolean",
    "Invalid reviewed DevTools policy",
  );
  // Cross-platform default stays HTTPS. The existing iOS transport enum cannot enforce an arbitrary loopback-origin allowlist.
  ensure(
    !platforms.includes("ios") || !config.allowLoopbackHttp,
    "iOS reusable DevTools currently requires reviewed HTTPS origins",
  );
  for (const values of [
    config.trustedSessionOrigins,
    config.trustedArtifactOrigins,
  ]) {
    ensure(
      Array.isArray(values) && values.length > 0 && values.length <= 32,
      "DevTools requires reviewed origin lists",
    );
    for (const origin of values) {
      const url = new URL(origin);
      ensure(
        url.origin === origin &&
          (url.protocol === "https:" ||
            (config.allowLoopbackHttp &&
              url.protocol === "http:" &&
              ["localhost", "127.0.0.1", "10.0.2.2", "[::1]"].includes(
                url.hostname,
              ))),
        "Untrusted DevTools origin",
      );
    }
  }
  const modules = JSON.parse(policy.resources.get("host-modules.json")).modules;
  const host = JSON.parse(policy.resources.get("native-host-manifest.json"));
  ensure(
    host.internalModules.includes("debug-host") &&
      Object.keys(host.artifactPublicKeys).length > 0,
    "DevTools requires reviewed native debug-host and artifact signing keys",
  );
  for (const [keyId, key] of Object.entries(host.artifactPublicKeys)) {
    ensure(
      /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/u.test(keyId) &&
        typeof key === "string" &&
        key.length === 124 &&
        key.startsWith("MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAE") &&
        key.endsWith("=="),
      "Invalid DevTools P256 signing key",
    );
    const parsed = crypto.createPublicKey({
      key: Buffer.from(key, "base64"),
      type: "spki",
      format: "der",
    });
    ensure(
      parsed.asymmetricKeyType === "ec" &&
        parsed.asymmetricKeyDetails?.namedCurve === "prime256v1",
      "DevTools requires P256 keys",
    );
  }
  ensure(
    config.identities &&
      config.artifactBaseUrls &&
      Object.keys(config.identities).length > 0 &&
      Object.keys(config.identities).length <= 128,
    "DevTools requires declared modules",
  );
  ensure(
    JSON.stringify(Object.keys(config.identities).sort()) ===
      JSON.stringify(Object.keys(config.artifactBaseUrls).sort()),
    "DevTools module maps must agree",
  );
  for (const [id, item] of Object.entries(config.identities)) {
    ensure(
      /^[A-Za-z0-9][A-Za-z0-9._-]*$/u.test(id) &&
        item &&
        JSON.stringify(Object.keys(item).sort()) ===
          JSON.stringify(["expose", "identity"]) &&
        modules[id]?.runtimeIdentity === item.identity &&
        modules[id]?.expose === item.expose,
      "DevTools module identity must match installed native declarations",
    );
    const url = new URL(config.artifactBaseUrls[id]);
    ensure(
      config.trustedArtifactOrigins.includes(url.origin) &&
        url.pathname.endsWith("/") &&
        !url.username &&
        !url.password &&
        !url.search &&
        !url.hash,
      "DevTools artifact base URL not trusted",
    );
  }
  return {
    bytes,
    config,
    sha256: crypto.createHash("sha256").update(bytes).digest("hex"),
  };
}
/** Pure debug-entry rendering for reviewed host UI migrations; no native policy changes. */
function devtoolsEntryBody({ name, identity }) {
  ensure(
    typeof name === "string" && /^[A-Za-z][A-Za-z0-9_]*$/.test(name),
    "Invalid App name",
  );
  ensure(
    typeof identity === "string" && /^[A-Za-z][A-Za-z0-9._-]*$/.test(identity),
    "Invalid App identity",
  );
  return fs
    .readFileSync(new URL("index.devtools.js", directory), "utf8")
    .replaceAll("__IDENTITY__", identity)
    .replaceAll("__APP_NAME__", name);
}
export function renderDevtoolsEntry(input) {
  // applyUrlPolyfill adds this same pinned first import to generated entries.
  return (
    'import "react-native-url-polyfill/auto";\n' + devtoolsEntryBody(input)
  );
}
export function applyDevtools(files, { name, identity, platforms, devtools }) {
  if (!devtools) return;
  const template = (filename) =>
    fs
      .readFileSync(new URL(filename, directory), "utf8")
      .replaceAll("__IDENTITY__", identity)
      .replaceAll("__APP_NAME__", name);
  files.set("native-debug-policy/native-devtools.json", devtools.bytes);
  files.set("native-policy-review/native-devtools.json", devtools.bytes);
  const receipt = JSON.parse(files.get("foundation-native-policy-inputs.json"));
  receipt.inputs.push({
    file: "native-devtools.json",
    sha256: devtools.sha256,
  });
  files.set(
    "foundation-native-policy-inputs.json",
    JSON.stringify(receipt, null, 2) + "\n",
  );
  files.set("index.devtools.js", devtoolsEntryBody({ name, identity }));
  files.set(
    "index.js",
    `import './federation/bootstrap';\nimport React from 'react';\nimport {AppRegistry} from 'react-native';\nimport App from './App';\nAppRegistry.registerComponent('${name}',()=>App);\n`,
  );
  files.set(
    "rspack.config.mjs",
    files
      .get("rspack.config.mjs")
      .replace(
        'entry: remote ? declaration.remote.entry : "./index.js"',
        'entry: remote ? declaration.remote.entry : mode === "production" ? "./index.js" : "./index.devtools.js"',
      )
      .replace(
        "remotes: {\n            [declaration.remote.name]:\n              `${declaration.remote.name}@${declaration.developmentOrigin}/${platform}/${declaration.remote.name}/mf-manifest.json`,\n          }",
        "remotes: {}",
      ),
  );
  let app = files.get("App.tsx");
  app = app
    .replace("  onUnavailable,", "  onUnavailable,\n  onResourceHost,")
    .replace(
      "onUnavailable?: () => void",
      "onUnavailable?: () => void; onResourceHost?: (host: unknown | null) => void",
    )
    .replace(
      "          const host = value.host;",
      "          const host = value.host;\n          onResourceHost?.(host);",
    )
    .replace(
      "      active = false;",
      "      active = false;\n      onResourceHost?.(null);",
    )
    .replace(
      "[onReady, onUnavailable]",
      "[onReady, onUnavailable, onResourceHost]",
    );
  files.set("App.tsx", app);
  const consumer = JSON.parse(files.get("consumer.json"));
  consumer.devtools = {
    enabled: true,
    buildConfigurations: ["Debug"],
    resourceProtocol: 3,
    mode: "signed-bundle",
    nativeRuntimeVerified: false,
  };
  files.set("consumer.json", JSON.stringify(consumer, null, 2) + "\n");
  files.set(
    "react-native.config.cjs",
    files.get("react-native.config.cjs") +
      '\nmodule.exports.dependencies={...module.exports.dependencies,"@foundation/native-debug":{platforms:{android:null,ios:null}},"@foundation/native-permissions":{platforms:{android:null,ios:null}}};\n',
  );
  if (platforms.includes("android")) {
    const folder = identity.replaceAll(".", "/");
    files.set(
      "android/settings.gradle",
      files.get("android/settings.gradle") +
        ("\ninclude ':foundation-native-debug-scanner', ':foundation-native-debug-bridge'\nproject(':f" +
          "oundation-native-debug-scanner').projectDir=file('../node_modules/@foundation/native-debug" +
          "/android/scanner')\nproject(':foundation-native-debug-bridge').projectDir=file('../node_mod" +
          "ules/@foundation/native-debug/android')\ninclude ':foundation-native-permissions'\nproject('" +
          ":foundation-native-permissions').projectDir=file('../node_modules/@foundation/native-permi" +
          "ssions/android')\n"),
    );
    let gradle = files.get("android/app/build.gradle");
    gradle = gradle.replace(
      "dependencies {",
      "dependencies {\n  debugImplementation project(':foundation-native-debug-bridge')\n  debugImplementation project(':foundation-native-debug-scanner')\n  debugImplementation project(':foundation-native-permissions')",
    );
    gradle = gradle.replace(
      "defaultConfig {",
      "sourceSets.debug.assets.srcDir('../../native-debug-policy')\n  buildTypes { debug { buildCo" +
        "nfigField 'boolean','FOUNDATION_DEVTOOLS_ENABLED','true' }; release { buildConfigField 'bo" +
        "olean','FOUNDATION_DEVTOOLS_ENABLED','false' } }\n  defaultConfig {",
    );
    files.set("android/app/build.gradle", gradle);
    for (const variant of ["debug", "release"])
      files.set(
        `android/app/src/${variant}/java/${folder}/FoundationDevtoolsAdapter.kt`,
        template(`FoundationDevtoolsAdapter-${variant}.kt`),
      );
    const main = `android/app/src/main/java/${folder}/MainApplication.kt`;
    files.set(
      main,
      files
        .get(main)
        .replace(
          "      add(FoundationDebugPackage())",
          "      add(FoundationDevtoolsAdapter.reactPackage())",
        ),
    );
    const host = `android/app/src/main/java/${folder}/FoundationResourceHost.kt`;
    files.set(
      host,
      files
        .get(host)
        .replace(
          "forContext(this.context, false, !BuildConfig.DEBUG)",
          "forContext(this.context, BuildConfig.FOUNDATION_DEVTOOLS_ENABLED, !BuildConfig.DEBUG)",
        )
        .replace(
          "internalHost = false,",
          "internalHost = BuildConfig.FOUNDATION_DEVTOOLS_ENABLED,",
        )
        .replace(
          "http = HttpHostConfiguration(service, HttpsOnlyHttpTransportPolicy, service, policy)",
          "FoundationDevtoolsAdapter.configure(this.context, policy)\n            http = HttpHostConfiguration(service, FoundationDevtoolsAdapter.transport(this.context), service, policy)",
        ),
    );
    const hook = "android/app/foundation-runtime.gradle";
    files.set(
      hook,
      files
        .get(hook)
        .replace(
          "internalHost: false",
          "internalHost: variant.buildType == 'debug'",
        )
        .replace(
          "if (file('../../rspack.config.mjs').exists())",
          "settings.sourceInputs.addAll(['index.devtools.js','native-debug-policy','android/app/src/debug','android/app/src/release'])\n      if (file('../../rspack.config.mjs').exists())",
        ),
    );
  }
  if (platforms.includes("ios")) {
    let pod = files.get("ios/Podfile");
    pod =
      "require_relative '../node_modules/@foundation/native-permissions/ios/configure-host-variants'\n" +
      pod;
    pod = pod.replace(
      "  config = use_native_modules!",
      "  pod 'FoundationNativeDebug/Bridge', :path => '../node_modules/@foundation/native-debug'," +
        " :configurations => ['Debug']\n  pod 'FoundationNativePermissions/HostVariants', :path => '" +
        "../node_modules/@foundation/native-permissions'\n  config = use_native_modules!",
    );
    pod = pod.replace(
      "    react_native_post_install(",
      "    FoundationPermissionsHostVariants.configure(installer, camera_configurations: ['Debug'])\n    react_native_post_install(",
    );
    files.set("ios/Podfile", pod);
    let host = files.get(`ios/${name}/FoundationResourceHost.inc`);
    host = template("FoundationDevtoolsAdapter.inc") + "\n" + host;
    host = host.replace(
      "policyWithInternalHost:NO production:production",
      "policyWithInternalHost:FOUNDATION_DEVTOOLS_ENABLED production:production",
    );
    host = host.replace(
      "FoundationSessionInitializeResourceOwnersV3();",
      "FoundationSessionInitializeResourceOwnersV3();\n#if FOUNDATION_DEVTOOLS_ENABLED\n    Foundat" +
        "ionDebugConfigureHost(YES, policy, ^(NSDictionary *snapshot) { [FoundationBaseHost acceptD" +
        "ebugReloadSnapshot:snapshot]; });\n#endif",
    );
    host = host.replace(
      "// Native lifecycle only.",
      "#if !FOUNDATION_DEVTOOLS_ENABLED\n// Native lifecycle only.",
    );
    host += "\n#endif\n";
    files.set(`ios/${name}/FoundationResourceHost.inc`, host);
    const impl = `ios/${name}/FoundationBaseHost.mm`;
    files.set(
      impl,
      files
        .get(impl)
        .replace(
          "@implementation FoundationBaseHost\n",
          "@implementation FoundationBaseHost\n+ (void)acceptDebugReloadSnapshot:(NSDictionary *)snapshot { BaseBootSnapshot = snapshot; }\n",
        ),
    );
    const header = `ios/${name}/FoundationBaseHost.h`;
    files.set(
      header,
      files
        .get(header)
        .replace(
          "+ (NSDictionary *)prepare;",
          "+ (void)acceptDebugReloadSnapshot:(NSDictionary *)snapshot;\n+ (NSDictionary *)prepare;",
        ),
    );
    let project = files.get(`ios/${name}.xcodeproj/project.pbxproj`);
    project = project.replace(
      `INFOPLIST_FILE = ${name}/Info.plist;`,
      `INFOPLIST_FILE = ${name}/Info-Debug.plist; GCC_PREPROCESSOR_DEFINITIONS = (\"$(inherited)\", \"FOUNDATION_DEVTOOLS_ENABLED=1\");`,
    );
    files.set(`ios/${name}.xcodeproj/project.pbxproj`, project);
    let info = files.get(`ios/${name}/Info.plist`);
    info = info.replace(
      "<key>FoundationInternalHost</key><string>NO</string>",
      "<key>FoundationInternalHost</key><string>YES</string><key>NSCameraUsageDescription</key><string>Scan a reviewed development module QR code</string>",
    );
    files.set(`ios/${name}/Info-Debug.plist`, info);
    const hook = "scripts/foundation-runtime-ios.mjs";
    files.set(
      hook,
      files
        .get(hook)
        .replace(
          "internalHost: false",
          'internalHost: configuration === "Debug"',
        )
        .replace(
          'for (const p of ["rspack.config.mjs", "metro.config.cjs"])',
          'sourceInputs.push("index.devtools.js", "native-debug-policy");\nif(configuration === "Debug' +
            '") fs.copyFileSync(path.join(root,"native-debug-policy/native-devtools.json"),path.join(re' +
            'sources,"native-devtools.json"));\nfor (const p of ["rspack.config.mjs", "metro.config.cjs"' +
            "])",
        ),
    );
  }
  files.set(
    "README.md",
    files.get("README.md") +
      ("\nExplicit DevTools opt-in: Debug builds link the installed native-debug Bridge+Scanner and" +
        " use index.devtools.js. Release uses index.js, no DevTools bridge/UI/camera permission. Re" +
        "viewed native-devtools.json binds real HTTPS origins, artifact keys, module declarations a" +
        "nd binary build-inputs identity. Only signed bundle mode is supported; no dev-server bypas" +
        "s, fake credentials or altered Candidate policy. Scan or paste the session QR link; instal" +
        "ler, NativeSession, opaque transfers and native signed evaluation perform actual admission" +
        ". Remote must call onFoundationReady with its declared identity. Executed JavaScript requi" +
        "res a fresh native RN realm to replace; account retirement can require restart rather than" +
        " pretending to unload code. The optional DevTools library is not autolinked. Production re" +
        "lease/OTA is separate from this Debug-only feature.\n"),
  );
}
