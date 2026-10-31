import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
const root = path.resolve(import.meta.dirname, "../../..");
test(
  "iOS actual WAL accepts only the fixed domain/floor combinations",
  { skip: process.platform !== "darwin" },
  () => {
    const work = fs.mkdtempSync(path.join(os.tmpdir(), "metadata-domain-v3-"));
    try {
      const source = path.join(work, "probe.mm"),
        binary = path.join(work, "probe");
      fs.writeFileSync(
        source,
        String.raw`
#import <Foundation/Foundation.h>
#import "FoundationRecoverableMetadataCommit.h"
static void Check(NSString *root,NSString *domain,NSArray *names,BOOL expected) {
 FMCConfig c{};c.root=root;c.domain=domain;c.appId=@"probe";c.installation=@"install";c.floorNames=names;c.cipherLimit=1048576;
 BOOL accepted=YES;@try{FMCConfigCheck(c);}@catch(NSException *e){accepted=NO;}
 NSCAssert(accepted==expected,@"fixed domain/floor whitelist");
}
int main(int argc,char **argv){@autoreleasepool{
 NSString *root=@(argv[1]);
 Check(root,@"session",@[@"session-protected",@"session-file-anchor"],YES);
 Check(root,@"image",@[@"image-protected",@"image-legacy-floor"],YES);
 Check(root,@"image-domain-head-v3",@[@"image-head-v3"],YES);
 Check(root,@"storage-domain-head-v3",@[@"storage-head-v3"],YES);
 Check(root,@"storage-scope-v3",@[@"storage-scope-v3"],YES);
 Check(root,@"storage-legacy-manifest-v3",@[@"storage-legacy-manifest-v3"],YES);
 Check(root,@"storage-legacy-manifest-v3",@[@"storage-head-v3"],NO);
 Check(root,@"storage-scope-v3",@[@"storage-legacy-manifest-v3"],NO);
 Check(root,@"storage-domain-head-v3",@[@"storage-scope-v3"],NO);
 Check(root,@"storage-scope-v3",@[@"storage-head-v3"],NO);
 Check(root,@"image-domain-head-v3",@[@"storage-head-v3"],NO);
 Check(root,@"anything",@[@"image-head-v3"],NO);
 Check(root,@"session",@[@"image-head-v3"],NO);
 Check(root,@"image",@[@"image-head-v3"],NO);
 Check(root,@"image-domain-head-v3",@[@"image-protected",@"image-legacy-floor"],NO);
 Check(root,@"session",@[@"session-file-anchor",@"session-protected"],NO);
 Check(root,@"image",@[@"image-protected"],NO);
 puts("fixed native WAL domain/floor whitelist: PASS");return 0;
}}
`,
      );
      const native = path.join(root, "packages/foundation-native-storage/ios");
      const compile = spawnSync(
        "xcrun",
        [
          "clang++",
          "-fobjc-arc",
          "-fblocks",
          "-std=c++20",
          "-framework",
          "Foundation",
          "-I",
          native,
          source,
          "-o",
          binary,
        ],
        { encoding: "utf8", timeout: 60000 },
      );
      assert.equal(compile.status, 0, compile.stderr);
      const run = spawnSync(binary, [fs.realpathSync(work)], {
        encoding: "utf8",
        timeout: 10000,
      });
      assert.equal(run.status, 0, run.stderr);
      assert.match(run.stdout, /whitelist: PASS/);
    } finally {
      fs.rmSync(work, { recursive: true, force: true });
    }
  },
);
