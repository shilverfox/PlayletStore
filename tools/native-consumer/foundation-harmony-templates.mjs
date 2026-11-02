import fs from "node:fs";
import path from "node:path";

/** Independent static-HAR consumer. Native source remains inside installed HARs. */
export function applyFoundationHarmony(
  files,
  { options, name, identity, manifest },
) {
  const coordinates = [
    ["rnoh-har", "@rnoh/react-native-openharmony"],
    ["boot-har", "@foundation/native-boot"],
    ["session-har", "@foundation/native-session"],
    ["http-har", "@foundation/native-http"],
    ["security-har", "@foundation/native-security"],
    ["files-har", "@foundation/native-files"],
  ];
  const dependencies = {};
  for (const [option, dependency] of coordinates) {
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
          " must name an existing absolute .har file without quotes or line breaks",
      );
    dependencies[dependency] = "file:" + fs.realpathSync(input);
  }
  const templates = new URL("./templates/harmony/", import.meta.url);
  const visit = (relative = "") => {
    for (const entry of fs.readdirSync(new URL(relative, templates), {
      withFileTypes: true,
    })) {
      const next = relative + entry.name;
      if (entry.isDirectory()) visit(next + "/");
      else if (entry.isFile()) {
        const value = fs
          .readFileSync(new URL(next, templates), "utf8")
          .replaceAll("__APP_NAME__", name)
          .replaceAll("__APP_ID__", identity)
          .replaceAll(/__(?:SECURITY|LIFECYCLE)_[A-Z_]+__/g, "");
        files.set("harmony/" + next, value);
      } else throw Error("Unsupported Harmony template entry: " + next);
    }
  };
  visit();
  manifest.dependencies["@react-native-oh/react-native-harmony"] = "0.84.4";
  manifest.devDependencies["@react-native-oh/react-native-harmony-cli"] =
    "0.84.4";
  manifest.scripts["bundle:harmony"] =
    "react-native bundle-harmony --entry-file index.js --dev false --bundle-output harmony/entry/src/main/resources/rawfile/bundle.harmony.js --assets-dest harmony/entry/src/main/resources/rawfile/assets";
  files.set(
    "metro.config.cjs",
    "const { getDefaultConfig, mergeConfig } = require('@react-native/metro-config');\nconst { c" +
      "reateHarmonyMetroConfig } = require('@react-native-oh/react-native-harmony/metro.config');" +
      "\nmodule.exports = mergeConfig(getDefaultConfig(__dirname), createHarmonyMetroConfig({ reac" +
      "tNativeHarmonyPackageName: '@react-native-oh/react-native-harmony' }), {});\n",
  );
  files.set(
    "harmony/oh-package.json5",
    JSON.stringify(
      {
        name: name.toLowerCase(),
        version: "0.0.0",
        modelVersion: "5.0.0",
        license: "UNLICENSED",
        description: "Foundation Boot / Session / HTTP thin HAR consumer",
        dependencies,
        overrides: dependencies,
      },
      null,
      2,
    ) + "\n",
  );
  files.set(
    "harmony/entry/src/main/ets/HostNativeServices.ets",
    "import { SessionService, SessionIdentity, SessionFence, SessionError } from '@foundation/n" +
      "ative-session';\nimport { NativeSessionAccess, HttpSessionIdentity, HttpSessionFence, Trans" +
      "ferFilesAccess, FoundationHttpError } from '@foundation/native-http';\nimport { FoundationF" +
      "iles } from '@foundation/native-files';\nimport { UITurboModuleContext } from '@rnoh/react-" +
      "native-openharmony';\n\n/** Delegation to the sole native Session owner, with no host ledger" +
      "/key copy. */\nexport class HostSessionHttpAccess implements NativeSessionAccess {\n  async " +
      "assertAvailable(): Promise<void> { await SessionService.current().assertAvailable(); }\n  p" +
      "rivate identity(value: HttpSessionIdentity): SessionIdentity {\n    if (Object.keys(value)." +
      "sort().join(',') !== 'accountId,appId,environment,generation,installation') throw new Sess" +
      "ionError('Invalid HTTP Session identity', 'E_INVALID_REQUEST');\n    return { accountId: va" +
      "lue.accountId, appId: value.appId, environment: value.environment, generation: value.gener" +
      "ation, installation: value.installation };\n  }\n  private fence(value: HttpSessionFence): S" +
      "essionFence {\n    if (Object.keys(value).sort().join(',') !== 'bootId,environment,generati" +
      "on,installation,realmId,revision') throw new SessionError('Invalid HTTP Session fence', 'E" +
      "_INVALID_REQUEST');\n    return { installation: value.installation, bootId: value.bootId, r" +
      "ealmId: value.realmId, environment: value.environment, generation: value.generation, revis" +
      "ion: value.revision };\n  }\n  async withFence<T>(identity: HttpSessionIdentity, fence: Http" +
      "SessionFence, authentication: string, work: (token: string | null) => Promise<T>): Promise" +
      "<T> {\n    return SessionService.current().withFence<T>(this.identity(identity), this.fence" +
      "(fence), authentication, work);\n  }\n  async retireIdentity(identity: HttpSessionIdentity, " +
      "work: () => Promise<void>): Promise<void> {\n    return SessionService.current().retire(thi" +
      "s.identity(identity), work);\n  }\n}\n/** Installation-selected paths only. Transfer validati" +
      "on remains in NativeHTTP/Files. */\nexport class HostTransferFiles implements TransferFiles" +
      "Access {\n  private readonly files: FoundationFiles;\n  private readonly snapshotRoot: strin" +
      "g;\n  constructor(context: UITurboModuleContext) {\n    this.files = new FoundationFiles(con" +
      "text, { production: true, debug: false, internal: false });\n    this.snapshotRoot = contex" +
      "t.uiAbilityContext.filesDir + '/foundation-upload';\n  }\n  target(handle: string, makeParen" +
      "t: boolean = false): string {\n    if (!handle.startsWith('staging/')) throw new Foundation" +
      "HttpError('E_FILE', 'Only staging transfers allowed');\n    return this.files.target(handle" +
      ", makeParent);\n  }\n  syncParent(file: string): void { this.files.syncParent(file); }\n  upl" +
      "oadSnapshotRoot(): string { return this.snapshotRoot; }\n}\n",
  );
  files.set(
    "harmony/entry/src/main/ets/PackageProvider.ets",
    "import { FoundationBootPackage } from '@foundation/native-boot';\nimport { FoundationSessio" +
      "nPackage } from '@foundation/native-session';\nimport { FoundationHttpPackage } from '@foun" +
      "dation/native-http';\nimport { FoundationSecurityPackage } from '@foundation/native-securit" +
      "y';\nimport { FoundationFilesPackage } from '@foundation/native-files';\nimport { HostSessio" +
      "nHttpAccess, HostTransferFiles } from './HostNativeServices';\nimport type { RNPackageConte" +
      "xt, RNOHPackage } from '@rnoh/react-native-openharmony';\nexport function getRNOHPackages(c" +
      "ontext: RNPackageContext): RNOHPackage[] {\n  return [\n    new FoundationBootPackage(contex" +
      "t),\n    new FoundationSessionPackage(context),\n    new FoundationHttpPackage(context, (uiC" +
      "ontext) => new HostTransferFiles(uiContext), { production: true, debug: false, internal: f" +
      "alse }, new HostSessionHttpAccess()),\n    new FoundationSecurityPackage(context),\n    new " +
      "FoundationFilesPackage(context, { production: true, debug: false, internal: false }),\n  ];" +
      "\n}\n",
  );
  files.set(
    "harmony/entry/src/main/cpp/PackageProvider.cpp",
    '#include "RNOH/PackageProvider.h"\n#include "FoundationBootPackage.h"\n#include "FoundationS' +
      'essionPackage.h"\n#include "FoundationHttpPackage.h"\n#include "FoundationSecurityPackage.h"' +
      '\n#include "FoundationFilesPackage.h"\nstd::vector<std::shared_ptr<rnoh::Package>> rnoh::Pac' +
      "kageProvider::getPackages(rnoh::Package::Context context) {\n  return {\n    std::make_share" +
      "d<foundation::boot::BootPackage>(context),\n    std::make_shared<foundation::session::Sessi" +
      "onPackage>(context),\n    std::make_shared<foundation::http::HttpPackage>(context),\n    std" +
      "::make_shared<foundation::security::SecurityPackage>(context),\n    std::make_shared<founda" +
      "tion::files::FilesPackage>(context),\n  };\n}\n",
  );
  files.set(
    "harmony/entry/src/main/cpp/CMakeLists.txt",
    'cmake_minimum_required(VERSION 3.13)\nproject(foundation_base_consumer)\nset(RNOH_APP_DIR "$' +
      '{CMAKE_CURRENT_SOURCE_DIR}")\nset(OH_MODULES_DIR "${CMAKE_CURRENT_SOURCE_DIR}/../../../../o' +
      'h_modules")\nset(RNOH_CPP_DIR "${OH_MODULES_DIR}/@rnoh/react-native-openharmony/src/main/cp' +
      'p")\nset(LOG_VERBOSITY_LEVEL 1)\nadd_subdirectory("${RNOH_CPP_DIR}" ./rnoh)\nadd_library(rnoh' +
      '_app SHARED PackageProvider.cpp "${RNOH_CPP_DIR}/RNOHAppNapiBridge.cpp")\ntarget_include_di' +
      'rectories(rnoh_app PRIVATE\n  "${OH_MODULES_DIR}/@foundation/native-boot/src/main/cpp"\n  "$' +
      '{OH_MODULES_DIR}/@foundation/native-session/src/main/cpp"\n  "${OH_MODULES_DIR}/@foundation' +
      '/native-http/include"\n  "${OH_MODULES_DIR}/@foundation/native-security/src/main/cpp"\n  "${' +
      'OH_MODULES_DIR}/@foundation/native-files/src/main/cpp")\ntarget_link_libraries(rnoh_app PUB' +
      "LIC rnoh)\n",
  );
  files.set(
    "harmony/entry/src/main/ets/entryability/EntryAbility.ets",
    "import { RNAbility, RNOHCoreContext } from '@rnoh/react-native-openharmony';\nimport { Boot" +
      "Coordinator } from '@foundation/native-boot';\nimport { SessionService } from '@foundation/" +
      "native-session';\nexport default class EntryAbility extends RNAbility {\n  protected overrid" +
      "e getPagePath(): string { return 'pages/Index'; }\n  protected override async onPrepareRNIn" +
      "stance(context: RNOHCoreContext): Promise<void> {\n    AppStorage.setOrCreate('FoundationBo" +
      "otAllowed', false);\n    const boot = await BootCoordinator.begin(this.context);\n    if (bo" +
      "ot.recoveryRequired) throw new Error('Native Boot recovery required');\n    // Immutable na" +
      "tive environment; there is no JS configuration setter.\n    SessionService.initialize(this." +
      "context, 'production');\n    AppStorage.setOrCreate('FoundationBootAllowed', true);\n  }\n}\n",
  );
  files.set(
    "harmony/entry/src/main/ets/pages/Index.ets",
    `import { RNApp, RNOHCoreContext, ResourceJSBundleProvider } from '@rnoh/react-native-openharmony';
import { getRNOHPackages } from '../PackageProvider';
@Entry
@Component
struct Index {
  @StorageLink('RNOHCoreContext') private context: RNOHCoreContext | undefined = undefined;
  @StorageLink('FoundationBootAllowed') private bootAllowed: boolean = false;
  build() {
    Column() {
      if (this.context && this.bootAllowed) {
        RNApp({
          rnInstanceConfig: { name: '${name}', createRNPackages: getRNOHPackages, enableDebugger: false, enablePromiseRejectErrorObject: true },
          appKey: '${name}',
          jsBundleProvider: new ResourceJSBundleProvider(this.context.uiAbilityContext.resourceManager, 'bundle.harmony.js')
        })
      } else {
        Column({ space: 16 }) {
          Text('Foundation native recovery / preparation').fontSize(24)
          Text('RN execution is paused until native Boot and Session initialization succeeds. Existing application data is retained.')
        }.padding(24)
      }
    }.width('100%').height('100%')
  }
}
`,
  );
  files.set(
    "harmony/entry/src/main/module.json5",
    files
      .get("harmony/entry/src/main/module.json5")
      .replace("ohos.permission.GET_NETWORK_INFO", "ohos.permission.INTERNET"),
  );
  files.set(
    "harmony/README.md",
    `# ${name} Foundation Harmony base\n\nIdentity: ${identity}${
      ". RN 0.84.1 / RNOH 0.84.4. This project consumes explicit static HAR inputs for RNOH, Nati" +
      "veBoot 0.1.0-next.2, NativeSession 0.1.0-next.2, NativeHTTP 0.1.0-next.2, NativeSecurity 0" +
      ".1.0-next.3 and NativeFiles 0.1.0-next.0. Supply the correct released HARs; generation val" +
      "idates file paths, not their platform implementation or provenance. There is no Storage HA" +
      "R requirement. The static HAR ETS is compiled by the consumer; it is not a precompiled ABC" +
      " deployment.\n\nRun npm install, retain package-lock.json, then npm run bundle:harmony. With" +
      " your installed DevEco SDK 6.1.1(24), set DEVECO_SDK_HOME/JAVA_HOME/NODE_HOME and RNOH_C_A" +
      "PI_ARCH=1; run ohpm install in harmony, retain its own oh-package-lock.json5, and run the " +
      "normal hvigor assembleHap. Configure your own signing identity separately. No signing acco" +
      "unt or deployment is generated.\n\nBootCoordinator.begin runs before RN starts. Recovery ref" +
      "uses RN startup. Native Session initializes once in the fixed production environment. The " +
      "ETS and C++ factories each register the five native packages exactly once. NativeHTTP dele" +
      "gates authorization and retirement to SessionService.current(); Files exposes only staging" +
      " transfer paths. HTTP uses immutable production=true/debug=false/internal=false.\n\nThe App " +
      "uses the actual four-method Session bridge. Candidate key enrollment/schema3 remains unsup" +
      "ported on Harmony; no generic fallback makes those features available. Unsupported native " +
      "capabilities or initialization failures remain errors. This minimal base includes no Debug" +
      " bridge, business authentication provider, dynamic OTA module loader or complete applicati" +
      "on-specific cleanup integrations.\n\nA generated project does not establish native build or " +
      "OS execution. HAP builds, real protected-store behavior, data-preserving upgrades and rele" +
      "ase gates require separate execution after the current implementation-only phase.\n"
    }`,
  );
  const consumer = JSON.parse(files.get("consumer.json"));
  consumer.harmonyHarInputs = coordinates.map(([option, name]) => ({
    name,
    path: fs.realpathSync(options[option]),
    provenanceVerified: false,
  }));
  files.set("consumer.json", JSON.stringify(consumer, null, 2) + "\n");
}
