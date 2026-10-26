import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";

const root = path.resolve(import.meta.dirname, "../..");

// This compiles the authored Objective-C++ implementation against real macOS
// Foundation/Security/CommonCrypto. RN macros and Keychain reads are explicit
// ports; no real Keychain, simulator, device, Xcode project or package is changed.
test(
  "actual iOS Security preserves BOM through all wire strings and UTF8 reads without weakening frame rejection",
  {
    skip: process.platform !== "darwin",
  },
  (t) => {
    const work = fs.mkdtempSync(path.join(os.tmpdir(), "security-ios-bom-"));
    t.after(() => fs.rmSync(work, { recursive: true, force: true }));
    const source =
      process.env.FOUNDATION_SECURITY_BOM_SOURCE ??
      path.join(
        root,
        "packages/foundation-native-security/ios/FoundationSecurity.mm",
      );
    const header = path.join(root, "packages/foundation-native-security/ios");
    fs.mkdirSync(path.join(work, "React"));
    fs.writeFileSync(
      path.join(work, "React/RCTBridgeModule.h"),
      String.raw`
#pragma once
#import <Foundation/Foundation.h>
typedef void(^RCTPromiseResolveBlock)(id);
typedef void(^RCTPromiseRejectBlock)(NSString*,NSString*,NSError*);
@protocol RCTBridgeModule @end
#define RCT_EXPORT_MODULE(name)
#define RCT_EXPORT_METHOD(method) - (void)method
`,
    );
    fs.writeFileSync(
      path.join(work, "Ports.h"),
      String.raw`
#pragma once
#import <Foundation/Foundation.h>
#import <Security/Security.h>
extern OSStatus SecurityReviewCopy(CFDictionaryRef query, CFTypeRef *result);
#define SecItemCopyMatching SecurityReviewCopy
`,
    );
    const payload = "\ufeff\ufeffx 🔐\0中文\x7f";
    fs.writeFileSync(
      path.join(work, "fixture.json"),
      JSON.stringify({
        payload,
        sha256: createHash("sha256").update(payload).digest("hex"),
      }),
    );
    fs.writeFileSync(
      path.join(work, "Runner.mm"),
      String.raw`
#import "FoundationSecurity.h"
#include <stdio.h>
static NSData *storedBytes;
OSStatus SecurityReviewCopy(CFDictionaryRef query,CFTypeRef *result) {
  NSDictionary *q=(__bridge NSDictionary *)query;
  NSCAssert([q[(__bridge id)kSecAttrService] hasPrefix:@"foundation.secure."],@"only synthetic credential reads permitted");
  *result=CFRetain((__bridge CFTypeRef)storedBytes); return errSecSuccess;
}
@interface FoundationSecurity(Review)
- (void)executeEncoded:(NSString*)input resolver:(RCTPromiseResolveBlock)resolve rejecter:(RCTPromiseRejectBlock)reject;
- (void)read:(NSString*)ns key:(NSString*)key resolver:(RCTPromiseResolveBlock)resolve rejecter:(RCTPromiseRejectBlock)reject;
@end
@interface ReviewSecurity : FoundationSecurity
@property(nonatomic,strong) NSMutableArray *calls;
@end
@implementation ReviewSecurity
- (instancetype)init { if((self=[super init]))_calls=[NSMutableArray new];return self; }
// These ports observe the arguments the actual wire parser passes to original
// operations. Read and SHA256 deliberately retain the production bodies.
- (void)write:(NSString*)ns key:(NSString*)key value:(NSString*)value resolver:(RCTPromiseResolveBlock)r rejecter:(RCTPromiseRejectBlock)j {
  [self.calls addObject:@[@"write",ns,key,value]];r(nil);
}
- (void)delete:(NSString*)ns key:(NSString*)key resolver:(RCTPromiseResolveBlock)r rejecter:(RCTPromiseRejectBlock)j {
  [self.calls addObject:@[@"delete",ns,key]];r(nil);
}
- (void)verify:(NSDictionary*)args resolver:(RCTPromiseResolveBlock)r rejecter:(RCTPromiseRejectBlock)j {
  [self.calls addObject:@[@"verify",args]];r(@YES);
}
- (void)seal:(NSString*)scope payload:(NSString*)payload resolver:(RCTPromiseResolveBlock)r rejecter:(RCTPromiseRejectBlock)j {
  [self.calls addObject:@[@"seal",scope,payload]];r(@"tag");
}
- (void)verifySeal:(NSString*)scope payload:(NSString*)payload tag:(NSString*)tag resolver:(RCTPromiseResolveBlock)r rejecter:(RCTPromiseRejectBlock)j {
  [self.calls addObject:@[@"verifySeal",scope,payload,tag]];r(@YES);
}
- (void)inspectFile:(NSString*)handle resolver:(RCTPromiseResolveBlock)r rejecter:(RCTPromiseRejectBlock)j {
  [self.calls addObject:@[@"inspectFile",handle]];r(@{@"size":@3,@"sha256":@"abc"});
}
@end
static NSDictionary* Invoke(void(^call)(RCTPromiseResolveBlock,RCTPromiseRejectBlock)) {
  __block NSUInteger settled=0;__block id value=nil;__block NSString *code=nil;
  call(^(id v){settled++;value=v;},^(NSString*c,NSString*m,NSError*e){settled++;code=c;});
  NSCAssert(settled==1,@"exactly one promise settlement");
  return @{@"value":value?:NSNull.null,@"code":code?:NSNull.null};
}
static NSString* Frame(NSString*operation,NSDictionary*args) {
  NSData *bytes=[NSJSONSerialization dataWithJSONObject:@{@"protocolVersion":@1,@"operation":operation,@"arguments":args} options:0 error:nil];
  NSString *text=[[NSString alloc]initWithData:bytes encoding:NSUTF8StringEncoding];
  NSMutableString *ascii=[NSMutableString new];
  for(NSUInteger i=0;i<text.length;i++){unichar c=[text characterAtIndex:i];if(c<32||c>126)[ascii appendFormat:@"\\u%04x",c];else[ascii appendFormat:@"%C",c];}
  return ascii;
}
static NSDictionary* Wire(ReviewSecurity*module,NSString*op,NSDictionary*args) {
  NSDictionary *r=Invoke(^(RCTPromiseResolveBlock resolve,RCTPromiseRejectBlock reject){[module executeEncoded:Frame(op,args) resolver:resolve rejecter:reject];});
  NSCAssert(r[@"code"]==NSNull.null,@"valid wire must resolve");
  NSString *text=r[@"value"];for(NSUInteger i=0;i<text.length;i++)NSCAssert([text characterAtIndex:i]>=32&&[text characterAtIndex:i]<=126,@"printable ASCII reply");
  return [NSJSONSerialization JSONObjectWithData:[text dataUsingEncoding:NSUTF8StringEncoding] options:0 error:nil];
}
static void Reject(ReviewSecurity *m,NSString *input) {
  NSUInteger before=m.calls.count;
  NSDictionary *r=Invoke(^(RCTPromiseResolveBlock resolve,RCTPromiseRejectBlock reject){[m executeEncoded:input resolver:resolve rejecter:reject];});
  NSCAssert([r[@"code"]isEqual:@"E_INVALID_REQUEST"],@"invalid frame must reject before dispatch");
  NSCAssert(before==m.calls.count,@"invalid frame cannot invoke legacy port");
}
int main(int argc,char**argv){@autoreleasepool {
  NSDictionary *fixture=[NSJSONSerialization JSONObjectWithData:[NSData dataWithContentsOfFile:[NSString stringWithUTF8String:argv[1]]] options:0 error:nil];
  // Reading the JSON fixture with Foundation would itself normalize a leading
  // BOM on unfixed systems. Build expected text from explicit UTF16 code units.
  NSString *value=[NSString stringWithFormat:@"%C%Cx 🔐%C中文%C",(unichar)0xfeff,(unichar)0xfeff,(unichar)0,(unichar)127];
  ReviewSecurity *m=[ReviewSecurity new];
  NSDictionary *digest=Wire(m,@"sha256",@{@"payload":value});
  NSCAssert([digest[@"value"]isEqual:fixture[@"sha256"]],@"actual CommonCrypto digest must include both leading BOMs");
  for(NSString *text in @[@"",@"x",@"xx",value,@"x\ufeff\0tail",@"escaped\\\"quote"]) {
    Wire(m,@"write",@{@"namespace":@"safe",@"key":@"key",@"value":text});
    NSCAssert([m.calls.lastObject[3]isEqual:text],@"wire write preserves exact UTF16 including original sentinel prefix");
    storedBytes=[text dataUsingEncoding:NSUTF8StringEncoding];
    NSDictionary *read=Invoke(^(RCTPromiseResolveBlock r,RCTPromiseRejectBlock j){[m read:@"safe" key:@"key" resolver:r rejecter:j];});
    NSCAssert(read[@"code"]==NSNull.null&&[read[@"value"]isEqual:text],@"actual production read preserves UTF8 BOM/empty/NUL");
  }
  Wire(m,@"delete",@{@"namespace":@"safe",@"key":@"key"});
  Wire(m,@"verify",@{@"algorithm":@"ecdsa-p256-sha256",@"payload":value,@"publicKey":@"xkey",@"signature":@"xsig"});
  NSCAssert([m.calls.lastObject[1][@"payload"]isEqual:value],@"signature receives complete BOM payload");
  Wire(m,@"seal",@{@"scope":@"xscope",@"payload":value});
  NSCAssert([m.calls.lastObject[2]isEqual:value],@"seal receives complete BOM payload");
  Wire(m,@"verifySeal",@{@"scope":@"xscope",@"payload":value,@"tag":@"xtag"});
  NSCAssert([m.calls.lastObject[2]isEqual:value],@"verifySeal receives complete BOM payload");
  Wire(m,@"inspectFile",@{@"handle":@"xhandle"});
  NSCAssert([m.calls.lastObject[1]isEqual:@"xhandle"],@"inspection original sentinel prefix retained");
  storedBytes=[value dataUsingEncoding:NSUTF8StringEncoding];
  // Do not use Foundation's affected JSON parser to validate reply string BOMs;
  // the direct production read above and actual digest are authoritative here.
  NSCAssert(Wire(m,@"read",@{@"namespace":@"safe",@"key":@"key"})!=nil,@"eighth operation dispatches");
  for(NSString *bad in @[
    @"[]",
    @"null",
    @"{\"protocolVersion\":1,\"operation\":\"delete\",\"arguments\":{\"namespace\":\"safe\",\"key\":\"key\"},\"extra\":1}",
    @"{\"protocolVersion\":1,\"operation\":\"\\ufeffdelete\",\"arguments\":{\"namespace\":\"safe\",\"key\":\"key\"}}",
    @"{\"protocolVersion\":1,\"operation\":\"xdelete\",\"arguments\":{\"namespace\":\"safe\",\"key\":\"key\"}}",
    @"{\"protocolVersion\":1,\"operation\":\"write\",\"arguments\":{\"namespace\":\"safe\",\"key\":\"key\",\"value\":\"\\ud800\"}}",
    @"{\"protocolVersion\":1,\"operation\":\"write\",\"arguments\":{\"namespace\":\"safe\",\"key\":\"key\",\"value\":\"\\udc00\"}}",
    @"{\"\\ufeffprotocolVersion\":1,\"operation\":\"delete\",\"arguments\":{\"namespace\":\"safe\",\"key\":\"key\"}}",
    @"{\"protocolVersion\":1,\"operation\":\"delete\",\"arguments\":{\"namespace\":\"safe\",\"\\ufeffkey\":\"key\"}}",
    @"{\"protocolVersion\":1,\"\\u0070rotocolVersion\":1,\"operation\":\"delete\",\"arguments\":{\"namespace\":\"safe\",\"key\":\"key\"}}",
    @"{\"protocolVersion\":1,\"operation\":\"delete\",\"arguments\":{\"namespace\":\"safe\",\"key\":\"one\",\"\\u006bey\":\"two\"}}",
    @"{\"protocolVersion\":true,\"operation\":\"delete\",\"arguments\":{\"namespace\":\"safe\",\"key\":\"key\"}}",
    @"{\"protocolVersion\":1,\"operation\":\"delete\",\"arguments\":{\"namespace\":\"safe\",\"key\":\"key\",\"extra\":\"x\"}}",
    @"{\"protocolVersion\":1,\"operation\":\"claimReleaseRealm\",\"arguments\":{}}"
  ]) Reject(m,bad);
  for(NSData *bad in @[[NSData dataWithBytes:"\xff" length:1],[NSData dataWithBytes:"\xef\xbb" length:2]]) {
    storedBytes=bad;NSDictionary *r=Invoke(^(RCTPromiseResolveBlock resolve,RCTPromiseRejectBlock reject){[m read:@"safe" key:@"key" resolver:resolve rejecter:reject];});
    NSCAssert([r[@"code"]isEqual:@"E_STORAGE"],@"invalid UTF8 read remains rejected");
  }
  printf("PASS actual parser/read/crypto; 8wire operations, BOM and sentinel preservation, schema/duplicate/Unicode/UTF8 rejection; explicit RN/Keychain/legacy-operation ports, no OS Keychain proof\n");
  return 0;
}}
`,
    );
    const binary = path.join(work, "review");
    for (const [command, args] of [
      [
        "xcrun",
        [
          "clang++",
          "-fobjc-arc",
          "-fblocks",
          "-std=c++17",
          "-Wno-deprecated-declarations",
          "-Wno-incompatible-pointer-types",
          "-framework",
          "Foundation",
          "-framework",
          "Security",
          "-I",
          work,
          "-I",
          header,
          "-include",
          path.join(work, "Ports.h"),
          source,
          path.join(work, "Runner.mm"),
          "-o",
          binary,
        ],
      ],
      [binary, [path.join(work, "fixture.json")]],
    ]) {
      const result = spawnSync(command, args, {
        encoding: "utf8",
        timeout: 60000,
        maxBuffer: 2 * 1024 * 1024,
      });
      assert.equal(
        result.status,
        0,
        result.stdout + result.stderr + String(result.error ?? ""),
      );
      if (command === binary)
        assert.match(result.stdout, /PASS actual parser\/read\/crypto/);
    }
  },
);
