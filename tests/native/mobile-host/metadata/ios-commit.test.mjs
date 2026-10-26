import test, { after } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
  mkdtempSync,
  mkdirSync,
  writeFileSync,
  readFileSync,
  rmSync,
  existsSync,
  readdirSync,
  realpathSync,
  lstatSync,
  symlinkSync,
  renameSync,
} from "node:fs";
import { spawnSync, spawn } from "../../../../packages/foundation-native-session/tests/native-port-process.mjs";
import path from "node:path";
import { tmpdir } from "node:os";
const ROOT = process.cwd(),
  NATIVE = path.join(ROOT, "packages/foundation-native-session/ios");
const enabled =
  process.platform === "darwin" &&
  process.env.FOUNDATION_IOS_METADATA_TESTS === "1";
const native = (name, fn) => test(name, { skip: !enabled }, fn);
let work,
  binary,
  serial = 0;
function command(program, args, options = {}) {
  const r = spawnSync(program, args, {
    cwd: ROOT,
    encoding: "utf8",
    ...options,
  });
  assert.equal(r.status, 0, r.stderr || r.stdout);
  return r.stdout.trim();
}
function prepare() {
  if (work) return;
  work = realpathSync(mkdtempSync(path.join(tmpdir(), "b15-ios-metadata-")));
  const app = path.join(work, "Metadata.app/Contents");
  mkdirSync(path.join(app, "MacOS"), { recursive: true });
  writeFileSync(
    path.join(app, "Info.plist"),
    '<?xml version="1.0"?><!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd"><plist version="1.0"><dict><key>CFBundleIdentifier</key><string>org.foundation.MetadataCommitTest</string><key>CFBundleExecutable</key><string>metadata</string><key>CFBundlePackageType</key><string>APPL</string></dict></plist>',
  );
  binary = path.join(app, "MacOS/metadata");
  const library = path.join(work, "libMetadataCrypto.dylib");
  command("xcrun", [
    "swiftc",
    "-emit-library",
    path.join(process.cwd(), "packages/foundation-native-storage/ios/FoundationSessionCrypto.swift"),
    "-o",
    library,
  ]);
  const session = readFileSync(
      path.join(ROOT, 'packages/foundation-native-session/ios/FoundationSession.mm'),
      "utf8",
    ),
    image = readFileSync(path.join(process.cwd(), "packages/foundation-native-image/ios/FoundationImage.mm"), "utf8");
  const s = session.slice(
    session.indexOf("static const NSUInteger FSLimit"),
    session.indexOf("static void FSBump("),
  );
  const i = image.slice(
    image.indexOf("static const NSUInteger FIEncoded"),
    image.indexOf("@interface FIEntry"),
  );
  const source =
    String.raw`
#import <Foundation/Foundation.h>
#import <Security/Security.h>
#import <CommonCrypto/CommonHMAC.h>
#include <sys/file.h>
#include <signal.h>
static void TestCut(NSString *phase){const char *cut=getenv("METADATA_CUT");if(cut&&[phase isEqual:@(cut)]){kill(getpid(),SIGKILL);_exit(99);}}
#define FOUNDATION_METADATA_COMMIT_TEST_CUT(phase) TestCut(phase)
#import "FoundationRecoverableMetadataCommit.h"
@interface FSSessionCrypto:NSObject
+(NSData*)seal:(NSData*)plain key:(NSData*)key aad:(NSData*)aad error:(NSError**)error;
+(NSData*)open:(NSData*)cipher key:(NSData*)key aad:(NSData*)aad error:(NSError**)error;
@end
#define FSSessionCrypto ((Class)NSClassFromString(@"FSSessionCrypto"))
static NSString *TestBase(){return @(getenv("METADATA_ROOT"));}
static NSArray *TestSearch(NSSearchPathDirectory directory,NSSearchPathDomainMask domain,BOOL expand){const char *base=getenv("METADATA_OS_BASE");return @[base?@(base):[TestBase()stringByAppendingPathComponent:@"support"]];}
#define NSSearchPathForDirectoriesInDomains TestSearch
// Test native installation producer for the actual extracted Image metadata functions.
// No Session/native-device proof is claimed by this filesystem harness.
NSData *FoundationImageReadExistingInstallationSecret(void){NSString *root=[FMCCanonicalContainerBase(TestSearch(NSApplicationSupportDirectory,NSUserDomainMask,YES).firstObject)stringByAppendingPathComponent:@"foundation-session-v2"];@try{FMCCheckDirectory(root,NO);NSData *secret=FMCRead([root stringByAppendingPathComponent:@"installation.secret"],32);return secret.length==32?secret:nil;}@catch(NSException *exception){return nil;}}
static NSString *TestSecure(NSDictionary *q){NSString *service=q[(__bridge id)kSecAttrService],*account=q[(__bridge id)kSecAttrAccount];NSString *domain=[service hasPrefix:@"foundation.session"]?@"session":@"image";return [[TestBase()stringByAppendingPathComponent:@"keychain"]stringByAppendingPathComponent:[NSString stringWithFormat:@"%@-%@",domain,account]];}
static OSStatus TestCopy(CFDictionaryRef query,CFTypeRef *out){NSDictionary *q=(__bridge NSDictionary*)query;NSData *data=FMCRead(TestSecure(q),FMCJournalLimit);if(!data)return errSecItemNotFound;if(out)*out=CFBridgingRetain(data);return errSecSuccess;}
static OSStatus TestAdd(CFDictionaryRef query,CFTypeRef *out){NSDictionary *q=(__bridge NSDictionary*)query;NSString *file=TestSecure(q);if(FMCRead(file,FMCJournalLimit))return errSecDuplicateItem;FMCAtomic(file,q[(__bridge id)kSecValueData],FMCJournalLimit,nil);return errSecSuccess;}
static OSStatus TestUpdate(CFDictionaryRef query,CFDictionaryRef attributes){NSDictionary *q=(__bridge NSDictionary*)query,*a=(__bridge NSDictionary*)attributes;NSString *file=TestSecure(q);if(!FMCRead(file,FMCJournalLimit))return errSecItemNotFound;FMCAtomic(file,a[(__bridge id)kSecValueData],FMCJournalLimit,nil);return errSecSuccess;}
#define SecItemCopyMatching TestCopy
#define SecItemAdd TestAdd
#define SecItemUpdate TestUpdate
#import "FoundationDebugIdentityRegistry.h"
` +
    s +
    i +
    String.raw`
static id TestSession(NSString *action){return FSLocked(^id(NSString *root){NSData *key=nil;NSMutableDictionary *state=FSLoad(root,&key);if(!state){FMCRequire([@[@"init",@"init-legacy"]containsObject:action]);FSWrite([root stringByAppendingPathComponent:@"bootstrap.marker"],[@"foundation-session-v2" dataUsingEncoding:NSUTF8StringEncoding]);key=FSRandom(32);FSWrite([root stringByAppendingPathComponent:@"installation.secret"],key);if(getenv("METADATA_BOOTSTRAP_CUT"))kill(getpid(),SIGKILL);state=[@{@"formatVersion":@2,@"fence":[@{@"installation":FSHash(key),@"bootId":@"boot",@"realmId":@"realm",@"environment":@"development",@"generation":@1,@"revision":@1}mutableCopy],@"phase":@"authenticated",@"accountId":@"A",@"expiresAt":@9000000000000000ULL,@"credentials":@{@"accessToken":@"B15_PRIVATE_CREDENTIAL_MARKER",@"expiresAt":@9000000000000000ULL},@"pending":NSNull.null,@"refresh":NSNull.null,@"receipts":[NSMutableDictionary new],@"order":[NSMutableArray new],@"networkRetirements":[NSMutableArray new],@"debugRegistry":NSNull.null}mutableCopy];if([action isEqual:@"init-legacy"]){NSError *e=nil;NSData *cipher=[FSSessionCrypto seal:FSJSON(state)key:key aad:FSAAD(FSHash(key))error:&e];FSWrite([root stringByAppendingPathComponent:@"anchor.json"],FSJSON(FSAnchor(key,FSHash(key),@1,FSHash(cipher),@"pending")));FSKeychainWrite(FSHash(key),cipher,NO);FSWrite([root stringByAppendingPathComponent:@"anchor.json"],FSJSON(FSAnchor(key,FSHash(key),@1,FSHash(cipher),@"committed")));}else FSSave(root,key,state,NO);}
 if([action isEqual:@"write"]||[action isEqual:@"hold-write"]){if([action isEqual:@"hold-write"]){puts("locked");fflush(stdout);usleep(700000);}NSMutableArray *rows=state[@"networkRetirements"];[rows addObject:FSHash([NSUUID.UUID.UUIDString dataUsingEncoding:NSUTF8StringEncoding])];state[@"debugRegistry"]=[@{@"schemaVersion":@2,@"records":[NSMutableArray new],@"handoffEscrow":NSNull.null}mutableCopy];FSSave(root,key,state,YES);}
 if([action isEqual:@"public-write"]){state[@"fence"][@"revision"]=@([state[@"fence"][@"revision"]unsignedLongLongValue]+1);FSSave(root,key,state,YES);}
 if([action isEqual:@"bad-floor"]){FMCConfig c=FSCommitConfig(root,key,FSHash(key),NO);NSDictionary *j=FMCDecode(c,FMCRead(FMCJournalPath(c),FMCJournalLimit));NSDictionary *r=j[@"floors"][1];c.writeFloor(r[@"name"],r[@"after"],j[@"transactionId"],[[NSData alloc]initWithBase64EncodedString:j[@"candidateCipher"]options:0]);}
 return @{@"retiredCount":@([state[@"networkRetirements"]count]),@"revision":state[@"fence"][@"revision"],@"cipherHash":FSHash(FSKeychainRead(FSHash(key)))};});}
static id TestLegacyImage(){FIIdentityGuard guard;FMCRequire(guard.valid&&!FIOriginalFloor()&&!FIReadCommitFloor());NSDictionary *floor=@{@"version":@1,@"key":[FSRandom(32)base64EncodedStringWithOptions:0]};FIStoreSecure(FISecureQuery(),floor,NO);NSData *body=FMCJSON(@{@"formatVersion":@2,@"revision":@1,@"selection":NSNull.null,@"records":@[]},250000);NSString *text=[[NSString alloc]initWithData:body encoding:NSUTF8StringEncoding];FMCAtomic([FIRoot()stringByAppendingPathComponent:@"index.json"],FMCJSON(@{@"body":text,@"mac":FIMAC(text,floor)},262144),262144,nil);FMCAtomic([FIRoot().stringByDeletingLastPathComponent stringByAppendingPathComponent:@"foundation-image-identities-v2.anchor"],[@"1" dataUsingEncoding:NSUTF8StringEncoding],8,nil);FMCRequire(FIReadIndex()!=nil);return @{@"records":@0};}
static id TestPlan(NSString *fault){return FSLocked(^id(NSString *root){NSData *key=FSRead([root stringByAppendingPathComponent:@"installation.secret"]);FMCConfig c=FSCommitConfig(root,key,FSHash(key),NO);NSDictionary *outer=FMCParse(FMCRead(FMCJournalPath(c),FMCJournalLimit),FMCJournalLimit);NSMutableDictionary *j=FMCParse(c.open([[NSData alloc]initWithBase64EncodedString:outer[@"cipher"]options:0],FMCAAD(c,outer[@"transactionId"])),FMCJournalLimit);if([fault isEqual:@"inspect"])return @{@"candidateHash":FMCDecode(c,FMCRead(FMCJournalPath(c),FMCJournalLimit))[@"candidateHash"]};NSMutableArray *rows=j[@"floors"];NSData *candidate=[[NSData alloc]initWithBase64EncodedString:j[@"candidateCipher"]options:0];if([fault isEqual:@"nonprefix"]){id row=rows[1];c.writeFloor(row[@"name"],row[@"after"],j[@"transactionId"],candidate);return @{};}if([fault isEqual:@"early-publish"]){c.publish(candidate);return @{};}if([fault isEqual:@"missing-candidate"])j[@"candidateCipher"]=@"";if([fault isEqual:@"same-version"])rows[0][@"after"][@"version"]=rows[0][@"before"][@"version"];if([fault isEqual:@"jump-version"])rows[1][@"after"][@"version"]=@([rows[1][@"before"][@"version"]unsignedLongLongValue]+4);if([fault isEqual:@"wrong-installation"])j[@"installation"]=@"other-installation";NSData *sealed=c.seal(FMCJSON(j,FMCJournalLimit),FMCAAD(c,j[@"transactionId"]));FMCAtomic(FMCJournalPath(c),FMCJSON(@{@"formatVersion":@1,@"transactionId":j[@"transactionId"],@"cipher":[sealed base64EncodedStringWithOptions:0]},FMCJournalLimit),FMCJournalLimit,nil);return @{};});}
static id TestMaximum(BOOL recover,BOOL oversized){NSString *root=[TestBase()stringByAppendingPathComponent:@"maximum"];FMCCheckDirectory(root,YES);FMCRequire([NSFileManager.defaultManager createDirectoryAtPath:root withIntermediateDirectories:YES attributes:@{NSFilePosixPermissions:@0700}error:nil]);FMCConfig c{};c.root=root;c.domain=@"session";c.appId=@"org.foundation.MetadataCommitTest";c.installation=@"maximum-install";c.floorNames=@[@"session-protected",@"session-file-anchor"];c.cipherLimit=FMCCipherLimit;NSData *key=[NSMutableData dataWithLength:32],*aad=[@"maximum-candidate" dataUsingEncoding:NSUTF8StringEncoding];NSString *active=[root stringByAppendingPathComponent:@"active.enc"];c.readActive=^NSData *{return FMCRead(active,FMCCipherLimit);};c.readFloor=^NSDictionary *(NSString *name){NSData *raw=FMCRead([root stringByAppendingPathComponent:name],1024);return raw?FMCParse(raw,1024):nil;};c.writeFloor=^(NSString *name,NSDictionary *binding,NSString *tx,NSData *candidate){NSMutableDictionary *value=[binding mutableCopy];if([name isEqual:@"session-protected"])value[@"transactionId"]=tx;FMCAtomic([root stringByAppendingPathComponent:name],FMCJSON(value,1024),1024,nil);};c.publish=^(NSData *v){FMCAtomic(active,v,FMCCipherLimit,nil);};c.validateStable=^(NSData *v){if(v)for(NSString *name in @[@"session-protected",@"session-file-anchor"]){NSData *raw=FMCRead([root stringByAppendingPathComponent:name],1024);FMCRequire(raw&&[FMCParse(raw,1024)[@"digest"]isEqual:FMCHash(v)]);}};c.validateCandidate=^(NSData *v,NSArray *rows){NSError *e=nil;FMCRequire([FSSessionCrypto open:v key:key aad:aad error:&e]!=nil);};c.seal=^NSData *(NSData *v,NSData *a){NSError *e=nil;return [FSSessionCrypto seal:v key:key aad:a error:&e];};c.open=^NSData *(NSData *v,NSData *a){NSError *e=nil;return [FSSessionCrypto open:v key:key aad:a error:&e];};if(recover)FMCRecover(c);else{NSError *e=nil;NSData *candidate=[FSSessionCrypto seal:[NSMutableData dataWithLength:FMCCipherLimit-28+(oversized?1:0)]key:key aad:aad error:&e];FMCCommit(c,candidate,@[@{@"version":@1,@"digest":FMCHash(candidate)},@{@"version":@1,@"digest":FMCHash(candidate)}]);}return @{@"candidateBytes":@(c.readActive().length)};}
int main(int argc,char **argv){@autoreleasepool{@try{NSString *action=@(argv[1]);NSDictionary *result;if([action isEqual:@"legacy-image-init"])result=TestLegacyImage();else if([action hasPrefix:@"plan-"])result=TestPlan([action substringFromIndex:5]);else if([action hasPrefix:@"maximum"])result=TestMaximum([action isEqual:@"maximum-recover"],[action isEqual:@"maximum-oversized"]);else if([action hasPrefix:@"image-"]){FIIdentityGuard guard;FMCRequire(guard.valid);NSMutableArray *rows=FIReadIndex();FMCRequire(rows);if([action isEqual:@"image-write"]){NSDictionary *identity=@{@"installation":FIHostInstallation(),@"appId":NSBundle.mainBundle.bundleIdentifier,@"environment":@"development",@"accountId":@"A",@"generation":@(rows.count+1)};[rows addObject:[@{@"identity":identity,@"status":@"prepared"}mutableCopy]];FMCRequire(FIWriteIndex(rows));}result=@{@"records":@([FIReadIndex()count])};}else result=TestSession(action);NSData *out=FMCJSON(result,1024);fwrite(out.bytes,1,out.length,stdout);return 0;}@catch(NSException *e){fputs("metadata-blocked",stderr);return 2;}}}
`;
  const file = path.join(work, "metadata.mm");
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
    library,
    "-o",
    binary,
  ]);
}
function fixture(initial = "init") {
  prepare();
  const root = path.join(work, `case-${++serial}`);
  mkdirSync(path.join(root, "support"), { recursive: true, mode: 0o700 });
  mkdirSync(path.join(root, "keychain"), { mode: 0o700 });
  const r = run(root, initial);
  assert.equal(r.status, 0, r.stderr || r.stdout);
  return root;
}
function run(root, action, extras = {}) {
  prepare();
  return spawnSync(binary, [action], {
    encoding: "utf8",
    env: { ...process.env, METADATA_ROOT: root, ...extras },
  });
}
function success(root, action, extras = {}) {
  const r = run(root, action, extras);
  assert.equal(r.status, 0, r.stderr || r.stdout);
  return JSON.parse(r.stdout.trim().split("\n").at(-1));
}
const sessionDir = (root) => path.join(root, "support/foundation-session-v2");
const imageDir = (root) =>
  path.join(root, "support/foundation-image-identities-v2");
