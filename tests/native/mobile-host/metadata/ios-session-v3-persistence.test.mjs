import test, { after } from "node:test";
import assert from "node:assert/strict";
import {
  mkdtempSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
  readdirSync,
  rmSync,
  lstatSync,
  existsSync,
  realpathSync,
} from "node:fs";
import { spawnSync } from "../../../../packages/foundation-native-session/tests/native-port-process.mjs";
import { createHash } from "node:crypto";
import { tmpdir } from "node:os";
import path from "node:path";
const ROOT = process.cwd(),
  NATIVE = path.join(ROOT, "packages/foundation-native-session/ios");
const enabled =
  process.platform === "darwin" &&
  process.env.FOUNDATION_IOS_SESSION_V3_PERSISTENCE_TESTS === "1";
const native = (name, fn) => test(name, { skip: !enabled }, fn);
let work,
  binary,
  serial = 0;
function command(program, args) {
  const r = spawnSync(program, args, { cwd: ROOT, encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr || r.stdout);
  return r.stdout.trim();
}
function prepare() {
  if (work) return;
  work = realpathSync(mkdtempSync(path.join(tmpdir(), "b15-ios-session3-")));
  const app = path.join(work, "Session3.app/Contents");
  mkdirSync(path.join(app, "MacOS"), { recursive: true });
  writeFileSync(
    path.join(app, "Info.plist"),
    '<?xml version="1.0"?><plist version="1.0"><dict><key>CFBundleIdentifier</key><string>org.foundation.Session3PersistenceTest</string><key>CFBundleExecutable</key><string>session3</string><key>CFBundlePackageType</key><string>APPL</string></dict></plist>',
  );
  binary = path.join(app, "MacOS/session3");
  const lib = path.join(work, "libSession3Crypto.dylib");
  command("xcrun", [
    "swiftc",
    "-emit-library",
    path.join(
      process.cwd(),
      "packages/foundation-native-storage/ios/FoundationSessionCrypto.swift",
    ),
    "-o",
    lib,
  ]);
  const old = readFileSync(
    path.join(ROOT, "tests/native/mobile-host/metadata/ios-commit.test.mjs"),
    "utf8",
  );
  const prefix = old.slice(
    old.indexOf("String.raw`") + 11,
    old.indexOf("` +\n    s +"),
  );
  const functions = old.slice(
    old.indexOf("static id TestSession"),
    old.indexOf("int main(int argc"),
  );
  const session = readFileSync(
      path.join(
        ROOT,
        "packages/foundation-native-session/ios/FoundationSession.mm",
      ),
      "utf8",
    ),
    image = readFileSync(
      path.join(
        process.cwd(),
        "packages/foundation-native-image/ios/FoundationImage.mm",
      ),
      "utf8",
    );
  const source =
    prefix +
    String.raw`
#import <FoundationNativeHttp/FoundationNetworkFenceGuard.h>
#import <FoundationNativeBoot/FoundationBootConfiguration.h>
// Explicit Boot configuration port model; this harness has no enabled journal.
void FoundationConfigureReleaseFailureJournal(BOOL enabled){FMCRequire(!enabled);}
// Persistence-only Boot port model. No producer/attach acceptance is claimed;
// methods merely provide the same gate shape for otherwise unused SDK classes.
@interface FoundationBootLedger:NSObject
+ (NSDictionary *)snapshot;
+ (id)withSessionGate:(NSString *)boot work:(id(^)(void))work;
+ (id)withReleaseLaunchGate:(NSString *)boot
                   scopeKey:(NSString *)scope
                  releaseId:(NSString *)release
                   launchId:(NSString *)launch
                 generation:(NSNumber *)generation
                       work:(id (^)(void))work;
@end
@implementation FoundationBootLedger
+ (id)withReleaseLaunchGate:(NSString *)boot
                   scopeKey:(NSString *)scope
                  releaseId:(NSString *)release
                   launchId:(NSString *)launch
                 generation:(NSNumber *)generation
                       work:(id (^)(void))work {
  @throw
      [NSException exceptionWithName:@"UnexercisedReleaseLaunchGatePort"
                              reason:@"Persistence-only fixture must not imply "
                                     @"a successful release launch authority"
                            userInfo:nil];
}
+ (NSDictionary *)snapshot{return @{@"bootId":@"boot"};}
+ (id)withSessionGate:(NSString *)boot work:(id(^)(void))work{FMCRequire([boot isEqual:@"boot"]);return work();}
@end
// Unused Release authority ports reject rather than model successful transport.
#import "FoundationSessionReleaseV3Internal.h"
static void S3UnavailableReleasePort(void) {
  @throw [NSException
      exceptionWithName:@"UnexercisedReleasePort"
                 reason:@"Persistence-only fixture has no release authority"
               userInfo:nil];
}
FoundationReleaseRuntimeV3 *FoundationReleaseRuntimeForCallerV3(id caller) {
  S3UnavailableReleasePort();
  return nil;
}
FoundationInstalledModulePolicyV3 *
FoundationSessionReleaseRequiredPolicyV3(void) {
  S3UnavailableReleasePort();
  return nil;
}
@implementation FoundationReleaseCurrentV3
+ (instancetype)parse:(NSDictionary *)input {
  S3UnavailableReleasePort();
  return nil;
}
@end
@implementation FoundationNetworkReleaseDownloadV3
- (instancetype)init {
  S3UnavailableReleasePort();
  return nil;
}
@end
static void S3Cut(NSString *phase){if([NSProcessInfo.processInfo.environment[@"PERSISTENCE_CUT"]isEqual:phase])kill(getpid(),SIGKILL);}
#define FOUNDATION_SESSION_PERSISTENCE_V3_TEST_CUT S3Cut
` +
    session.slice(
      session.indexOf("static const NSUInteger FSLimit"),
      session.indexOf("static void FSBump("),
    ) +
    image.slice(
      image.indexOf("static const NSUInteger FIEncoded"),
      image.indexOf("@interface FIEntry"),
    ) +
    String.raw`
#import "FoundationSessionPersistenceV3.h"
` +
    functions +
    String.raw`
static NSString *S3SavedSource(void){return [NSProcessInfo.processInfo.environment[@"METADATA_ROOT"]stringByAppendingPathComponent:@"synthetic-source.enc"];}
static NSDictionary *S3Source(NSData *key){NSData *cipher=FMCRead(S3SavedSource(),FSLimit);NSError *e=nil;NSData *plain=[FSSessionCrypto open:cipher key:key aad:FSAAD(FSHash(key))error:&e];FMCRequire(plain);return FSParse(plain);}
static NSDictionary *S3View(NSString *root,NSData *key,NSDictionary *payload){NSDictionary *floor=FSCommitFloor(FSHash(key)),*m=payload[@"lifecycle"][@"migration"],*ref=payload[@"networkHead"][@"references"][@"legacyNegative"];NSDictionary *source=S3Source(key);return @{@"version":payload[@"formatVersion"],@"generation":payload[@"fence"][@"generation"],@"revision":payload[@"fence"][@"revision"],@"protectedVersion":floor[@"version"],@"protectedTx":floor[@"transactionId"],@"cipherHash":FSHash(FSKeychainRead(FSHash(key))),@"assetHash":ref[@"cipherHash"]?:NSNull.null,@"legacyCount":@([payload[@"debugHead"][@"legacy"]count]),@"escrowPreserved":@([source[@"debugRegistry"][@"handoffEscrow"]isEqual:payload[@"debugHead"][@"references"][@"handoffEscrow"]]),@"sourceDebugDigest":m[@"sourceDigests"][@"debug"]?:NSNull.null,@"expectedSourceDebugDigest":FSP3RegistryDigest(source[@"debugRegistry"]),@"sourceCanonicalNoSlashDigest":FSP3HeadDigest(source[@"debugRegistry"]),@"networkCount":ref[@"sourceCount"]?:NSNull.null,@"enrollmentCount":@([payload[@"lifecycle"][@"enrollment"]count]),@"closed":payload[@"lifecycle"][@"producerClosedThrough"]?:NSNull.null,@"publicPreserved":@([FSPublic(source)isEqual:FSPublic(payload)]),@"credentialsPreserved":@([source[@"credentials"]isEqual:payload[@"credentials"]]),@"receiptsPreserved":@([source[@"receipts"]isEqual:payload[@"receipts"]]&&[source[@"order"]isEqual:payload[@"order"]])};}
static NSMutableDictionary *S3OverBudget(NSDictionary *value){NSMutableDictionary *p=FSP3Clone(value);NSMutableDictionary *session=FSP3Clone(p[@"debugHead"][@"legacy"][0][@"payload"][@"sessions"][0]);session[@"stages"]=@[];session[@"repairs"]=@[];NSString *link=[@"foundation-debug://session?url=" stringByPaddingToLength:16384 withString:@"x" startingAtIndex:0];session[@"handoff"]=@{@"link":link,@"digest":FDHash([link dataUsingEncoding:NSUTF8StringEncoding]),@"expiresAt":@4102444800000ULL};NSMutableArray *sessions=[NSMutableArray new];for(NSUInteger i=0;i<30;i++){NSMutableDictionary *copy=FSP3Clone(session);NSString *sid=[NSString stringWithFormat:@"session-%lu",(unsigned long)i];copy[@"debugSessionId"]=sid;copy[@"namespace"]=[NSString stringWithFormat:@"debug/%@/synthetic-module",sid];[sessions addObject:copy];}p[@"debugHead"][@"legacy"][0][@"payload"][@"sessions"]=sessions;return p;}
static id S3Operation(NSString *action){return FSLocked(^id(NSString *root){NSData *key=FSRead([root stringByAppendingPathComponent:@"installation.secret"]);if([action hasPrefix:@"seed"]){NSMutableDictionary *p=FSLoad(root,&key);BOOL auth=![action isEqual:@"seed-anonymous"];p[@"phase"]=auth?@"authenticated":@"anonymous";p[@"accountId"]=auth?@"synthetic-account":NSNull.null;p[@"expiresAt"]=auth?@(FSNow()+3600000):NSNull.null;p[@"credentials"]=auth?@{@"accessToken":@"synthetic-access",@"refreshToken":@"synthetic-refresh",@"expiresAt":p[@"expiresAt"]}:NSNull.null;NSDictionary *identity=FDStateIdentity(p,NSBundle.mainBundle.bundleIdentifier);NSString *link=[NSString stringWithFormat:@"foundation-debug://session?url=https%%3A%%2F%%2Fsynthetic.invalid%%2Fmodule&note=literal%C/",(unichar)92];NSDictionary *h=@{@"link":link,@"digest":FDHash([link dataUsingEncoding:NSUTF8StringEncoding]),@"expiresAt":@(FSNow()+3600000)};NSDictionary *session=@{@"debugSessionId":@"synthetic-session",@"moduleId":@"synthetic-module",@"namespace":@"debug/synthetic-session/synthetic-module",@"owner":@{@"moduleId":@"synthetic-controller",@"sessionId":@"synthetic-owner"},@"creatorRealmId":p[@"fence"][@"realmId"],@"executionRealmId":NSNull.null,@"stages":@[@"staging/modules-debug-v2-synthetic-stage"],@"repairs":@[@{@"journal":@"journals/debug-v2-synthetic-repair.json",@"stage":@"staging/modules-debug-v2-synthetic-stage",@"target":[@"installed/debug/synthetic-session/synthetic-module/" stringByAppendingString:FSHash([@"artifact" dataUsingEncoding:NSUTF8StringEncoding])],@"quarantine":@"quarantine/debug-v2-synthetic-repair"}],@"handoff":h};p[@"debugRegistry"]=@{@"schemaVersion":@2,@"records":@[@{@"identity":identity,@"status":@"prepared",@"sessions":@[session]}],@"handoffEscrow":NSNull.null};p[@"networkRetirements"]=[action isEqual:@"seed-empty"]?@[]:@[FSHash([@"old-1" dataUsingEncoding:NSUTF8StringEncoding]),FSHash([@"old-2" dataUsingEncoding:NSUTF8StringEncoding])];if([action isEqual:@"seed-max"]){NSMutableArray *keys=[NSMutableArray new];for(NSUInteger i=0;i<12000;i++)[keys addObject:FSHash([[NSString stringWithFormat:@"negative-%lu",(unsigned long)i]dataUsingEncoding:NSUTF8StringEncoding])];p[@"networkRetirements"]=keys;NSString *pair=[NSString stringWithFormat:@"%C%C",(unichar)34,(unichar)92],*token=[@"" stringByPaddingToLength:16384 withString:pair startingAtIndex:0];p[@"credentials"]=@{@"accessToken":token,@"refreshToken":token,@"expiresAt":p[@"expiresAt"]};}
 if([action isEqual:@"seed-escrow"]){NSMutableDictionary *previous=[identity mutableCopy];previous[@"generation"]=@([identity[@"generation"]unsignedLongLongValue]-1);NSMutableDictionary *oldSession=FSP3Clone(session);oldSession[@"stages"]=@[];oldSession[@"repairs"]=@[];oldSession[@"handoff"]=NSNull.null;NSDictionary *escrow=@{@"sourceIdentity":previous,@"targetGeneration":identity[@"generation"],@"restoreTicket":@"synthetic-restore",@"eligibleIdentity":identity,@"debugSessionId":session[@"debugSessionId"],@"moduleId":session[@"moduleId"],@"namespace":session[@"namespace"],@"link":h[@"link"],@"digest":h[@"digest"],@"expiresAt":h[@"expiresAt"]};p[@"debugRegistry"]=@{@"schemaVersion":@2,@"records":@[@{@"identity":previous,@"status":@"completed",@"sessions":@[oldSession]},@{@"identity":identity,@"status":@"prepared",@"sessions":@[]}],@"handoffEscrow":escrow};}
 NSString *op=@"synthetic-old-receipt";p[@"receipts"]=@{op:@{@"requestHash":FSHash([@"request" dataUsingEncoding:NSUTF8StringEncoding]),@"receipt":@{@"operationId":op,@"status":@"committed",@"code":@"OK",@"state":FSPublic(p),@"ticket":NSNull.null}}};p[@"order"]=@[op];FSSave(root,key,p,YES);FMCAtomic(S3SavedSource(),FSKeychainRead(FSHash(key)),FSLimit,nil);return @{};}
 if([action isEqual:@"legacy-no-protected"]){FMCRemove(TestSecure(FSCommitQuery(FSHash(key))));FMCRemove([root stringByAppendingPathComponent:@"commit-v3.marker"]);return @{};}
 if([action isEqual:@"pending-evidence"]||[action isEqual:@"foreign-inner"]){FNCConfig c{};c.session=FSCommitConfig(root,key,FSHash(key),NO);NSDictionary *plan=FNCDecode(c,FNCRead(FNCPath(c,@"outer.prepare"),FNCOuterLimit));if([action isEqual:@"foreign-inner"]){NSMutableDictionary *inner=[FNCInner(c,plan)mutableCopy];inner[@"transactionId"]=NSUUID.UUID.UUIDString.lowercaseString;FMCAtomic(FMCJournalPath(c.session),FNCInnerEnvelope(c,inner),FMCJournalLimit,nil);return @{};}return @{@"targetHash":plan[@"sessionCandidateHash"],@"targetTx":plan[@"sessionTransactionId"],@"assetHash":plan[@"assetReference"][@"cipherHash"]};}
 FSP3Store store(root,key);
 if([action isEqual:@"load-private"]){NSDictionary *p=store.persistedPayload();return S3View(root,key,p);}
 if([action isEqual:@"legacy-load"]){FSLoad(root,&key);return @{};}
 if([action isEqual:@"legacy-write"]){NSMutableDictionary *p=[S3Source(key)mutableCopy];FSSave(root,key,p,YES);return @{};}
 if([action isEqual:@"preflight-with-existing-wal"]){NSDictionary *before=store.persistedPayload();NSMutableDictionary *next=FSP3Clone(before);next[@"debugHead"][@"revision"]=@([next[@"debugHead"][@"revision"]unsignedLongLongValue]+1);next[@"lifecycle"][@"migration"][@"targetDigests"][@"debug"]=FSP3HeadDigest(next[@"debugHead"]);NSError *e=nil;NSData *candidate=[FSSessionCrypto seal:FSC3Encode(next,NSBundle.mainBundle.bundleIdentifier,FSHash(key))key:key aad:FSAAD(FSHash(key))error:&e];FMCConfig c=FSCommitConfig(root,key,FSHash(key),NO);NSData *active=FSKeychainRead(FSHash(key));NSDictionary *protectedFloor=FSCommitFloor(FSHash(key));NSArray *rows=@[@{@"name":@"session-protected",@"before":FMCBinding(protectedFloor),@"after":@{@"version":@([protectedFloor[@"version"]unsignedLongLongValue]+1),@"digest":FSHash(candidate)}},@{@"name":@"session-file-anchor",@"before":@{@"version":before[@"fence"][@"revision"],@"digest":FSHash(active)},@"after":@{@"version":before[@"fence"][@"revision"],@"digest":FSHash(candidate)}}];NSString *tx=NSUUID.UUID.UUIDString;NSDictionary *inner=@{@"formatVersion":@1,@"transactionId":tx,@"domain":@"session",@"appId":NSBundle.mainBundle.bundleIdentifier,@"installation":FSHash(key),@"beforeCipherHash":FSHash(active),@"candidateHash":FSHash(candidate),@"candidateCipher":[candidate base64EncodedStringWithOptions:0],@"floors":rows};NSData *sealed=c.seal(FMCJSON(inner,FMCJournalLimit),FMCAAD(c,tx));NSData *wal=FMCJSON(@{@"formatVersion":@1,@"transactionId":tx,@"cipher":[sealed base64EncodedStringWithOptions:0]},FMCJournalLimit);FMCAtomic(FMCJournalPath(c),wal,FMCJournalLimit,nil);NSString *code=@"";@try{store.writeV3(S3OverBudget(before));}@catch(NSException *ex){code=ex.reason;}return @{@"code":code,@"floorUnchanged":@([FSCommitFloor(FSHash(key))isEqual:protectedFloor]),@"activeUnchanged":@([FSKeychainRead(FSHash(key))isEqual:active]),@"walUnchanged":@([FMCRead(FMCJournalPath(c),FMCJournalLimit)isEqual:wal]),@"targetHash":FSHash(candidate),@"targetTx":tx};}
 if([action isEqual:@"write"]||[action hasPrefix:@"write-bad-"]){NSMutableDictionary *p=FSP3Clone(store.persistedPayload());p[@"debugHead"][@"revision"]=@([p[@"debugHead"][@"revision"]unsignedLongLongValue]+1);p[@"lifecycle"][@"migration"][@"targetDigests"][@"debug"]=FSP3HeadDigest(p[@"debugHead"]);if([action isEqual:@"write-bad-new-row"])p[@"networkHead"][@"legacy"]=@[@{@"identity":FDStateIdentity(p,NSBundle.mainBundle.bundleIdentifier),@"status":@"prepared",@"payload":@{},@"sourceVersion":@2,@"sourceDigest":FSP3NetworkDigest(@[])}];if([action isEqual:@"write-bad-new-coverage"])p[@"debugHead"][@"environments"][@"development"]=@{@"coverageId":@"unproven",@"startGeneration":@0,@"retiredThrough":@(-1)};if([action isEqual:@"write-bad-closed-advance"])p[@"lifecycle"][@"producerClosedThrough"]=@0;if([action isEqual:@"write-bad-escrow-delete"])p[@"debugHead"][@"references"][@"handoffEscrow"]=NSNull.null;if([action isEqual:@"write-bad-escrow-change"])p[@"debugHead"][@"references"][@"handoffEscrow"][@"restoreTicket"]=@"different-ticket";if([action isEqual:@"write-bad-generation"])p[@"fence"][@"generation"]=@([p[@"fence"][@"generation"]unsignedLongLongValue]+1);if([action isEqual:@"write-bad-credentials"])p[@"credentials"][@"accessToken"]=@"changed";if([action isEqual:@"write-bad-rows"])p[@"debugHead"][@"legacy"]=[NSMutableArray new];if([action isEqual:@"write-bad-head-revision"])p[@"debugHead"][@"revision"]=@0;if([action isEqual:@"write-bad-enrollment"])p[@"lifecycle"][@"enrollment"][@"debug"]=@{@"coverageId":@"fake",@"environment":p[@"fence"][@"environment"],@"startGeneration":p[@"fence"][@"generation"]};if([action isEqual:@"write-bad-receipts"]){p[@"receipts"]=[NSMutableDictionary new];p[@"order"]=[NSMutableArray new];}if([action isEqual:@"write-bad-budget"])p=S3OverBudget(p);store.writeV3(p);return S3View(root,key,store.persistedPayload());}
 if([action isEqual:@"downgrade"]){store.persistedPayload();store.writeV3(S3Source(key));return @{};}
 if([action isEqual:@"stale-cas"]){FSP3Store other(root,key);NSDictionary *old=store.persistedPayload();NSMutableDictionary *newer=FSP3Clone(other.persistedPayload());newer[@"debugHead"][@"revision"]=@([newer[@"debugHead"][@"revision"]unsignedLongLongValue]+1);newer[@"lifecycle"][@"migration"][@"targetDigests"][@"debug"]=FSP3HeadDigest(newer[@"debugHead"]);other.writeV3(newer);NSData *stable=FSKeychainRead(FSHash(key));NSUInteger rejected=0;for(NSUInteger n=0;n<2;n++)@try{store.writeV3(old);}@catch(NSException *){rejected++;}FMCRequire([stable isEqual:FSKeychainRead(FSHash(key))]);return @{@"rejected":@(rejected)};}
 if([action isEqual:@"wrong-ref-write"]){NSMutableDictionary *p=FSP3Clone(store.persistedPayload());p[@"networkHead"][@"references"][@"legacyNegative"][@"assetId"]=NSUUID.UUID.UUIDString.lowercaseString;store.writeV3(p);return @{};}
 if([action isEqual:@"bad-source-registry"]||[action isEqual:@"bad-source-pending"]||[action isEqual:@"bad-source-refresh"]){NSMutableDictionary *p=FSLoad(root,&key);if([action isEqual:@"bad-source-registry"])p[@"debugRegistry"]=NSNull.null;else if([action isEqual:@"bad-source-refresh"])p[@"refresh"]=@{@"ticket":@"refresh",@"bootId":p[@"fence"][@"bootId"],@"realmId":p[@"fence"][@"realmId"],@"deadline":@(FSNow()+10000)};else{NSDictionary *previous=FSPublic(p);p[@"phase"]=@"transitioning";p[@"accountId"]=NSNull.null;p[@"expiresAt"]=NSNull.null;p[@"credentials"]=NSNull.null;p[@"pending"]=@{@"ticket":@"pending",@"intent":@"switch",@"cleanupPrevious":previous,@"acked":@NO,@"bootId":p[@"fence"][@"bootId"],@"realmId":p[@"fence"][@"realmId"]};}FSSave(root,key,p,YES);return @{};}
 NSDictionary *source=store.persistedPayload();NSMutableDictionary *target=FSP3Clone(FSP3PartialMigrationTarget(source,@"synthetic-partial-migration"));
 if([action isEqual:@"bad-target-escrow"])target[@"debugHead"][@"references"][@"handoffEscrow"]=NSNull.null;if([action isEqual:@"bad-target-public"])target[@"fence"][@"revision"]=@([target[@"fence"][@"revision"]unsignedLongLongValue]+1);
 if([action isEqual:@"bad-target-credentials"])target[@"credentials"][@"accessToken"]=@"changed";
 if([action isEqual:@"bad-target-receipt"]){target[@"receipts"]=[NSMutableDictionary new];target[@"order"]=[NSMutableArray new];}
 if([action isEqual:@"bad-target-debug-row"])target[@"debugHead"][@"legacy"]=[NSMutableArray new];
 if([action isEqual:@"bad-target-repair"])target[@"debugHead"][@"legacy"][0][@"payload"][@"sessions"][0][@"repairs"]=[NSMutableArray new];
 if([action isEqual:@"bad-target-enrollment"])target[@"lifecycle"][@"enrollment"][@"debug"]=@{@"coverageId":@"made-up",@"environment":source[@"fence"][@"environment"],@"startGeneration":source[@"fence"][@"generation"]};
 if([action isEqual:@"bad-target-completion"])target[@"lifecycle"][@"migration"][@"completedDomains"]=@[@"image"];
 if([action isEqual:@"bad-target-source-digest"])target[@"lifecycle"][@"migration"][@"sourceDigests"][@"debug"]=[@"a" stringByPaddingToLength:64 withString:@"a" startingAtIndex:0];
 FNCResult result=store.controlledMigration(target);NSDictionary *p=store.persistedPayload();NSMutableDictionary *view=[S3View(root,key,p)mutableCopy];view[@"result"]=result==FNCResult::COMMITTED?@"COMMITTED":@"RECOVERED";return view;
 });}
int main(int argc,char **argv){@autoreleasepool{@try{NSString *action=@(argv[1]);id result=[action isEqual:@"init"]?TestSession(action):S3Operation(action);NSData *out=FMCJSON(result,8192);fwrite(out.bytes,1,out.length,stdout);return 0;}@catch(NSException *e){if(getenv("PERSISTENCE_TEST_STACK"))fprintf(stderr,"%s",[[e.callStackSymbols componentsJoinedByString:@"\n"]UTF8String]);fputs("session3-persistence-blocked",stderr);return 2;}}}
`;
  const file = path.join(work, "session3.mm");
  writeFileSync(file, source);
  command("xcrun", [
    "clang++",
    "-std=c++20",
    "-fobjc-arc",
    "-framework",
    "Foundation",
    "-framework",
    "Security",
    "-I",
    NATIVE,
    file,
    lib,
    // native-port-process supplies these shared resource units once with host configuration.
    "-o",
    binary,
  ]);
  const sdk = command("xcrun", ["--sdk", "iphonesimulator", "--show-sdk-path"]);
  command("xcrun", [
    "clang++",
    "-std=c++20",
    "-fobjc-arc",
    "-fmodules",
    "-target",
    "arm64-apple-ios15.1-simulator",
    "-isysroot",
    sdk,
    "-I",
    NATIVE,
    "-c",
    file,
    "-o",
    path.join(work, "session3-sdk.o"),
  ]);
}
function run(dir, action, env = {}) {
  prepare();
  return spawnSync(binary, [action], {
    encoding: "utf8",
    env: { ...process.env, METADATA_ROOT: dir, ...env },
    timeout: 15000,
  });
}
function ok(dir, action, env) {
  const r = run(dir, action, env);
  assert.equal(r.status, 0, r.stderr || r.stdout);
  return JSON.parse(r.stdout);
}
function fixture(seed = "seed-authenticated") {
  prepare();
  const dir = path.join(work, `case-${++serial}`);
  mkdirSync(path.join(dir, "support"), { recursive: true, mode: 0o700 });
  mkdirSync(path.join(dir, "keychain"), { mode: 0o700 });
  ok(dir, "init");
  ok(dir, seed);
  return {
    dir,
    root: path.join(dir, "support/foundation-session-v2"),
    asset: path.join(
      dir,
      "support/foundation-session-v2/network-legacy-v3/negative.enc",
    ),
  };
}
function inventory(dir) {
  const rows = {};
  function walk(at) {
    for (const n of readdirSync(at)) {
      const f = path.join(at, n),
        s = lstatSync(f);
      if (s.isDirectory()) walk(f);
      else
        rows[path.relative(dir, f)] = {
          bytes: s.size,
          mode: s.mode & 0o777,
          mtime: s.mtimeMs,
          sha256: createHash("sha256").update(readFileSync(f)).digest("hex"),
        };
    }
  }
  walk(dir);
  return rows;
}
function blocked(dir, action) {
  const before = inventory(dir),
    r = run(dir, action);
  assert.equal(r.status, 2, r.stderr || r.stdout);
  assert.deepEqual(inventory(dir), before);
}
after(() => {
  if (work) rmSync(work, { recursive: true, force: true });
});
native(
  "actual private adapter migrates trusted v2 through full v3 codec preserving public/credentials/receipts and original provenance",
  () => {
    for (const seed of ["seed-authenticated", "seed-anonymous", "seed-empty"]) {
      const f = fixture(seed);
      const view = ok(f.dir, "migrate");
      assert.equal(view.version, 3);
      assert.equal(view.result, "COMMITTED");
      assert.equal(view.publicPreserved, true);
      assert.equal(view.credentialsPreserved, true);
      assert.equal(view.receiptsPreserved, true);
      assert.equal(view.sourceDebugDigest, view.expectedSourceDebugDigest);
      assert.notEqual(
        view.sourceDebugDigest,
        view.sourceCanonicalNoSlashDigest,
      );
      assert.equal(view.legacyCount, 1);
      assert.equal(view.enrollmentCount, 0);
      assert.equal(view.closed, -1);
      assert.equal(view.networkCount, seed === "seed-empty" ? 0 : 2);
    }
  },
);
native(
  "ordinary metadata-only schema3 writes advance protected floor without public revision and retain historical immutable asset",
  () => {
    const f = fixture();
    let view = ok(f.dir, "migrate");
    const initial = view,
      asset = readFileSync(f.asset);
    for (let n = 0; n < 8; n++) {
      view = ok(f.dir, "write");
      assert.equal(view.revision, initial.revision);
      assert.equal(view.publicPreserved, true);
      assert.equal(view.protectedVersion, initial.protectedVersion + n + 1);
      assert.equal(view.assetHash, initial.assetHash);
      assert.deepEqual(readFileSync(f.asset), asset);
    }
    assert.equal(ok(f.dir, "load-private").version, 3);
  },
);
native(
  "legacy actual FSLoad/FSSave consumers and explicit writeV3 downgrade remain rejected without mutation",
  () => {
    const f = fixture();
    ok(f.dir, "migrate");
    for (const action of [
      "legacy-load",
      "legacy-write",
      "downgrade",
      "wrong-ref-write",
    ])
      blocked(f.dir, action);
    assert.equal(ok(f.dir, "load-private").version, 3);
  },
);
native(
  "native migration preservation rejects changed public/credentials/receipts/Debug facts and invented completion",
  () => {
    for (const action of [
      "bad-target-public",
      "bad-target-credentials",
      "bad-target-receipt",
      "bad-target-debug-row",
      "bad-target-repair",
      "bad-target-enrollment",
      "bad-target-completion",
      "bad-target-source-digest",
    ]) {
      const f = fixture();
      blocked(f.dir, action);
      assert.equal(existsSync(path.dirname(f.asset)), false);
    }
  },
);
native("unstable or unmapped v2 sources are preserved and refused", () => {
  for (const action of [
    "bad-source-registry",
    "bad-source-pending",
    "bad-source-refresh",
  ]) {
    const f = fixture();
    ok(f.dir, action);
    blocked(f.dir, "migrate");
    assert.equal(existsSync(path.dirname(f.asset)), false);
  }
});
native(
  "stale native CAS remains stale across retries until an explicit fresh load",
  () => {
    const f = fixture();
    ok(f.dir, "migrate");
    assert.deepEqual(ok(f.dir, "stale-cas"), { rejected: 2 });
  },
);
native(
  "real outer/asset cuts reload through outer-first production adapter with exact original target and inner transaction",
  () => {
    for (const phase of [
      "outer-prepared",
      "negative.enc:temp-fsync",
      "asset-published",
      "asset-verified",
      "session-committed",
      "target-verified",
    ]) {
      const f = fixture();
      assert.equal(
        run(f.dir, "migrate", { PERSISTENCE_CUT: phase }).signal,
        "SIGKILL",
      );
      const expected = ok(f.dir, "pending-evidence");
      const view = ok(f.dir, "load-private");
      assert.equal(view.version, 3);
      assert.equal(view.cipherHash, expected.targetHash);
      assert.equal(view.protectedTx, expected.targetTx);
      assert.equal(view.assetHash, expected.assetHash);
      assert.equal(view.publicPreserved, true);
      assert.equal(view.credentialsPreserved, true);
      assert.equal(view.receiptsPreserved, true);
    }
  },
);
native(
  "real inner WAL/floor/publish cuts resume exact full schema3 candidate using native source/target providers",
  () => {
    for (const phase of [
      "prepared",
      "floor:session-protected",
      "floor:session-file-anchor",
      "published",
      "finalized",
      "verified",
    ]) {
      const f = fixture();
      assert.equal(
        run(f.dir, "migrate", { METADATA_CUT: phase }).signal,
        "SIGKILL",
      );
      const expected = ok(f.dir, "pending-evidence");
      const view = ok(f.dir, "load-private");
      assert.equal(view.version, 3);
      assert.equal(view.cipherHash, expected.targetHash);
      assert.equal(view.protectedTx, expected.targetTx);
      assert.equal(view.assetHash, expected.assetHash);
      assert.equal(view.publicPreserved, true);
      assert.equal(view.legacyCount, 1);
    }
    for (const phase of [
      "floor:session-protected",
      "floor:session-file-anchor",
    ]) {
      const f = fixture();
      assert.equal(
        run(f.dir, "migrate", { METADATA_CUT: phase }).signal,
        "SIGKILL",
      );
      const expected = ok(f.dir, "pending-evidence");
      rmSync(path.join(f.root, "metadata-prepare.enc"));
      const view = ok(f.dir, "load-private");
      assert.equal(view.cipherHash, expected.targetHash);
      assert.equal(view.protectedTx, expected.targetTx);
      assert.equal(view.assetHash, expected.assetHash);
    }
  },
);
native(
  "metadata writer retains exact public/credentials/result and unresolved rows while head revision cannot roll back",
  () => {
    const f = fixture();
    ok(f.dir, "migrate");
    ok(f.dir, "write");
    for (const action of [
      "write-bad-generation",
      "write-bad-credentials",
      "write-bad-rows",
      "write-bad-head-revision",
      "write-bad-enrollment",
      "write-bad-receipts",
      "write-bad-budget",
      "write-bad-new-row",
      "write-bad-new-coverage",
      "write-bad-closed-advance",
    ])
      blocked(f.dir, action);
  },
);
native(
  "over-budget new metadata request rejects before routing an existing valid WAL; explicit loader later recovers that transaction",
  () => {
    const f = fixture();
    const start = ok(f.dir, "migrate");
    const result = ok(f.dir, "preflight-with-existing-wal");
    assert.equal(result.code, "E_IDENTITY_METADATA_CAPACITY");
    assert.equal(result.floorUnchanged, true);
    assert.equal(result.activeUnchanged, true);
    assert.equal(result.walUnchanged, true);
    const final = ok(f.dir, "load-private");
    assert.equal(final.cipherHash, result.targetHash);
    assert.equal(final.protectedTx, result.targetTx);
    assert.equal(final.protectedVersion, start.protectedVersion + 1);
  },
);
native(
  "real schema3 ordinary write cuts resume without reusing historical source floors or changing asset bytes",
  () => {
    for (const phase of [
      "prepared",
      "floor:session-protected",
      "floor:session-file-anchor",
      "published",
      "finalized",
    ]) {
      const f = fixture();
      const before = ok(f.dir, "migrate"),
        asset = readFileSync(f.asset);
      assert.equal(
        run(f.dir, "write", { METADATA_CUT: phase }).signal,
        "SIGKILL",
      );
      const after = ok(f.dir, "load-private");
      assert.equal(after.protectedVersion, before.protectedVersion + 1);
      assert.equal(after.revision, before.revision);
      assert.deepEqual(readFileSync(f.asset), asset);
    }
  },
);
native(
  "outer-first native recovery refuses foreign inner before asset publication and missing referenced asset after completion",
  () => {
    const f = fixture();
    assert.equal(
      run(f.dir, "migrate", { PERSISTENCE_CUT: "outer-prepared" }).signal,
      "SIGKILL",
    );
    ok(f.dir, "foreign-inner");
    blocked(f.dir, "load-private");
    assert.equal(existsSync(f.asset), false);
    const stable = fixture();
    ok(stable.dir, "migrate");
    rmSync(stable.asset);
    blocked(stable.dir, "load-private");
  },
);
native(
  "full provider migrates 12000 old hashes plus maximally escaped credentials without changing exact tokens or public state",
  () => {
    const f = fixture("seed-max");
    const view = ok(f.dir, "migrate");
    assert.equal(view.version, 3);
    assert.equal(view.networkCount, 12000);
    assert.equal(view.credentialsPreserved, true);
    assert.equal(view.publicPreserved, true);
    assert.equal(view.receiptsPreserved, true);
  },
);
native(
  "exact mapped old escrow survives migration; metadata and malformed targets cannot delete or retarget it",
  () => {
    const f = fixture("seed-escrow");
    blocked(f.dir, "bad-target-escrow");
    const view = ok(f.dir, "migrate");
    assert.equal(view.legacyCount, 2);
    assert.equal(view.escrowPreserved, true);
    for (const action of ["write-bad-escrow-delete", "write-bad-escrow-change"])
      blocked(f.dir, action);
    assert.equal(ok(f.dir, "write").escrowPreserved, true);
  },
);
native(
  "trusted legacy source without protected commit floor is supported without broadening key-only recovery",
  () => {
    const f = fixture();
    ok(f.dir, "legacy-no-protected");
    const view = ok(f.dir, "migrate");
    assert.equal(view.version, 3);
    assert.equal(view.protectedVersion, 1);
    assert.equal(view.publicPreserved, true);
    const missing = fixture();
    rmSync(path.join(missing.root, "installation.secret"));
    blocked(missing.dir, "load-private");
  },
);
