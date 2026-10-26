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
    `const { getDefaultConfig, mergeConfig } = require('@react-native/metro-config');
const { createHarmonyMetroConfig } = require('@react-native-oh/react-native-harmony/metro.config');
module.exports = mergeConfig(getDefaultConfig(__dirname), createHarmonyMetroConfig({ reactNativeHarmonyPackageName: '@react-native-oh/react-native-harmony' }), {});
`,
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
    `import { SessionService, SessionIdentity, SessionFence, SessionError } from '@foundation/native-session';
import { NativeSessionAccess, HttpSessionIdentity, HttpSessionFence, TransferFilesAccess, FoundationHttpError } from '@foundation/native-http';
import { FoundationFiles } from '@foundation/native-files';
import { UITurboModuleContext } from '@rnoh/react-native-openharmony';

/** Delegation to the sole native Session owner, with no host ledger/key copy. */
export class HostSessionHttpAccess implements NativeSessionAccess {
  async assertAvailable(): Promise<void> { await SessionService.current().assertAvailable(); }
  private identity(value: HttpSessionIdentity): SessionIdentity {
    if (Object.keys(value).sort().join(',') !== 'accountId,appId,environment,generation,installation') throw new SessionError('Invalid HTTP Session identity', 'E_INVALID_REQUEST');
    return { accountId: value.accountId, appId: value.appId, environment: value.environment, generation: value.generation, installation: value.installation };
  }
  private fence(value: HttpSessionFence): SessionFence {
    if (Object.keys(value).sort().join(',') !== 'bootId,environment,generation,installation,realmId,revision') throw new SessionError('Invalid HTTP Session fence', 'E_INVALID_REQUEST');
    return { installation: value.installation, bootId: value.bootId, realmId: value.realmId, environment: value.environment, generation: value.generation, revision: value.revision };
  }
  async withFence<T>(identity: HttpSessionIdentity, fence: HttpSessionFence, authentication: string, work: (token: string | null) => Promise<T>): Promise<T> {
    return SessionService.current().withFence<T>(this.identity(identity), this.fence(fence), authentication, work);
  }
  async retireIdentity(identity: HttpSessionIdentity, work: () => Promise<void>): Promise<void> {
    return SessionService.current().retire(this.identity(identity), work);
  }
}
/** Installation-selected paths only. Transfer validation remains in NativeHTTP/Files. */
export class HostTransferFiles implements TransferFilesAccess {
  private readonly files: FoundationFiles;
  private readonly snapshotRoot: string;
  constructor(context: UITurboModuleContext) {
    this.files = new FoundationFiles(context, { production: true, debug: false, internal: false });
    this.snapshotRoot = context.uiAbilityContext.filesDir + '/foundation-upload';
  }
  target(handle: string, makeParent: boolean = false): string {
    if (!handle.startsWith('staging/')) throw new FoundationHttpError('E_FILE', 'Only staging transfers allowed');
    return this.files.target(handle, makeParent);
  }
  syncParent(file: string): void { this.files.syncParent(file); }
  uploadSnapshotRoot(): string { return this.snapshotRoot; }
}
`,
  );
  files.set(
    "harmony/entry/src/main/ets/PackageProvider.ets",
    `import { FoundationBootPackage } from '@foundation/native-boot';
import { FoundationSessionPackage } from '@foundation/native-session';
import { FoundationHttpPackage } from '@foundation/native-http';
import { FoundationSecurityPackage } from '@foundation/native-security';
import { FoundationFilesPackage } from '@foundation/native-files';
import { HostSessionHttpAccess, HostTransferFiles } from './HostNativeServices';
import type { RNPackageContext, RNOHPackage } from '@rnoh/react-native-openharmony';
export function getRNOHPackages(context: RNPackageContext): RNOHPackage[] {
  return [
    new FoundationBootPackage(context),
    new FoundationSessionPackage(context),
    new FoundationHttpPackage(context, (uiContext) => new HostTransferFiles(uiContext), { production: true, debug: false, internal: false }, new HostSessionHttpAccess()),
    new FoundationSecurityPackage(context),
    new FoundationFilesPackage(context, { production: true, debug: false, internal: false }),
  ];
}
`,
  );
  files.set(
    "harmony/entry/src/main/cpp/PackageProvider.cpp",
    `#include "RNOH/PackageProvider.h"
#include "FoundationBootPackage.h"
#include "FoundationSessionPackage.h"
#include "FoundationHttpPackage.h"
#include "FoundationSecurityPackage.h"
#include "FoundationFilesPackage.h"
std::vector<std::shared_ptr<rnoh::Package>> rnoh::PackageProvider::getPackages(rnoh::Package::Context context) {
  return {
    std::make_shared<foundation::boot::BootPackage>(context),
    std::make_shared<foundation::session::SessionPackage>(context),
    std::make_shared<foundation::http::HttpPackage>(context),
    std::make_shared<foundation::security::SecurityPackage>(context),
    std::make_shared<foundation::files::FilesPackage>(context),
  };
}
`,
  );
  files.set(
    "harmony/entry/src/main/cpp/CMakeLists.txt",
    `cmake_minimum_required(VERSION 3.13)
project(foundation_base_consumer)
set(RNOH_APP_DIR "\u0024{CMAKE_CURRENT_SOURCE_DIR}")
set(OH_MODULES_DIR "\u0024{CMAKE_CURRENT_SOURCE_DIR}/../../../../oh_modules")
set(RNOH_CPP_DIR "\u0024{OH_MODULES_DIR}/@rnoh/react-native-openharmony/src/main/cpp")
set(LOG_VERBOSITY_LEVEL 1)
add_subdirectory("\u0024{RNOH_CPP_DIR}" ./rnoh)
add_library(rnoh_app SHARED PackageProvider.cpp "\u0024{RNOH_CPP_DIR}/RNOHAppNapiBridge.cpp")
target_include_directories(rnoh_app PRIVATE
  "\u0024{OH_MODULES_DIR}/@foundation/native-boot/src/main/cpp"
  "\u0024{OH_MODULES_DIR}/@foundation/native-session/src/main/cpp"
  "\u0024{OH_MODULES_DIR}/@foundation/native-http/include"
  "\u0024{OH_MODULES_DIR}/@foundation/native-security/src/main/cpp"
  "\u0024{OH_MODULES_DIR}/@foundation/native-files/src/main/cpp")
target_link_libraries(rnoh_app PUBLIC rnoh)
`,
  );
  files.set(
    "harmony/entry/src/main/ets/entryability/EntryAbility.ets",
    `import { RNAbility, RNOHCoreContext } from '@rnoh/react-native-openharmony';
import { BootCoordinator } from '@foundation/native-boot';
import { SessionService } from '@foundation/native-session';
export default class EntryAbility extends RNAbility {
  protected override getPagePath(): string { return 'pages/Index'; }
  protected override async onPrepareRNInstance(context: RNOHCoreContext): Promise<void> {
    AppStorage.setOrCreate('FoundationBootAllowed', false);
    const boot = await BootCoordinator.begin(this.context);
    if (boot.recoveryRequired) throw new Error('Native Boot recovery required');
    // Immutable native environment; there is no JS configuration setter.
    SessionService.initialize(this.context, 'production');
    AppStorage.setOrCreate('FoundationBootAllowed', true);
  }
}
`,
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
    `# ${name} Foundation Harmony base\n\nIdentity: ${identity}. RN 0.84.1 / RNOH 0.84.4. This project consumes explicit static HAR inputs for RNOH, NativeBoot 0.1.0-next.1, NativeSession 0.1.0-next.1, NativeHTTP 0.1.0-next.1, NativeSecurity 0.1.0-next.3 and NativeFiles 0.1.0-next.0. Supply the correct released HARs; generation validates file paths, not their platform implementation or provenance. There is no Storage HAR requirement. The static HAR ETS is compiled by the consumer; it is not a precompiled ABC deployment.\n\nRun npm install, retain package-lock.json, then npm run bundle:harmony. With your installed DevEco SDK 6.1.1(24), set DEVECO_SDK_HOME/JAVA_HOME/NODE_HOME and RNOH_C_API_ARCH=1; run ohpm install in harmony, retain its own oh-package-lock.json5, and run the normal hvigor assembleHap. Configure your own signing identity separately. No signing account or deployment is generated.\n\nBootCoordinator.begin runs before RN starts. Recovery refuses RN startup. Native Session initializes once in the fixed production environment. The ETS and C++ factories each register the five native packages exactly once. NativeHTTP delegates authorization and retirement to SessionService.current(); Files exposes only staging transfer paths. HTTP uses immutable production=true/debug=false/internal=false.\n\nThe App uses the actual four-method Session bridge. Candidate key enrollment/schema3 remains unsupported on Harmony; no generic fallback makes those features available. Unsupported native capabilities or initialization failures remain errors. This minimal base includes no Debug bridge, business authentication provider, dynamic OTA module loader or complete application-specific cleanup integrations.\n\nA generated project does not establish native build or OS execution. HAP builds, real protected-store behavior, data-preserving upgrades and release gates require separate execution after the current implementation-only phase.\n`,
  );
  const consumer = JSON.parse(files.get("consumer.json"));
  consumer.harmonyHarInputs = coordinates.map(([option, name]) => ({
    name,
    path: fs.realpathSync(options[option]),
    provenanceVerified: false,
  }));
  files.set("consumer.json", JSON.stringify(consumer, null, 2) + "\n");
}
