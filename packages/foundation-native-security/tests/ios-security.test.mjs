import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { generateKeyPairSync, sign } from "node:crypto";
import path from "node:path";
import { tmpdir } from "node:os";

// Actual source compiled against Foundation/Security/CommonCrypto, with only RN
// bridge macros ported. This does not claim iOS Keychain/device persistence.
test(
  "actual iOS Security source preserves claim, namespace, AAD and verification behavior",
  { skip: process.platform !== "darwin" },
  () => {
    const work = mkdtempSync(path.join(tmpdir(), "foundation-security-ios-"));
    try {
      mkdirSync(path.join(work, "React"));
      writeFileSync(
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
      const { privateKey, publicKey } = generateKeyPairSync("ec", {
        namedCurve: "prime256v1",
      });
      const fixture = {
        payload: "P256\0source contract 中文🔐",
        publicKey: publicKey
          .export({ format: "der", type: "spki" })
          .toString("base64"),
        signature: sign(
          "sha256",
          Buffer.from("P256\0source contract 中文🔐"),
          privateKey,
        ).toString("base64"),
      };
      writeFileSync(path.join(work, "fixture.json"), JSON.stringify(fixture));
      writeFileSync(
        path.join(work, "Runner.mm"),
        String.raw`
#import "FoundationSecurity.h"
#import <Security/Security.h>
#include <stdio.h>
@interface FoundationSecurity(Tests)
- (void)executeEncoded:(NSString*)input resolver:(RCTPromiseResolveBlock)resolve rejecter:(RCTPromiseRejectBlock)reject;
- (NSString*)wireResponse:(id)value;
- (id)wireJSON:(NSString*)input;
- (NSString*)credentialText:(NSData*)data;
- (NSMutableDictionary*)query:(NSString*)ns key:(NSString*)key;
- (NSString*)controlled:(NSString*)handle;
- (NSData*)integrityPayload:(NSString*)scope payload:(NSString*)payload;
- (dispatch_queue_t)methodQueue;
- (void)claimReleaseRealm:(RCTPromiseResolveBlock)resolve rejecter:(RCTPromiseRejectBlock)reject;
- (void)sha256:(NSString*)payload resolver:(RCTPromiseResolveBlock)resolve rejecter:(RCTPromiseRejectBlock)reject;
- (void)verify:(NSDictionary*)input resolver:(RCTPromiseResolveBlock)resolve rejecter:(RCTPromiseRejectBlock)reject;
- (void)verifySeal:(NSString*)scope payload:(NSString*)payload tag:(NSString*)tag resolver:(RCTPromiseResolveBlock)resolve rejecter:(RCTPromiseRejectBlock)reject;
@end
static NSDictionary* Invoke(void(^call)(RCTPromiseResolveBlock,RCTPromiseRejectBlock)){
 __block NSUInteger calls=0;__block id value=nil;__block NSString* code=nil;
 call(^(id result){calls++;value=result;},^(NSString*c,NSString*m,NSError*e){calls++;code=c;});
 NSCAssert(calls==1,@"single promise settlement");return @{@"value":value?:NSNull.null,@"code":code?:NSNull.null};
}
static NSString* Frame(NSString*operation,NSDictionary*args){
 NSData *data=[NSJSONSerialization dataWithJSONObject:@{@"protocolVersion":@1,@"operation":operation,@"arguments":args} options:0 error:nil];NSString *json=[[NSString alloc]initWithData:data encoding:NSUTF8StringEncoding];NSMutableString *ascii=[NSMutableString new];for(NSUInteger i=0;i<json.length;i++){unichar c=[json characterAtIndex:i];if(c<32 || c>126)[ascii appendFormat:@"\\u%04x",c];else[ascii appendFormat:@"%C",c];}return ascii;
}
static NSDictionary* Wire(FoundationSecurity*module,NSString*operation,NSDictionary*args){
 NSDictionary *result=Invoke(^(RCTPromiseResolveBlock r,RCTPromiseRejectBlock j){[module executeEncoded:Frame(operation,args) resolver:r rejecter:j];});NSCAssert(result[@"code"]==NSNull.null,@"Wire resolved");NSString*raw=result[@"value"];for(NSUInteger i=0;i<raw.length;i++)NSCAssert([raw characterAtIndex:i]>=32&&[raw characterAtIndex:i]<=126,@"ASCII response");NSDictionary *frame=[NSJSONSerialization JSONObjectWithData:[raw dataUsingEncoding:NSUTF8StringEncoding] options:0 error:nil];NSCAssert([frame[@"protocolVersion"]isEqual:@1]&&frame.count==2&&frame[@"value"],@"exact response including null");return frame;
}
int main(int argc,char**argv){@autoreleasepool{
 FoundationSecurity* module=[FoundationSecurity new];
 NSDictionary* first=Invoke(^(RCTPromiseResolveBlock r,RCTPromiseRejectBlock j){[module claimReleaseRealm:r rejecter:j];});
 NSCAssert(first[@"code"]==NSNull.null&&[[NSUUID alloc]initWithUUIDString:first[@"value"]],@"first realm");
 NSCAssert([Invoke(^(RCTPromiseResolveBlock r,RCTPromiseRejectBlock j){[module claimReleaseRealm:r rejecter:j];})[@"code"]isEqual:@"E_REALM"],@"claim once");
 NSCAssert([module methodQueue]!=nil&&![module respondsToSelector:NSSelectorFromString(@"invalidate")],@"original lifetime");
 NSCAssert([module query:@"session-v2x" key:@"key"]==nil&&[module query:@"foundation-session-v2x" key:@"key"]==nil,@"reserved");
 NSCAssert([module query:@"SESSION-V2x" key:@"key"]!=nil&&[module query:@"foundation-session" key:@"key"]!=nil,@"original case-sensitive prefix difference");
 NSCAssert([module query:@"../bad" key:@"key"]==nil&&[module query:@"okay" key:@"../key"]==nil,@"segments");
 NSDictionary* query=[module query:@"safe" key:@"key"];
 NSString* expected=[NSString stringWithFormat:@"foundation.secure.%@.safe",NSBundle.mainBundle.bundleIdentifier?:@"app"];
 NSCAssert([query[(__bridge id)kSecAttrService]isEqual:expected]&&[query[(__bridge id)kSecAttrAccount]isEqual:@"key"],@"legacy service");
 NSString* scope=[@"a" stringByPaddingToLength:64 withString:@"a" startingAtIndex:0];
 NSData* payload=[module integrityPayload:scope payload:@"body"];
 NSMutableData* exact=[NSMutableData data];uint8_t zero=0;
 for(NSString* part in @[@"foundation-release-state-v1",NSBundle.mainBundle.bundleIdentifier?:@"app",scope]){[exact appendData:[part dataUsingEncoding:NSUTF8StringEncoding]];[exact appendBytes:&zero length:1];}
 [exact appendData:[@"body" dataUsingEncoding:NSUTF8StringEncoding]];NSCAssert([payload isEqual:exact],@"app-bound HMAC domain");
 NSCAssert([module integrityPayload:@"A" payload:@"body"]==nil,@"scope format");
 NSDictionary* digest=Invoke(^(RCTPromiseResolveBlock r,RCTPromiseRejectBlock j){[module sha256:@"abc" resolver:r rejecter:j];});
 NSCAssert([digest[@"value"]isEqual:@"ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"],@"real CommonCrypto digest");
 NSCAssert([module controlled:@"../bad"]==nil&&[module controlled:@"a//b"]==nil,@"invalid file paths");
 NSDictionary* raw=[NSJSONSerialization JSONObjectWithData:[NSData dataWithContentsOfFile:@(argv[1])] options:0 error:nil];
 NSMutableDictionary* input=[raw mutableCopy];input[@"algorithm"]=@"ecdsa-p256-sha256";
 NSCAssert([Invoke(^(RCTPromiseResolveBlock r,RCTPromiseRejectBlock j){[module verify:input resolver:r rejecter:j];})[@"value"]boolValue],@"real Security.framework signature");
 input[@"payload"]=@"tampered";NSCAssert(![Invoke(^(RCTPromiseResolveBlock r,RCTPromiseRejectBlock j){[module verify:input resolver:r rejecter:j];})[@"value"]boolValue],@"tamper rejected");
 NSDictionary* tag=Invoke(^(RCTPromiseResolveBlock r,RCTPromiseRejectBlock j){[module verifySeal:scope payload:@"body" tag:@"bad" resolver:r rejecter:j];});NSCAssert([tag[@"value"]isEqual:@NO],@"invalid tag no key access");
 // Additive wire: old bodies run natively, with no second queue/bridge hop.
 NSDictionary* fullDigest=Wire(module,@"sha256",@{@"payload":raw[@"payload"]});
 NSDictionary* directDigest=Invoke(^(RCTPromiseResolveBlock r,RCTPromiseRejectBlock j){[module sha256:raw[@"payload"] resolver:r rejecter:j];});NSCAssert([fullDigest[@"value"]isEqual:directDigest[@"value"]],@"full NUL native digest preserved");
 // Native2: Foundation's string constructors strip leading BOM unless prefixed.
 unichar bomChars[]={0xfeff,112,0,0x4e2d};NSString *bom=[NSString stringWithCharacters:bomChars length:4];
 NSString *doubleBom=[@"\ufeff" stringByAppendingString:bom];
 for(NSString *text in @[bom,doubleBom,@"",@"xoriginal",@"xx",@"x\ufeffbody",@"\0\x01\x7f中文🔐"]){
   id expected=Invoke(^(RCTPromiseResolveBlock r,RCTPromiseRejectBlock j){[module sha256:text resolver:r rejecter:j];})[@"value"];
   NSCAssert([Wire(module,@"sha256",@{@"payload":text})[@"value"]isEqual:expected],@"Wire must preserve leading/repeated BOM, original sentinel and empty text");
   NSCAssert([[module credentialText:[text dataUsingEncoding:NSUTF8StringEncoding]]isEqual:text],@"Strict credential UTF8 preserves complete input");
   NSDictionary *responseFrame=[module wireJSON:[module wireResponse:text]];NSCAssert([responseFrame[@"value"]isEqual:text],@"Response Unicode content including BOM is lossless");
 }
 unsigned char invalidUtf8[]={0xff,0xc0,0xaf};NSCAssert([module credentialText:[NSData dataWithBytes:invalidUtf8 length:sizeof(invalidUtf8)]]==nil,@"Invalid credential UTF8 remains rejected");
 NSMutableDictionary *validSignature=[raw mutableCopy];validSignature[@"algorithm"]=@"ecdsa-p256-sha256";
 NSCAssert([Wire(module,@"verify",validSignature)[@"value"]boolValue],@"JavaScript-safe wire P256 full NUL payload");
 NSString* original=@"Unicode 🔐\0\x01\x7f" @"body";NSString* response=[module wireResponse:original];NSCAssert([response rangeOfString:@"\\u0000"].location!=NSNotFound,@"NUL encoded in response");for(NSUInteger i=0;i<response.length;i++)NSCAssert([response characterAtIndex:i]>=32&&[response characterAtIndex:i]<=126,@"all ASCII");
 NSDictionary* roundtrip=[NSJSONSerialization JSONObjectWithData:[response dataUsingEncoding:NSUTF8StringEncoding] options:0 error:nil];NSCAssert([roundtrip[@"value"]isEqual:original],@"Unicode, NUL, control and DEL roundtrip");
 NSDictionary* nullFrame=[NSJSONSerialization JSONObjectWithData:[[module wireResponse:nil]dataUsingEncoding:NSUTF8StringEncoding] options:0 error:nil];NSCAssert(nullFrame[@"value"]==NSNull.null&&nullFrame.count==2,@"explicit null");
 NSString* valid=Frame(@"sha256",@{@"payload":@"abc"});
 NSArray *invalid=@[@"[]",@"null",[valid stringByAppendingString:@"\x7f"],[valid stringByAppendingString:@"\n"],[valid stringByAppendingString:@" true"],@"{\"protocolVersion\":true,\"operation\":\"sha256\",\"arguments\":{\"payload\":\"abc\"}}",@"{\"protocolVersion\":1,\"operation\":\"sha256\",\"arguments\":{\"payload\":7}}",@"{\"protocolVersion\":1,\"operation\":\"sha256\",\"arguments\":{\"payload\":\"中文\"}}",@"{\"protocolVersion\":1,\"operation\":\"sha256\",\"arguments\":{\"payload\":\"\\ud800\"}}",@"{\"protocolVersion\":1,\"operation\":\"sha256\",\"arguments\":{\"payload\":\"\\udc00\"}}",@"{\"protocolVersion\":1,\"protocolVersion\":1,\"operation\":\"sha256\",\"arguments\":{\"payload\":\"a\"}}",@"{\"protocolVersion\":1,\"operation\":\"sha256\",\"arguments\":{\"payload\":\"a\",\"payload\":\"b\"}}",Frame(@"claimReleaseRealm",@{})];
 invalid=[invalid arrayByAddingObjectsFromArray:@[
   [valid stringByReplacingOccurrencesOfString:@"\"operation\"" withString:@"\"\\ufeffoperation\""],
   [valid stringByReplacingOccurrencesOfString:@"\"payload\"" withString:@"\"\\ufeffpayload\""],
   [valid stringByReplacingOccurrencesOfString:@"\"sha256\"" withString:@"\"\\ufeffsha256\""],
   @"{\"protocolVersion\":1,\"operation\":\"sha256\",\"arguments\":{\"payload\":\"a\",\"pay\\u006coad\":\"b\"}}",
   @"{\"protocolVersion\":1,\"opera\\u0074ion\":\"sha256\",\"operation\":\"sha256\",\"arguments\":{\"payload\":\"a\"}}",
   @"{\"protocolVersion\":1,\"operation\":\"sha256\",\"arguments\":{\"payload\":\"unfinished\\\"}}"
 ]];
 for(NSString*bad in invalid){NSDictionary*result=Invoke(^(RCTPromiseResolveBlock r,RCTPromiseRejectBlock j){[module executeEncoded:bad resolver:r rejecter:j];});NSCAssert([result[@"code"]isEqual:@"E_INVALID_REQUEST"],@"bad wire rejected: %@",bad);}
 NSDictionary *reserved=Invoke(^(RCTPromiseResolveBlock r,RCTPromiseRejectBlock j){[module executeEncoded:Frame(@"read",@{@"namespace":@"session-v2-private",@"key":@"key"}) resolver:r rejecter:j];});NSCAssert([reserved[@"code"]isEqual:@"E_INVALID_REQUEST"],@"old namespace validation forwarded");
 puts("PASS iOS actual source / real Foundation Security CommonCrypto; no Keychain persistence claim");
}}
`,
      );
      const native = path.resolve(import.meta.dirname, "../ios");
      const command = [
        "clang++",
        "-std=c++20",
        "-fobjc-arc",
        "-fblocks",
        "-Wno-deprecated-declarations",
        "-I",
        work,
        "-I",
        native,
        path.join(native, "FoundationSecurity.mm"),
        path.join(work, "Runner.mm"),
        "-framework",
        "Foundation",
        "-framework",
        "Security",
        "-o",
        path.join(work, "runner"),
      ];
      for (const [cmd, args] of [
        ["xcrun", command],
        [path.join(work, "runner"), [path.join(work, "fixture.json")]],
      ]) {
        const result = spawnSync(cmd, args, {
          encoding: "utf8",
          timeout: 120000,
        });
        assert.equal(
          result.status,
          0,
          result.stdout + result.stderr + String(result.error ?? ""),
        );
      }
    } finally {
      rmSync(work, { recursive: true, force: true });
    }
  },
);