after(() => {
  if (work) rmSync(work, { recursive: true, force: true });
});
native(
  "production Session FSLoad/FSSave and Image FIReadIndex/FIWriteIndex persist encrypted candidates with unchanged public revision",
  () => {
    const root = fixture();
    const before = success(root, "load");
    const after = success(root, "write");
    assert.equal(after.revision, before.revision);
    assert.equal(after.retiredCount, 1);
    assert.notEqual(after.cipherHash, before.cipherHash);
    assert.equal(success(root, "load").retiredCount, 1);
    assert.equal(success(root, "image-init").records, 0);
    assert.equal(success(root, "image-write").records, 1);
    assert.equal(success(root, "image-init").records, 1);
    for (const dir of [sessionDir(root), imageDir(root)])
      assert.equal(existsSync(path.join(dir, "metadata-prepare.enc")), false);
  },
);
native(
  "Session SIGKILL at durable prepare, each actual floor, publication and finalization recovers exact production candidate",
  () => {
    for (const cut of [
      "prepared",
      "floor:session-protected",
      "floor:session-file-anchor",
      "published",
      "finalized",
      "verified",
    ]) {
      const root = fixture();
      const r = run(root, "write", { METADATA_CUT: cut });
      assert.equal(r.signal, "SIGKILL", cut);
      const journal = path.join(sessionDir(root), "metadata-prepare.enc");
      assert.ok(existsSync(journal), cut);
      assert.equal(
        readFileSync(journal).includes(
          Buffer.from("B15_PRIVATE_CREDENTIAL_MARKER"),
        ),
        false,
      );
      const expected = success(root, "plan-inspect").candidateHash;
      const recovered = success(root, "load");
      assert.equal(recovered.cipherHash, expected, cut);
      assert.equal(recovered.retiredCount, 1, cut);
      assert.equal(recovered.revision, 1, cut);
      assert.equal(existsSync(journal), false);
      assert.deepEqual(success(root, "load"), recovered);
    }
  },
);
native(
  "Image SIGKILL at prepare, protected floor, original legacy floor and publish resumes actual FIReadIndex",
  () => {
    for (const cut of [
      "prepared",
      "floor:image-protected",
      "floor:image-legacy-floor",
      "published",
      "finalized",
      "verified",
    ]) {
      const root = fixture();
      success(root, "image-init");
      const r = run(root, "image-write", { METADATA_CUT: cut });
      assert.equal(r.signal, "SIGKILL", cut);
      assert.equal(success(root, "image-init").records, 1, cut);
      assert.equal(
        existsSync(path.join(imageDir(root), "metadata-prepare.enc")),
        false,
      );
    }
  },
);
native(
  "real kill before journal rename leaves a controlled tempfile and no advanced floor; stable load removes only that tempfile",
  () => {
    const root = fixture(),
      before = success(root, "load");
    const r = run(root, "write", { METADATA_CUT: "journal:temp-fsync" });
    assert.equal(r.signal, "SIGKILL");
    assert.ok(
      readdirSync(sessionDir(root)).some((x) => x.startsWith("metadata-tmp-")),
    );
    assert.equal(
      existsSync(path.join(sessionDir(root), "metadata-prepare.enc")),
      false,
    );
    assert.deepEqual(success(root, "load"), before);
    assert.equal(
      readdirSync(sessionDir(root)).some((x) => x.startsWith("metadata-tmp-")),
      false,
    );
  },
);
native(
  "first bootstrap key/marker without durable WAL remains blocked and is not reconstructed",
  () => {
    prepare();
    const root = path.join(work, `case-${++serial}`);
    mkdirSync(path.join(root, "support"), { recursive: true });
    mkdirSync(path.join(root, "keychain"));
    const r = run(root, "init", { METADATA_BOOTSTRAP_CUT: "1" });
    assert.equal(r.signal, "SIGKILL");
    assert.equal(run(root, "load").status, 2);
    assert.ok(existsSync(path.join(sessionDir(root), "installation.secret")));
    assert.equal(
      existsSync(path.join(sessionDir(root), "metadata-prepare.enc")),
      false,
    );
  },
);
native(
  "old authenticated WAL/cipher replay, missing candidate and same-version wrong digest remain blocked",
  () => {
    for (const fault of [
      "old-wal",
      "missing-wal",
      "bad-digest",
      "third-cipher",
    ]) {
      const root = fixture();
      const r = run(root, "write", { METADATA_CUT: "floor:session-protected" });
      assert.equal(r.signal, "SIGKILL");
      const journal = path.join(sessionDir(root), "metadata-prepare.enc"),
        old = readFileSync(journal);
      if (fault === "old-wal") {
        success(root, "load");
        success(root, "public-write");
        writeFileSync(journal, old);
      } else if (fault === "missing-wal") rmSync(journal);
      else if (fault === "bad-digest") {
        const file = path.join(root, "keychain/session-commit-v3"),
          value = JSON.parse(readFileSync(file));
        value.digest = "0".repeat(64);
        writeFileSync(file, JSON.stringify(value));
      } else
        writeFileSync(
          path.join(root, "keychain/session-ledger"),
          Buffer.from("third-cipher"),
        );
      assert.equal(run(root, "load").status, 2, fault);
    }
  },
);
native(
  "two real processes serialize production Session OS lock and preserve both metadata writes",
  async () => {
    const root = fixture();
    const p = spawn(binary, ["hold-write"], {
      env: { ...process.env, METADATA_ROOT: root },
      stdio: ["ignore", "pipe", "pipe"],
    });
    await new Promise((resolve, reject) => {
      p.stdout.once("data", resolve);
      p.once("error", reject);
    });
    const other = run(root, "write");
    assert.equal(other.status, 0, other.stderr);
    if (p.exitCode === null)
      await new Promise((resolve) => p.once("close", resolve));
    assert.equal(success(root, "load").retiredCount, 2);
  },
);
native(
  "actual production Session/Image compile against iOS SDK and React public headers",
  () => {
    prepare();
    const sdk = command("xcrun", [
      "--sdk",
      "iphonesimulator",
      "--show-sdk-path",
    ]);
    for (const name of ["FoundationSession", "FoundationImage"])
      command("xcrun", [
        "--sdk",
        "iphonesimulator",
        "clang++",
        "-std=c++20",
        "-fobjc-arc",
        "-fmodules",
        "-Wno-nullability-completeness",
        "-target",
        "arm64-apple-ios15.1-simulator",
        "-isysroot",
        sdk,
        "-I",
        "apps/mobile/ios/Pods/Headers/Public",
        "-I",
        "apps/mobile/ios/Pods/Headers/Public/React-Core",
        "-I",
        "apps/mobile/ios/Pods/Headers/Public/Yoga",
        "-F",
        "apps/mobile/ios/Pods/React-Core-prebuilt/React.xcframework/ios-arm64_x86_64-simulator",
        "-c",
        name === "FoundationImage" ? path.join(ROOT,"packages/foundation-native-image/ios/FoundationImage.mm") : path.join(NATIVE, name + ".mm"),
        "-o",
        path.join(work, name + ".o"),
      ]);
  },
);
native(
  "authenticated candidate/schema mutations, non-prefix floors and early publication are rejected without resetting state",
  () => {
    for (const fault of [
      "missing-candidate",
      "same-version",
      "jump-version",
      "wrong-installation",
      "nonprefix",
      "early-publish",
    ]) {
      const root = fixture();
      assert.equal(
        run(root, "write", { METADATA_CUT: "prepared" }).signal,
        "SIGKILL",
      );
      assert.equal(run(root, "plan-" + fault).status, 0, fault);
      assert.equal(run(root, "load").status, 2, fault);
      assert.ok(
        existsSync(path.join(sessionDir(root), "metadata-prepare.enc")),
      );
    }
  },
);
native(
  "actual maximum 1MiB candidate fits encrypted double-base64 WAL under 2MiB before any floor; oversized candidate advances nothing",
  () => {
    for (const oversized of [false, true]) {
      const root = fixture();
      const r = run(root, oversized ? "maximum-oversized" : "maximum", {
        METADATA_CUT: "prepared",
      });
      const dir = path.join(root, "maximum");
      if (oversized) {
        assert.equal(r.status, 2);
        assert.equal(existsSync(path.join(dir, "metadata-prepare.enc")), false);
      } else {
        assert.equal(r.signal, "SIGKILL");
        const bytes = readFileSync(path.join(dir, "metadata-prepare.enc"));
        assert.ok(bytes.length > 1800000 && bytes.length <= 2097152);
        assert.equal(existsSync(path.join(dir, "session-protected")), false);
        assert.equal(success(root, "maximum-recover").candidateBytes, 1048576);
      }
      assert.equal(existsSync(path.join(dir, "metadata-prepare.enc")), false);
    }
  },
);
native(
  "symlink root or controlled temp and competing prepare are rejected while outside bytes remain untouched",
  () => {
    for (const fault of ["root", "temp", "journal"]) {
      const root = fixture(),
        dir = sessionDir(root),
        outside = path.join(root, "outside");
      mkdirSync(outside, { mode: 0o700 });
      const marker = path.join(outside, "marker");
      writeFileSync(marker, "preserve", { mode: 0o600 });
      if (fault === "root") {
        renameSync(dir, dir + "-saved");
        symlinkSync(outside, dir);
      } else if (fault === "temp")
        symlinkSync(
          marker,
          path.join(dir, "metadata-tmp-36280E79-94CA-4E93-8453-6D7618ECDCA8"),
        );
      else
        writeFileSync(
          path.join(dir, "metadata-prepare-competing.enc"),
          "unknown",
          { mode: 0o600 },
        );
      assert.equal(run(root, "load").status, 2, fault);
      assert.equal(readFileSync(marker, "utf8"), "preserve");
    }
  },
);
native(
  "valid old cipher without a journal and Image protected-floor ahead without candidate remain blocked",
  () => {
    const root = fixture(),
      cipher = path.join(root, "keychain/session-ledger"),
      old = readFileSync(cipher);
    success(root, "write");
    const protectedFile = path.join(root, "keychain/session-commit-v3"),
      floor = readFileSync(protectedFile);
    writeFileSync(cipher, old);
    assert.equal(run(root, "load").status, 2);
    assert.deepEqual(readFileSync(protectedFile), floor);
    const imageRoot = fixture();
    success(imageRoot, "image-init");
    assert.equal(
      run(imageRoot, "image-write", { METADATA_CUT: "floor:image-protected" })
        .signal,
      "SIGKILL",
    );
    const imageFloor = path.join(imageRoot, "keychain/image-commit-v3"),
      imageBefore = readFileSync(imageFloor);
    rmSync(path.join(imageDir(imageRoot), "metadata-prepare.enc"));
    assert.equal(run(imageRoot, "image-init").status, 2);
    assert.deepEqual(readFileSync(imageFloor), imageBefore);
  },
);
native(
  "verified legacy Session anchor/cipher and Image HMAC index migrate on actual ordinary/metadata writes",
  () => {
    const root = fixture("init-legacy");
    assert.equal(
      existsSync(path.join(root, "keychain/session-commit-v3")),
      false,
    );
    assert.equal(success(root, "load").revision, 1);
    assert.equal(success(root, "public-write").revision, 2);
    assert.ok(existsSync(path.join(root, "keychain/session-commit-v3")));
    assert.equal(success(root, "write").retiredCount, 1);
    assert.equal(success(root, "legacy-image-init").records, 0);
    const index = path.join(imageDir(root), "index.json");
    assert.equal(typeof JSON.parse(readFileSync(index)).body, "string");
    assert.equal(success(root, "image-write").records, 1);
    assert.equal(JSON.parse(readFileSync(index)).formatVersion, 3);
    assert.ok(existsSync(path.join(root, "keychain/image-commit-v3")));
  },
);
native(
  "production OS App Support base or ancestor symlink aliases support fresh Session/Image initialization and metadata writes",
  () => {
    prepare();
    for (const kind of ["base", "ancestor"]) {
      const root = path.join(work, `case-${++serial}`);
      mkdirSync(path.join(root, "support"), { recursive: true, mode: 0o700 });
      mkdirSync(path.join(root, "keychain"), { mode: 0o700 });
      const alias = path.join(root, "os-alias");
      symlinkSync(kind === "base" ? path.join(root, "support") : root, alias);
      const env = {
        METADATA_OS_BASE: kind === "base" ? alias : path.join(alias, "support"),
      };
      assert.equal(success(root, "init", env).revision, 1);
      assert.equal(success(root, "write", env).retiredCount, 1);
      assert.equal(success(root, "load", env).retiredCount, 1);
      assert.equal(success(root, "image-init", env).records, 0);
      assert.equal(success(root, "image-write", env).records, 1);
      assert.ok(existsSync(path.join(sessionDir(root), "anchor.json")));
      assert.ok(existsSync(path.join(imageDir(root), "index.json")));
    }
  },
);
native(
  "OS base alias normalization never resolves an appended Session/Image root or managed secret parent symlink",
  () => {
    for (const kind of ["session-root", "image-root", "image-secret-parent"]) {
      const root = fixture();
      success(root, "image-init");
      const alias = path.join(root, "os-alias");
      symlinkSync(path.join(root, "support"), alias);
      const env = { METADATA_OS_BASE: alias };
      const target = kind === "image-root" ? imageDir(root) : sessionDir(root);
      const displaced = target + "-original";
      renameSync(target, displaced);
      symlinkSync(displaced, target);
      const original = readFileSync(
        path.join(
          displaced,
          kind === "image-root" ? "index.json" : "installation.secret",
        ),
      );
      assert.equal(
        run(root, kind === "session-root" ? "load" : "image-init", env).status,
        2,
        kind,
      );
      assert.deepEqual(
        readFileSync(
          path.join(
            displaced,
            kind === "image-root" ? "index.json" : "installation.secret",
          ),
        ),
        original,
      );
      assert.ok(existsSync(target));
    }
  },
);
function fileHashes(root) {
  const result = {};
  const walk = (directory) => {
    for (const name of readdirSync(directory)) {
      const file = path.join(directory, name),
        info = lstatSync(file);
      if (info.isDirectory()) walk(file);
      else if (info.isFile())
        result[path.relative(root, file)] = createHash("sha256")
          .update(readFileSync(file))
          .digest("hex");
    }
  };
  walk(root);
  return result;
}
native(
  "FIFO WAL, anchor, secret, active index and lock inputs fail promptly without hanging the production persistence gate",
  () => {
    for (const kind of [
      "session-wal",
      "session-anchor",
      "session-secret",
      "session-active",
      "session-lock",
      "image-wal",
      "image-anchor",
      "image-index",
      "image-lock",
    ]) {
      const root = fixture();
      if (kind.startsWith("image-")) success(root, "image-init");
      const paths = {
        "session-wal": path.join(sessionDir(root), "metadata-prepare.enc"),
        "session-anchor": path.join(sessionDir(root), "anchor.json"),
        "session-secret": path.join(sessionDir(root), "installation.secret"),
        "session-active": path.join(root, "keychain/session-ledger"),
        "session-lock": path.join(sessionDir(root), "session.lock"),
        "image-wal": path.join(imageDir(root), "metadata-prepare.enc"),
        "image-anchor": path.join(
          root,
          "support/foundation-image-identities-v2.anchor",
        ),
        "image-index": path.join(imageDir(root), "index.json"),
        "image-lock": path.join(imageDir(root), "index.lock"),
      };
      const file = paths[kind];
      rmSync(file, { force: true });
      command("/usr/bin/mkfifo", ["-m", "600", file]);
      const before = lstatSync(file);
      const beforeHashes = fileHashes(root);
      const action = kind.startsWith("image-") ? "image-init" : "load";
      const started = performance.now();
      const r = spawnSync(binary, [action], {
        encoding: "utf8",
        timeout: 1500,
        env: { ...process.env, METADATA_ROOT: root },
      });
      assert.equal(r.error, undefined, kind + " blocked too late");
      assert.equal(r.status, 2, kind + ": " + r.stderr);
      assert.ok(performance.now() - started < 1500, kind);
      const after = lstatSync(file);
      assert.ok(after.isFIFO(), kind);
      assert.equal(after.ino, before.ino, kind);
      assert.equal(after.mode, before.mode, kind);
      assert.deepEqual(
        fileHashes(root),
        beforeHashes,
        kind + " changed external bytes",
      );
    }
  },
);
