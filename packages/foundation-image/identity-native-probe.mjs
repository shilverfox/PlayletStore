/** Runs the actual iOS ledger helper against a temporary macOS Keychain and disk.
 * This is not iOS device/UI evidence. No login-keychain writes or mobile launches. */
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
const root = await fs.mkdtemp(path.join(os.tmpdir(), "image-native-ledger-"));
try {
  const source = await fs.readFile(
    new URL(
      "../../apps/mobile/ios/Boilerplate/FoundationImage.mm",
      import.meta.url,
    ),
    "utf8",
  );
  let helpers = source.slice(
    source.indexOf("static NSString *FIHash"),
    source.indexOf("@interface FIEntry"),
  );
  const from = helpers.indexOf("static NSString *FIRoot()"),
    to = helpers.indexOf("static BOOL FINoLink", from);
  helpers =
    helpers.slice(0, from) +
    'static NSString *FIRoot(){return NSProcessInfo.processInfo.environment[@"PROBE_ROOT"];}\n' +
    helpers.slice(to);
  helpers = helpers.replace(
    "return @{(__bridge id)kSecClass:",
    "return @{(__bridge id)kSecUseKeychain:(__bridge id)probeKeychain,(__bridge id)kSecClass:",
  );
  helpers = helpers.replace(
    "NSMutableDictionary *query=[base mutableCopy];",
    "NSMutableDictionary *query=[base mutableCopy];[query removeObjectForKey:(__bridge id)kSecUseKeychain];query[(__bridge id)kSecMatchSearchList]=@[(__bridge id)probeKeychain];",
  );
  helpers = helpers.replace(
    "if(old)status=SecItemUpdate((__bridge CFDictionaryRef)q,(__bridge CFDictionaryRef)attrs);",
    "if(old){[q removeObjectForKey:(__bridge id)kSecUseKeychain];q[(__bridge id)kSecMatchSearchList]=@[(__bridge id)probeKeychain];status=SecItemUpdate((__bridge CFDictionaryRef)q,(__bridge CFDictionaryRef)attrs);}",
  );
  const app = path.join(root, "ImageProbe.app", "Contents");
  await fs.mkdir(path.join(app, "MacOS"), { recursive: true });
  await fs.writeFile(
    path.join(app, "Info.plist"),
    `<?xml version="1.0"?><plist version="1.0"><dict><key>CFBundleIdentifier</key><string>com.example.foundationimageprobe</string><key>CFBundleExecutable</key><string>probe</string></dict></plist>`,
  );
  const code = `#import <Foundation/Foundation.h>\n#import <CommonCrypto/CommonDigest.h>\n#import <CommonCrypto/CommonHMAC.h>\n#import <Security/Security.h>\n#import <sys/file.h>\n#import <unistd.h>\n#import <fcntl.h>\n#import <math.h>\nstatic SecKeychainRef probeKeychain=NULL;\n${helpers}\n
static void Check(BOOL condition,NSString *stage){if(!condition)@throw [NSException exceptionWithName:@"ProbeFailure" reason:stage userInfo:nil];}
int main(){@autoreleasepool {SecKeychainSetUserInteractionAllowed(false);NSString *base=FIRoot().stringByDeletingLastPathComponent,*keychainPath=[base stringByAppendingPathComponent:@"probe.keychain"];OSStatus status=SecKeychainCreate(keychainPath.UTF8String,12,"fixture-only",false,NULL,&probeKeychain);if(status!=errSecSuccess){printf("keychain-unavailable:%d\\n",(int)status);return 2;}int result=0;@try {
NSString *session=[base stringByAppendingPathComponent:@"foundation-session-v2"];Check([NSFileManager.defaultManager createDirectoryAtPath:session withIntermediateDirectories:YES attributes:nil error:nil],@"session-dir");NSMutableData *material=[NSMutableData dataWithLength:32];Check(SecRandomCopyBytes(kSecRandomDefault,32,material.mutableBytes)==0,@"random");Check([material writeToFile:[session stringByAppendingPathComponent:@"installation.secret"]atomically:YES],@"material");
FIIdentityGuard guard;Check(guard.valid,@"lock");NSMutableArray *records=FIReadIndex();Check(records!=nil,@"fresh");NSDictionary *identity=@{@"installation":FIHostInstallation(),@"appId":NSBundle.mainBundle.bundleIdentifier,@"environment":@"production",@"accountId":@"fixture-account",@"generation":@1};Check(FIValidIdentity(identity),@"identity");[records addObject:[@{@"identity":identity,@"status":@"prepared"}mutableCopy]];Check(FIWriteIndex(records),@"prepare-write");NSMutableDictionary *newer=[identity mutableCopy];newer[@"generation"]=@2;newer[@"accountId"]=@"fixture-b";[records addObject:[@{@"identity":newer,@"status":@"prepared"}mutableCopy]];NSMutableDictionary *sameGeneration=[newer mutableCopy];sameGeneration[@"accountId"]=@"fixture-c";[records addObject:[@{@"identity":sameGeneration,@"status":@"prepared"}mutableCopy]];Check(FIWriteIndex(records),@"prepare-b-c");Check(FISelectIdentity(records,newer)==nil,@"select-newer");records=FIReadIndex();Check(records!=nil,@"cold-watermark-read");Check([FISelectIdentity(records,identity)isEqual:@"E_IMAGE_IDENTITY_STALE"],@"late-select-rejected");Check([FISelectIdentity(records,sameGeneration)isEqual:@"E_IMAGE_IDENTITY_STALE"],@"same-generation-conflict-rejected");Check(FISelectIdentity(records,newer)==nil,@"same-identity-idempotent");Check(!FIPrepared(identity)&&FIPrepared(newer),@"publication-watermark");NSMutableDictionary *wrongHost=[identity mutableCopy];wrongHost[@"appId"]=@"arbitrary.app";Check(!FIValidIdentity(wrongHost),@"compiled-host-binding");NSString *file=[FIRoot()stringByAppendingPathComponent:@"index.json"];NSData *old=[NSData dataWithContentsOfFile:file];Check(FIReadIndex()!=nil,@"prepared-read");records[0][@"status"]=@"pending";Check(FIWriteIndex(records),@"retire-write");NSData *latest=[NSData dataWithContentsOfFile:file];Check([old writeToFile:file atomically:YES],@"replay-write");Check(FIReadIndex()==nil,@"replay-rejected");Check([latest writeToFile:file atomically:YES],@"restore-latest");Check(FIReadIndex()!=nil,@"latest-valid");
NSMutableDictionary *envelope=[[NSJSONSerialization JSONObjectWithData:latest options:NSJSONReadingMutableContainers error:nil]mutableCopy];envelope[@"body"]=[envelope[@"body"] stringByReplacingOccurrencesOfString:@"pending" withString:@"prepared"];Check([[NSJSONSerialization dataWithJSONObject:envelope options:0 error:nil]writeToFile:file atomically:YES],@"tamper-write");Check(FIReadIndex()==nil,@"tamper-rejected");Check([latest writeToFile:file atomically:YES],@"restore-latest-2");
Check([NSFileManager.defaultManager removeItemAtPath:file error:nil],@"remove-file");Check(FIReadIndex()==nil,@"missing-file-rejected");Check([NSFileManager.defaultManager createDirectoryAtPath:file withIntermediateDirectories:NO attributes:nil error:nil],@"block-rename");Check(!FIWriteIndex(records),@"floor-first-file-failure");Check([NSFileManager.defaultManager removeItemAtPath:file error:nil],@"unblock-rename");Check([latest writeToFile:file atomically:YES],@"restore-stale");Check(FIReadIndex()==nil,@"advanced-floor-rejects-old-file");printf("PASS native-helper Keychain/HMAC/FS selection,replay,tamper,missing,floor-first\\n");
}@catch(NSException *e){printf("FAIL %s\\n",e.reason.UTF8String);result=1;}@finally{OSStatus deleted=SecKeychainDelete(probeKeychain);if(deleted!=errSecSuccess){printf("keychain-cleanup-failed:%d\\n",(int)deleted);result=1;}CFRelease(probeKeychain);}return result;}}
`;
  const cpp = path.join(root, "probe.mm"),
    binary = path.join(app, "MacOS", "probe");
  await fs.writeFile(cpp, code);
  execFileSync(
    "xcrun",
    [
      "clang++",
      "-std=c++20",
      "-fobjc-arc",
      "-Wno-deprecated-declarations",
      "-framework",
      "Foundation",
      "-framework",
      "Security",
      cpp,
      "-o",
      binary,
    ],
    { stdio: "pipe" },
  );
  const result = execFileSync(binary, [], {
    env: { ...process.env, PROBE_ROOT: path.join(root, "ledger") },
    encoding: "utf8",
  });
  process.stdout.write(result);
} finally {
  await fs.rm(root, { recursive: true, force: true });
}
