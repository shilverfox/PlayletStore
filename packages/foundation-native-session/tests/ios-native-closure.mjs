import fs from "node:fs";
import path from "node:path";
import { root } from "./mobile-source-locations.mjs";

function read(relative) {
  return fs.readFileSync(path.join(root, "packages", relative), "utf8");
}
function between(source, start, end) {
  const a = source.indexOf(start),
    b = source.indexOf(end, a);
  if (a < 0 || b <= a)
    throw Error(`Native iOS declaration boundary missing: ${start} / ${end}`);
  return source.slice(a, b);
}
/** Complete extracted Session translation units with real linked dependencies.
 * This only assembles temporary host harnesses; it never changes product bodies. */
export function iosSessionHarnessClosure(source) {
  if (
    !source.includes(
      '#import "FoundationSessionResourceAuthorityV3Internal.h"',
    ) ||
    source.includes("S3UnavailableReleasePort")
  )
    return { source, sources: [] };
  let declarations =
    '#import "FoundationNetworkFenceGuard.h"\n#import "FoundationSessionNativeServices.h"\n';
  let implementations = "";
  if (!source.includes("@interface FoundationBootLedger")) {
    const header = read("foundation-native-boot/ios/FoundationBoot.h");
    declarations +=
      '#import "FoundationBootConfiguration.h"\n' +
      between(
        header,
        "@interface FoundationBootLedger",
        "+ (UIViewController *)recoveryController",
      ) +
      "@end\n";
    const boot = read("foundation-native-boot/ios/FoundationBoot.mm");
    implementations +=
      between(
        boot,
        "static const NSUInteger BootLimit",
        "+ (UIViewController *)recoveryController",
      ) + "@end\n";
  }
  if (!source.includes("@implementation FoundationSession {")) {
    declarations += `
@interface FoundationSession:NSObject
@property(nonatomic,strong) id moduleRegistry;
@end
typedef void (^RCTPromiseResolveBlock)(id);
typedef void (^RCTPromiseRejectBlock)(NSString *,NSString *,NSError *);
#define RCT_EXPORT_MODULE(name)
#define RCT_EXPORT_METHOD(method) - (void)method
#define RCT_EXPORT_BLOCKING_SYNCHRONOUS_METHOD(method) - (id)method
`;
    const session = read("foundation-native-session/ios/FoundationSession.mm");
    const start = session.indexOf("static void FSBump(");
    if (start < 0) throw Error("Native Session method boundary missing");
    implementations += session.slice(start);
  }
  source = source.replace(
    "static const NSUInteger FSLimit",
    declarations + "\nstatic const NSUInteger FSLimit",
  );
  source += "\n" + implementations;
  const sources = [];
  if (!source.includes("@implementation FoundationReleaseCurrentV3"))
    sources.push(
      "foundation-native-session/ios/FoundationSessionReleaseV3.mm",
      "foundation-native-session/ios/FoundationInstalledModulePolicyV3.mm",
    );
  if (!source.includes("@implementation FoundationNetworkReleaseDownloadV3"))
    sources.push(
      "foundation-native-http/ios/FoundationNetworkReleaseProviderV3.m",
    );
  if (!source.includes("@implementation FoundationSessionDebugDomainV3"))
    sources.push(
      "foundation-native-session/ios/FoundationSessionDebugDomainV3.mm",
      "foundation-native-session/ios/FoundationSessionDebugTaskV3.mm",
    );
  if (sources.length)
    sources.push(
      "foundation-native-files/ios/FoundationDebugModuleStoreV3.m",
      "foundation-native-files/ios/FoundationModuleLockLeaseV3.m",
      "foundation-native-files/ios/FoundationDebugModuleFilesGuardV3.m",
    );
  return {
    source,
    sources: sources.map((relative) => {
      const file = path.join(root, "packages", relative);
      fs.accessSync(file);
      return file;
    }),
  };
}

/** Opt-in host ModuleStorage implementation, after the harness OS-path redirects.
 * Only selects the actual adapter class, not App startup or owner configuration. */
export function iosHostModuleStorageFixture(source) {
  if (!source.includes("#define FOUNDATION_TEST_REAL_MODULE_STORAGE 1"))
    return null;
  if (
    !source.includes(
      "#define NSSearchPathForDirectoriesInDomains TestSearch",
    ) ||
    !source.includes('getenv("METADATA_ROOT")')
  )
    throw Error(
      "Real ModuleStorage harness requires per-case TestSearch isolation",
    );
  const host = path.join(root, "apps/mobile/ios/Boilerplate");
  const header = path.join(host, "FoundationDebugIdentityRegistry.h");
  fs.accessSync(header);
  const adapter = fs.readFileSync(
    path.join(host, "FoundationSessionHostAdapter.mm"),
    "utf8",
  );
  const implementation = between(
    adapter,
    "@interface FoundationExistingSessionModuleStorage",
    "@implementation FoundationSessionHostAdapter",
  );
  return `
#import "FoundationSessionHostInternal.h"
#import "${header}"
${implementation}
@interface SessionPortFixtureLoader:NSObject
@end
@implementation SessionPortFixtureLoader
+(void)load { if(!FoundationSessionConfigureHost([[FoundationSessionHostConfiguration alloc]initWithModuleStorage:[FoundationExistingSessionModuleStorage new]]))abort(); }
@end
`;
}
