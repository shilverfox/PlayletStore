import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
const native = path.resolve(
  import.meta.dirname,
  "../../apps/mobile/ios/Boilerplate",
);
// Compile the actual production header twice and execute real Foundation URL
// parsing/predicate calls. No network, simulator or device is involved.
for (const production of [false, true])
  test(`actual macOS SDK transport predicate/${production ? "Production" : "legacy Debug/Release"}`, (t) => {
    const work = fs.mkdtempSync(
      path.join(os.tmpdir(), "foundation-transport-policy-"),
    );
    t.after(() => fs.rmSync(work, { recursive: true, force: true }));
    const source = path.join(work, "Runner.mm"),
      binary = path.join(work, "runner");
    fs.writeFileSync(
      source,
      `#import "FoundationTransportPolicy.h"
#include <stdio.h>
int main(){@autoreleasepool{
 NSArray *urls=@[@"https://api.example/path",@"https://localhost/",@"https://127.0.0.1/",@"HTTPS://LOCALHOST/",@"http://localhost/",@"http://127.0.0.1:9100/a",@"HTTP://LOCALHOST/",@"http://[::1]/",@"http://127.0.0.2/",@"http://localhost.evil/",@"http://localhost./",@"http://api.example/",@"ftp://localhost/",@"file:///tmp/a",@"foundation-debug://session/a"];
 NSUInteger cases=0;
 for(NSString *text in urls){NSURLComponents *url=[NSURLComponents componentsWithString:text];NSString *scheme=url.scheme.lowercaseString,*host=url.host.lowercaseString;
 BOOL legacy=[scheme isEqual:@"https"]||([scheme isEqual:@"http"]&&[@[@"localhost",@"127.0.0.1"]containsObject:host]);
 BOOL expected=${production ? '[scheme isEqual:@"https"]' : "legacy"};
 if(FoundationTransportAllowsSchemeHost(scheme,host)!=expected){fprintf(stderr,"predicate mismatch at %lu",(unsigned long)cases);return 2;}cases++;}
 if(FoundationTransportAllowsSchemeHost(nil,nil))return 3;
 printf("{\\"cases\\":%lu,\\"nilSchemeRejected\\":true}\\n",(unsigned long)cases);
 }}
`,
    );
    const sdk = spawnSync(
      "/usr/bin/xcrun",
      ["--sdk", "macosx", "--show-sdk-path"],
      { encoding: "utf8" },
    );
    assert.equal(sdk.status, 0, sdk.stderr);
    const args = [
      "--sdk",
      "macosx",
      "clang++",
      "-fobjc-arc",
      "-isysroot",
      sdk.stdout.trim(),
      "-framework",
      "Foundation",
      "-I",
      native,
      ...(production ? ["-DFOUNDATION_PRODUCTION=1"] : []),
      source,
      "-o",
      binary,
    ];
    const compiled = spawnSync("/usr/bin/xcrun", args, { encoding: "utf8" });
    assert.equal(compiled.status, 0, compiled.stderr);
    const result = spawnSync(binary, [], { encoding: "utf8" });
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(JSON.parse(result.stdout), {
      cases: 15,
      nilSchemeRejected: true,
    });
  });
