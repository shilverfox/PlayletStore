import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
const root = path.resolve(import.meta.dirname, "../../..");
test(
  "iOS sealed legacy manifest has exact bounded schema and head provenance",
  { skip: process.platform !== "darwin" },
  () => {
    const work = fs.mkdtempSync(path.join(os.tmpdir(), "storage-manifest-v3-"));
    const native = path.join(root, "packages/foundation-native-storage/ios");
    function run(command, args) {
      const r = spawnSync(command, args, { encoding: "utf8", timeout: 60000 });
      assert.equal(r.status, 0, r.stdout + r.stderr);
      return r.stdout;
    }
    try {
      const app = path.join(work, "Probe.app/Contents"),
        bin = path.join(app, "MacOS/Probe");
      fs.mkdirSync(path.dirname(bin), { recursive: true });
      fs.writeFileSync(
        path.join(app, "Info.plist"),
        `<?xml version="1.0"?><plist version="1.0"><dict><key>CFBundleIdentifier</key><string>org.foundation.storage.manifestprobe</string><key>CFBundleExecutable</key><string>Probe</string><key>CFBundlePackageType</key><string>APPL</string></dict></plist>`,
      );
      const source = path.join(work, "probe.mm");
      fs.writeFileSync(
        source,
        String.raw`
#import "FoundationStorageLegacyManifestV3.h"
static NSUInteger checks=0;
static void Reject(dispatch_block_t work) { BOOL rejected=NO;@try{work();}@catch(NSException *e){rejected=YES;}NSCAssert(rejected,@"must reject invalid sealed input");checks++; }
int main(){@autoreleasepool {
 NSCAssert([NSBundle.mainBundle.bundleIdentifier isEqual:@"org.foundation.storage.manifestprobe"],@"real executable bundle");
 NSString *app=NSBundle.mainBundle.bundleIdentifier,*install=@"installation";
 FoundationResourceIdentityV3 *identity=[[FoundationResourceIdentityV3 alloc] initWithInstallation:install appId:app environment:@"production" accountId:@"alice" generation:1];
 NSDictionary *entry=@{@"identity":FoundationResourceIdentityJsonV3(identity),@"oldEpoch":@"legacy-epoch",@"account":NSNull.null,@"files":@[],@"mapping":@"retained"};
 NSDictionary *manifest=@{@"formatVersion":@1,@"appId":app,@"installation":install,@"revision":@1,@"enrollment":@{@"environment":@"production",@"startGeneration":@2,@"coverageId":@"coverage"},@"entries":@[entry]};
 FSTL3Validate(manifest,install);NSMutableDictionary *head=FSTL3Head(manifest);FSTV3ValidateHead(head,install);FSTL3VerifyHead(head,manifest);checks++;
 puts(FSTV3JSON(manifest).UTF8String);puts(FMCHash(FSTV3Bytes(entry)).UTF8String);
 Reject(^{NSMutableDictionary *m=FSTV3Copy(manifest);m[@"extra"]=@1;FSTL3Validate(m,install);});
 Reject(^{NSMutableDictionary *m=FSTV3Copy(manifest);m[@"entries"][0][@"mapping"]=@"trusted";FSTL3Validate(m,install);});
 Reject(^{NSMutableDictionary *m=FSTV3Copy(manifest);m[@"entries"][0][@"oldEpoch"]=@"legacy-epoch\n";FSTL3Validate(m,install);});
 NSCAssert(!FSTV3Id(@"id\n") && !FSTL3Text(@"module\n"),@"regex must consume complete string");checks++;
 Reject(^{FSTV3Module(@"module\n");});
 Reject(^{NSMutableDictionary *m=FSTV3Copy(manifest);[m[@"entries"] addObject:FSTV3Copy(entry)];FSTL3Validate(m,install);});
 Reject(^{NSMutableDictionary *m=FSTV3Copy(manifest);for(int i=0;i<256;i++)[m[@"entries"] addObject:entry];FSTL3Validate(m,install);});
 Reject(^{NSMutableDictionary *h=FSTV3Copy(head);h[@"environments"][@"production"][@"startGeneration"]=@3;FSTL3VerifyHead(h,manifest);});
 Reject(^{NSMutableDictionary *h=FSTV3Copy(head);h[@"legacy"][0][@"sourceDigest"]=[@"" stringByPaddingToLength:64 withString:@"0" startingAtIndex:0];FSTL3VerifyHead(h,manifest);});
 Reject(^{NSMutableDictionary *m=FSTV3Copy(manifest);m[@"entries"][0][@"account"]=@{@"path":@"../account.json",@"digest":[@"" stringByPaddingToLength:64 withString:@"a" startingAtIndex:0]};FSTL3Validate(m,install);});
 NSDictionary *file=@{@"moduleId":@"module",@"path":FSTL3ScopePath(identity,@"module"),@"digest":[@"" stringByPaddingToLength:64 withString:@"a" startingAtIndex:0],@"kind":@"scope"};
 Reject(^{NSMutableDictionary *m=FSTV3Copy(manifest);m[@"entries"][0][@"files"]=@[file,file];FSTL3Validate(m,install);});
 Reject(^{NSMutableDictionary *m=FSTV3Copy(manifest);NSMutableArray *files=[NSMutableArray new];for(int i=0;i<3500;i++){NSString *module=[@"m" stringByAppendingString:[[@(i) stringValue] stringByPaddingToLength:127 withString:@"x" startingAtIndex:0]];[files addObject:@{@"moduleId":module,@"path":FSTL3ScopePath(identity,module),@"digest":file[@"digest"],@"kind":@"scope"}];}m[@"entries"][0][@"files"]=files;FSTL3Validate(m,install);});
 // Session's global noncompleted epoch and one-write-per-target rules are checked
 // by the real head codec before any protected plan/key is minted.
 Reject(^{NSMutableDictionary *h=FSTV3Copy(head);NSMutableDictionary *row=FSTV3Copy(h[@"legacy"][0]);row[@"identity"][@"generation"]=@0;[h[@"legacy"] addObject:row];FSTV3ValidateHead(h,install);});
 Reject(^{NSMutableDictionary *m=FSTV3Copy(manifest);NSMutableDictionary *f1=[file mutableCopy],*f2=[file mutableCopy];f1[@"kind"]=@"temp";f2[@"kind"]=@"temp";f1[@"path"]=[file[@"path"] stringByAppendingString:@".00000000-0000-4000-8000-000000000001.tmp"];f2[@"path"]=[file[@"path"] stringByAppendingString:@".00000000-0000-4000-8000-000000000002.tmp"];m[@"entries"][0][@"files"]=@[f1,f2];FSTL3Validate(m,install);FSTV3ValidateHead(FSTL3Head(m),install);});
 printf("manifest-schema-head-provenance: PASS %lu\n",(unsigned long)checks);return 0;
}}
`,
      );
      const swift = path.join(work, "crypto.o");
      run("xcrun", [
        "swiftc",
        "-parse-as-library",
        "-emit-object",
        path.join(native, "FoundationSessionCrypto.swift"),
        "-o",
        swift,
      ]);
      const objects = [];
      for (const p of [
        source,
        path.join(native, "FoundationResourceJsonV3.mm"),
        path.join(native, "ResourceSessionAuthorityV3.m"),
      ]) {
        const o = path.join(work, path.basename(p) + ".o");
        run("xcrun", [
          "clang++",
          "-x",
          "objective-c++",
          "-std=c++20",
          "-fobjc-arc",
          "-fblocks",
          "-I",
          native,
          "-c",
          p,
          "-o",
          o,
        ]);
        objects.push(o);
      }
      run("xcrun", [
        "swiftc",
        ...objects,
        swift,
        "-Xlinker",
        "-lc++",
        "-framework",
        "Foundation",
        "-framework",
        "Security",
        "-o",
        bin,
      ]);
      const output = run(bin, []).trim().split("\n");
      assert.match(output.at(-1), /PASS 15$/);
      const manifest = JSON.parse(output[0]);
      assert.deepEqual(manifest, {
        appId: "org.foundation.storage.manifestprobe",
        entries: [
          {
            account: null,
            files: [],
            identity: {
              accountId: "alice",
              appId: "org.foundation.storage.manifestprobe",
              environment: "production",
              generation: 1,
              installation: "installation",
            },
            mapping: "retained",
            oldEpoch: "legacy-epoch",
          },
        ],
        enrollment: {
          coverageId: "coverage",
          environment: "production",
          startGeneration: 2,
        },
        formatVersion: 1,
        installation: "installation",
        revision: 1,
      });
      assert.match(output[1], /^[0-9a-f]{64}$/);
    } finally {
      fs.rmSync(work, { recursive: true, force: true });
    }
  },
);
