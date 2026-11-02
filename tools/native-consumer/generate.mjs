#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { androidFiles, iosFiles } from "./native-templates.mjs";
import { generateFoundation } from "./base-templates.mjs";
import {
  applyFederationFiles,
  applyUrlPolyfill,
} from "./federation-templates.mjs";

const templates = fileURLToPath(new URL("./templates/", import.meta.url));
const allowed = new Set([
  "destination",
  "devtools",
  "release-runtime",
  "name",
  "application-id",
  "package",
  "platforms",
  "registry",
  "rnoh-har",
  "connectivity-har",
  "lifecycle-har",
  "security-har",
  "files-har",
  "bundler",
  "federation-package",
  "core-package",
  "base",
  "foundation-packages-dir",
  "boot-har",
  "session-har",
  "http-har",
  "storage-har",
  "foundation-base-url",
  "foundation-environment",
  "foundation-native-policy-directory",
]);
export function parseArgs(args) {
  const options = {};
  for (let i = 0; i < args.length; i += 2) {
    const key = args[i]?.replace(/^--/, "");
    if (
      !args[i]?.startsWith("--") ||
      !allowed.has(key) ||
      !args[i + 1] ||
      args[i + 1].startsWith("--") ||
      Object.hasOwn(options, key)
    )
      throw Error("Invalid or duplicate option: " + args[i]);
    options[key] = args[i + 1];
  }
  return options;
}
function source(spec, registry, option = "package") {
  if (typeof spec !== "string") throw Error("--" + option + " is required");
  if (path.isAbsolute(spec)) {
    if (!spec.endsWith(".tgz") || !fs.statSync(spec).isFile())
      throw Error("Package must be an existing absolute .tgz file");
    return "file:" + fs.realpathSync(spec);
  }
  if (!/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(spec))
    throw Error("Package must be an absolute tarball or exact version");
  if (!registry) throw Error("Exact versions require --registry");
  const url = new URL(registry);
  if (
    !["https:", "http:"].includes(url.protocol) ||
    url.username ||
    url.password ||
    url.search ||
    url.hash
  )
    throw Error(
      "Invalid registry; supply credentials through npm configuration",
    );
  return spec;
}
export function generate(options) {
  const name = options.name;
  const identity = options["application-id"];
  if (typeof name !== "string" || !/^[A-Z][A-Za-z0-9]{1,39}$/.test(name))
    throw Error("Name must be a 2–40 character PascalCase native target name");
  if (
    typeof identity !== "string" ||
    !/^[a-z][a-z0-9]*(?:\.[a-z][a-z0-9]*){2,}$/.test(identity)
  )
    throw Error(
      "application-id must have at least three lowercase identifier segments",
    );
  if (
    identity
      .split(".")
      .some((segment) =>
        [
          "class",
          "package",
          "public",
          "private",
          "internal",
          "fun",
          "import",
          "object",
          "when",
          "in",
          "is",
          "return",
          "val",
          "var",
          "this",
          "super",
          "null",
          "true",
          "false",
          "new",
          "static",
          "void",
          "int",
          "if",
          "else",
          "for",
          "while",
          "do",
          "try",
          "catch",
          "finally",
          "throw",
          "throws",
          "interface",
          "enum",
          "extends",
          "implements",
          "default",
          "switch",
          "case",
          "break",
          "continue",
          "synchronized",
          "const",
          "let",
          "boolean",
          "byte",
          "char",
          "double",
          "float",
          "long",
          "short",
          "final",
          "native",
          "protected",
          "abstract",
          "volatile",
          "transient",
          "instanceof",
          "assert",
          "goto",
          "strictfp",
          "typealias",
          "typeof",
        ].includes(segment),
      )
  )
    throw Error("application-id contains reserved language keyword");
  if (!options.destination || !path.isAbsolute(options.destination))
    throw Error("destination must be an absolute path");
  const destination = path.resolve(options.destination);
  if (fs.existsSync(destination))
    throw Error("Destination already exists; refusing to overwrite");
  const parent = path.dirname(destination);
  if (!fs.statSync(parent).isDirectory())
    throw Error("Destination parent must already exist");
  const canonicalDestination = path.join(
    fs.realpathSync(parent),
    path.basename(destination),
  );
  const repository = fs.realpathSync(
    fileURLToPath(new URL("../../", import.meta.url)),
  );
  if (
    canonicalDestination === repository ||
    canonicalDestination.startsWith(repository + path.sep)
  )
    throw Error("Consumer must be outside the foundation repository");
  const platforms = (options.platforms ?? "android,ios").split(",");
  if (
    new Set(platforms).size !== platforms.length ||
    platforms.some((p) => !["android", "ios", "harmony"].includes(p))
  )
    throw Error("Supported native templates: android,ios,harmony");
  if (platforms.includes("harmony") && platforms.length !== 1)
    throw Error(
      "Harmony uses an independent RN toolchain; select --platforms harmony in a separate directory",
    );
  const base = options.base ?? "connectivity";
  if (!["connectivity", "foundation"].includes(base))
    throw Error("Supported bases: connectivity,foundation");
  if (base === "foundation")
    return generateFoundation({
      options,
      name,
      identity,
      platforms,
      destination,
    });
  if (
    options.devtools !== undefined ||
    options["release-runtime"] !== undefined ||
    options["foundation-base-url"] ||
    options["foundation-environment"] ||
    options["foundation-native-policy-directory"] ||
    options["foundation-packages-dir"] ||
    options["boot-har"] ||
    options["session-har"] ||
    options["http-har"] ||
    options["storage-har"]
  )
    throw Error("Foundation package/HAR options require --base foundation");
  const bundler = options.bundler ?? "metro";
  if (!["metro", "federation"].includes(bundler))
    throw Error("Supported bundlers: metro,federation");
  if (bundler === "federation" && platforms.includes("harmony"))
    throw Error(
      "Federation is supported only by Android/iOS; Harmony remains Metro",
    );
  if (
    bundler !== "federation" &&
    (options["federation-package"] || options["core-package"])
  )
    throw Error(
      "--federation-package/--core-package require --bundler federation",
    );
  const federationDependency =
    bundler === "federation"
      ? source(
          options["federation-package"],
          options.registry,
          "federation-package",
        )
      : undefined;
  const coreDependency =
    bundler === "federation"
      ? source(options["core-package"], options.registry, "core-package")
      : undefined;
  if (options["lifecycle-har"] && !platforms.includes("harmony"))
    throw Error("--lifecycle-har requires --platforms harmony");
  if (
    (options["security-har"] || options["files-har"]) &&
    !platforms.includes("harmony")
  )
    throw Error("--security-har/--files-har require --platforms harmony");
  if (Boolean(options["security-har"]) !== Boolean(options["files-har"]))
    throw Error("--security-har and --files-har must be supplied together");
  const harmonyTokens = {
    __APP_ID__: identity,
    __APP_NAME__: name,
    __SECURITY_ETS_IMPORT__: "",
    __SECURITY_ETS_PACKAGES__: "",
    __SECURITY_CPP_IMPORT__: "",
    __SECURITY_CPP_PACKAGES__: "",
    __SECURITY_CPP_INCLUDE__: "",
    __SECURITY_OH_DEPENDENCIES__: "",
    __LIFECYCLE_ETS_IMPORT__: "",
    __LIFECYCLE_ETS_PACKAGE__: "",
    __LIFECYCLE_CPP_IMPORT__: "",
    __LIFECYCLE_CPP_PACKAGE__: "",
    __LIFECYCLE_CPP_INCLUDE__: "",
    __LIFECYCLE_OH_DEPENDENCY__: "",
    __LIFECYCLE_ABILITY_IMPORTS__: "",
    __LIFECYCLE_ABILITY_METHODS__: "",
    __LIFECYCLE_PAGE_IMPORTS__: "",
    __LIFECYCLE_CONTEXT_WATCH__: "",
    __LIFECYCLE_PAGE_METHODS__: "",
  };
  if (platforms.includes("harmony")) {
    for (const [option, token] of [
      ["rnoh-har", "__RNOH_HAR__"],
      ["connectivity-har", "__CONNECTIVITY_HAR__"],
      ...(options["lifecycle-har"]
        ? [["lifecycle-har", "__LIFECYCLE_HAR__"]]
        : []),
      ...(options["security-har"]
        ? [
            ["security-har", "__SECURITY_HAR__"],
            ["files-har", "__FILES_HAR__"],
          ]
        : []),
    ]) {
      const input = options[option];
      if (
        typeof input !== "string" ||
        !path.isAbsolute(input) ||
        !input.endsWith(".har") ||
        /[\\"\n\r]/.test(input) ||
        !fs.statSync(input).isFile()
      )
        throw Error(
          "--" +
            option +
            " must be an existing absolute .har path without quotes or line breaks",
        );
      harmonyTokens[token] = fs.realpathSync(input);
    }
  }
  if (options["lifecycle-har"]) {
    Object.assign(harmonyTokens, {
      __LIFECYCLE_ETS_IMPORT__:
        "import { FoundationLifecyclePackage } from '@foundation/native-lifecycle';\n",
      __LIFECYCLE_ETS_PACKAGE__: ", new FoundationLifecyclePackage(ctx)",
      __LIFECYCLE_CPP_IMPORT__: '#include "FoundationLifecyclePackage.h"\n',
      __LIFECYCLE_CPP_PACKAGE__:
        ", std::make_shared<foundation::lifecycle::LifecyclePackage>(ctx)",
      __LIFECYCLE_CPP_INCLUDE__:
        'target_include_directories(rnoh_app PRIVATE "${OH_MODULES_DIR}/@foundation/native-lifecycle/src/main/cpp")\n',
      __LIFECYCLE_OH_DEPENDENCY__:
        '    "@foundation/native-lifecycle": "file:' +
        harmonyTokens.__LIFECYCLE_HAR__ +
        '",\n',
      __LIFECYCLE_ABILITY_IMPORTS__:
        "import window from '@ohos.window';\nimport { HostLifecycle } from '@foundation/native-lifecycle';\n",
      __LIFECYCLE_ABILITY_METHODS__:
        "  private lifecycleStage: window.WindowStage | undefined = undefined;\n  private lifecycleW" +
        "indowListener: ((event: window.WindowStageEventType) => void) | undefined = undefined;\n  o" +
        "verride onWindowStageCreate(stage: window.WindowStage): void {\n    this.releaseLifecycleSt" +
        "age();\n    this.lifecycleStage = stage;\n    HostLifecycle.registerStage(this.context, stag" +
        "e);\n    this.lifecycleWindowListener = (event: window.WindowStageEventType): void => { Hos" +
        "tLifecycle.stageEvent(this.context, stage, event); };\n    stage.on('windowStageEvent', thi" +
        "s.lifecycleWindowListener);\n    // Subscribe before reading real window state; an unknown " +
        "state never grants admission.\n    try {\n      const main = stage.getMainWindowSync(), show" +
        "n = main.isWindowShowing();\n      HostLifecycle.stageEvent(this.context, stage, shown ? wi" +
        "ndow.WindowStageEventType.SHOWN : window.WindowStageEventType.HIDDEN);\n      if (shown) Ho" +
        "stLifecycle.stageEvent(this.context, stage, main.isFocused() ? window.WindowStageEventType" +
        ".ACTIVE : window.WindowStageEventType.INACTIVE);\n    } catch (error) { /* Unknown native w" +
        "indow state stays inadmissible. */ }\n    super.onWindowStageCreate(stage);\n  }\n  private r" +
        "eleaseLifecycleStage(): void {\n    const stage = this.lifecycleStage, listener = this.life" +
        "cycleWindowListener;\n    this.lifecycleStage = undefined;\n    this.lifecycleWindowListener" +
        " = undefined;\n    if (stage) {\n      HostLifecycle.unregisterStage(this.context, stage);\n " +
        "     if (listener) stage.off('windowStageEvent', listener);\n    }\n  }\n  override onWindowS" +
        "tageWillDestroy(): void { this.releaseLifecycleStage(); super.onWindowStageWillDestroy(); " +
        "}\n  override onForeground(): void { HostLifecycle.ability(this.context, true); super.onFor" +
        "eground(); }\n  override onBackground(): void { HostLifecycle.ability(this.context, false);" +
        " super.onBackground(); }\n  override onMemoryLevel(level: number): void { super.onMemoryLev" +
        "el(level); HostLifecycle.emit('lowMemory'); }\n",
      __LIFECYCLE_PAGE_IMPORTS__:
        "import common from '@ohos.app.ability.common';\nimport { HostLifecycle } from '@foundation/native-lifecycle';\n",
      __LIFECYCLE_CONTEXT_WATCH__: "@Watch('lifecycleContextChanged') ",
      __LIFECYCLE_PAGE_METHODS__:
        "  private lifecycleContext: common.UIAbilityContext | undefined = undefined;\n  private lif" +
        "ecyclePageVisible: boolean = false;\n  aboutToAppear(): void { this.lifecyclePageVisible = " +
        "true; this.lifecycleContextChanged(); }\n  aboutToDisappear(): void { this.lifecyclePageVis" +
        "ible = false; this.lifecycleContextChanged(); }\n  private lifecycleContextChanged(): void " +
        "{\n    const next = this.lifecyclePageVisible ? this.ctx?.uiAbilityContext : undefined;\n   " +
        " if (next === this.lifecycleContext) return;\n    if (this.lifecycleContext) HostLifecycle." +
        "detachPage(this.lifecycleContext, this);\n    this.lifecycleContext = next;\n    if (next) H" +
        "ostLifecycle.attachPage(next, this);\n  }\n",
    });
  }
  if (options["security-har"]) {
    Object.assign(harmonyTokens, {
      __SECURITY_ETS_IMPORT__:
        "import { FoundationSecurityPackage } from '@foundation/native-security';\nimport { FoundationFilesPackage } from '@foundation/native-files';\n",
      __SECURITY_ETS_PACKAGES__:
        ", new FoundationFilesPackage(ctx), new FoundationSecurityPackage(ctx)",
      __SECURITY_CPP_IMPORT__:
        '#include "FoundationSecurityPackage.h"\n#include "FoundationFilesPackage.h"\n',
      __SECURITY_CPP_PACKAGES__:
        ", std::make_shared<foundation::files::FilesPackage>(ctx), std::make_shared<foundation::security::SecurityPackage>(ctx)",
      __SECURITY_CPP_INCLUDE__:
        'target_include_directories(rnoh_app PRIVATE "${OH_MODULES_DIR}/@foundation/native-security/src/main/cpp" "${OH_MODULES_DIR}/@foundation/native-files/src/main/cpp")\n',
      __SECURITY_OH_DEPENDENCIES__:
        '    "@foundation/native-security": "file:' +
        harmonyTokens.__SECURITY_HAR__ +
        '",\n    "@foundation/native-files": "file:' +
        harmonyTokens.__FILES_HAR__ +
        '",\n',
    });
  }
  const dependency = source(options.package, options.registry);
  const files = new Map();
  const add = (name, content) => files.set(name, content);
  const manifest = {
    name: name.toLowerCase(),
    version: "0.0.0",
    private: true,
    scripts: {
      start: "react-native start",
      typecheck: "tsc --noEmit",
      "test:contract": "node --test contract.test.mjs",
    },
    dependencies: {
      "@foundation/connectivity": dependency,
      react: "19.2.3",
      "react-native": "0.84.0",
    },
    devDependencies: {
      "@babel/core": "7.25.2",
      "@react-native/babel-preset": "0.84.0",
      "@react-native/metro-config": "0.84.0",
      "@react-native-community/cli": "20.1.0",
      "@react-native-community/cli-platform-android": "20.1.0",
      "@react-native-community/cli-platform-ios": "20.1.0",
      "@types/react": "19.2.0",
      typescript: "5.8.3",
    },
    engines: { node: ">=24" },
  };
  if (platforms.includes("harmony")) {
    if (platforms.length === 1) {
      manifest.dependencies["react-native"] = "0.84.1";
      manifest.devDependencies["@react-native/babel-preset"] = "0.84.1";
      manifest.devDependencies["@react-native/metro-config"] = "0.84.1";
    }
    manifest.dependencies["@react-native-oh/react-native-harmony"] = "0.84.4";
    manifest.devDependencies["@react-native-oh/react-native-harmony-cli"] =
      "0.84.4";
    manifest.scripts["bundle:harmony"] =
      "react-native bundle-harmony --entry-file index.js --dev false --bundle-output harmony/entry/src/main/resources/rawfile/bundle.harmony.js --assets-dest harmony/entry/src/main/resources/rawfile/assets";
  }
  if (bundler === "federation") {
    Object.assign(manifest.dependencies, {
      "@foundation/core": coreDependency,
      "@callstack/repack": "5.4.2",
      "@swc/helpers": "0.5.23",
      "@module-federation/enhanced": "2.9.1",
    });
    Object.assign(manifest.devDependencies, {
      "@foundation/federation-build": federationDependency,
      "@module-federation/rspack": "2.9.1",
      "@rspack/core": "2.2.6",
    });
    Object.assign(manifest.scripts, {
      start: "react-native start --config rspack.config.mjs",
      "bundle:android":
        "react-native bundle --platform android --dev false --config rspack.config.mjs --bundle-output dist/host/android/index.bundle --sourcemap-output dist/host/android/index.map --assets-dest dist/host/android/assets",
      "bundle:ios":
        "react-native bundle --platform ios --dev false --config rspack.config.mjs --bundle-output dist/host/ios/index.bundle --sourcemap-output dist/host/ios/index.map --assets-dest dist/host/ios/assets",
      "bundle:remote:android": "node federation/bundle-remote.mjs android",
      "bundle:remote:ios": "node federation/bundle-remote.mjs ios",
      "serve:modules":
        "python3 -m http.server 9100 --bind 127.0.0.1 --directory dist/federation",
    });
  }
  add("package.json", JSON.stringify(manifest, null, 2) + "\n");
  add("app.json", JSON.stringify({ name, displayName: name }, null, 2) + "\n");
  add(
    "consumer.json",
    JSON.stringify(
      {
        schemaVersion: 1,
        applicationId: identity,
        name,
        platforms,
        ...(bundler === "federation" ? { bundler } : {}),
        nativeRuntimeVerified: false,
      },
      null,
      2,
    ) + "\n",
  );
  add(
    ".gitignore",
    "node_modules/\nandroid/.gradle/\nandroid/local.properties\nandroid/**/build/\nios/Pods/\nios/build/\n*.xcworkspace/xcuserdata/\n",
  );
  if (options.registry)
    add(
      ".npmrc",
      "@foundation:registry=" + new URL(options.registry).href + "\n",
    );
  add(
    "index.js",
    `import { AppRegistry } from 'react-native';\nimport App from './App';\nAppRegistry.registerComponent('${name}', () => App);\n`,
  );
  for (const filename of [
    "App.tsx",
    "consumer.ts",
    "tsconfig.json",
    "babel.config.cjs",
    "metro.config.cjs",
  ])
    add(filename, fs.readFileSync(path.join(templates, filename), "utf8"));
  add(
    "contract.test.mjs",
    fs.readFileSync(path.join(templates, "contract.mjs"), "utf8"),
  );
  if (platforms.includes("android"))
    for (const entry of androidFiles(name, identity)) files.set(...entry);
  if (platforms.includes("ios"))
    for (const entry of iosFiles(name, identity)) files.set(...entry);
  if (platforms.includes("harmony")) {
    add(
      "metro.config.cjs",
      "const {getDefaultConfig, mergeConfig} = require('@react-native/metro-config');\nconst {crea" +
        "teHarmonyMetroConfig} = require('@react-native-oh/react-native-harmony/metro.config');\nmod" +
        "ule.exports = mergeConfig(getDefaultConfig(__dirname), createHarmonyMetroConfig({reactNati" +
        "veHarmonyPackageName: '@react-native-oh/react-native-harmony'}), {});\n",
    );
    const visit = (relative) => {
      for (const item of fs.readdirSync(
        path.join(templates, "harmony", relative),
        { withFileTypes: true },
      )) {
        const next = path.join(relative, item.name);
        if (item.isDirectory()) visit(next);
        else if (item.isFile()) {
          let content = fs.readFileSync(
            path.join(templates, "harmony", next),
            "utf8",
          );
          if (
            next === "oh-package.json5" &&
            (options["lifecycle-har"] || options["security-har"])
          ) {
            // Keep the authored JSON5 template parseable by the normal format gate.
            const anchor =
              '    "@foundation/connectivity": "file:__CONNECTIVITY_HAR__",\n';
            if (!content.includes(anchor))
              throw Error("Missing Harmony dependency insertion point");
            content = content.replace(
              anchor,
              anchor +
                harmonyTokens.__LIFECYCLE_OH_DEPENDENCY__ +
                harmonyTokens.__SECURITY_OH_DEPENDENCIES__,
            );
          }
          if (next === "oh-package.json5" && options["security-har"]) {
            const anchor = "  overrides: {\n";
            if (!content.includes(anchor))
              throw Error("Missing Harmony override insertion point");
            content = content.replace(
              anchor,
              anchor +
                '    "@foundation/native-files": "file:' +
                harmonyTokens.__FILES_HAR__ +
                '",\n',
            );
          }
          for (const [token, value] of Object.entries(harmonyTokens))
            content = content.replaceAll(token, value);
          if (/__[A-Z][A-Z_]+__/.test(content))
            throw Error("Unresolved Harmony template token: " + next);
          add(path.join("harmony", next), content);
        } else throw Error("Unsupported Harmony template file: " + next);
      }
    };
    visit("");
  }
  add(
    "README.md",
    `# ${name}\n\nIndependent Connectivity consumer: ${identity}${
      ". Generated from static thin-shell templates; no foundation runtime implementation is copi" +
      "ed.\n\n1. Install Node 24+, JDK 17+, Android SDK 36 / Xcode and CocoaPods as appropriate.\n2." +
      " Run npm install; review and commit package-lock.json. Do not use workspace links. Run npm" +
      " run typecheck and npm run test:contract. These validate the installed JS package only.\n3." +
      " Start Metro with npm start. Android: use Gradle 9.0.0 (shared ~/.gradle), run gradle -p a" +
      "ndroid assembleDebug; install and open the resulting APK separately. The Debug APK needs t" +
      "he running Metro server (for an Android emulator/device configure adb reverse tcp:8081 tcp" +
      ":8081); Release uses its embedded bundle. Set ANDROID_HOME or android/local.properties.\n4." +
      " iOS: cd ios && pod install; open "
    }${name}${
      ".xcworkspace, choose a simulator and build. A device needs your own signing team. Do not s" +
      "hip debug cleartext transport settings.\n5. On each platform verify the screen initially re" +
      "nders a native snapshot, then changes on disconnect/reconnect, and unmount/reload releases" +
      " the observation. Record real device evidence separately; generated consumer.json intentio" +
      "nally does not claim native verification.\n\nTo upgrade a local dependency: npm install /abs" +
      "olute/path/to/new-package.tgz; rerun checks and native builds. For a private registry use " +
      "npm install @foundation/connectivity@EXACT_VERSION with credentials configured outside thi" +
      "s directory. Never replace a registry release in place. Retain package-lock.json, source r" +
      "evision, dependency SHA and native build receipts.\n\nScope: one advisory network capability" +
      "; no HTTP replay, session, credentials, Boot, Files, OTA or diagnostic packages. Harmony r" +
      "equires explicit platform selection plus --rnoh-har and --connectivity-har inputs; inspect" +
      " its own README and record HAP build/runtime acceptance separately.\n"
    }`,
  );
  if (options["security-har"]) {
    files.set(
      "README.md",
      files
        .get("README.md")
        .replace(
          "Scope: one advisory network capability; no HTTP replay, session, credentials, Boot, Files, OTA or diagnostic packages.",
          "Scope: the Connectivity sample plus explicitly selected Security/Files binary HARs; no Boot/Session/authority implementation is copied.",
        ) +
        ("\nOptional Harmony Security: the selected --security-har and --files-har register canonical" +
          " library packages once. NativeFiles uses its default policy (debug cleanup denied); Securi" +
          "ty uses its own default FoundationSecurityError constructor. The explicit NativeFiles/RNOH" +
          " overrides bind exact binary artifacts. The sample JS remains Connectivity-only; install t" +
          "he exact public @foundation/security SDK separately for a Security page. Harmony has eight" +
          " methods and no claimReleaseRealm/native Session support. Preserve original native files u" +
          "nchanged when using a separate test-only JS probe.\n"),
    );
  }
  if (bundler === "federation") applyFederationFiles(files, { name, identity });
  applyUrlPolyfill(files);
  // mkdir is the exclusive claim. On collision, never remove someone else's files.
  fs.mkdirSync(destination);
  try {
    for (const [relative, content] of files) {
      const output = path.join(destination, relative);
      fs.mkdirSync(path.dirname(output), { recursive: true });
      fs.writeFileSync(output, content, { flag: "wx" });
    }
  } catch (error) {
    fs.rmSync(destination, { recursive: true, force: true });
    throw error;
  }
  return {
    destination,
    name,
    applicationId: identity,
    platforms,
    ...(bundler === "federation" ? { bundler } : {}),
    files: [...files.keys()].sort(),
    nativeRuntimeVerified: false,
  };
}
if (
  process.argv[1] &&
  fs.realpathSync(process.argv[1]) ===
    fs.realpathSync(fileURLToPath(import.meta.url))
) {
  try {
    console.log(
      JSON.stringify(generate(parseArgs(process.argv.slice(2))), null, 2),
    );
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
