import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
const root = path.resolve(import.meta.dirname, '../../..');
test('iOS native wire3 strict JSON preserves exact numbers and canonical UTF16 order',
  { skip: process.platform !== 'darwin' }, () => {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'foundation-json-v3-'));
  try {
    const source = path.join(work, 'probe.mm');
    fs.writeFileSync(source, String.raw`
#import <Foundation/Foundation.h>
#import "FoundationResourceJsonV3.h"
static id Parse(NSString *s){return FoundationResourceParseJsonV3([s dataUsingEncoding:NSUTF8StringEncoding],1048576);}
static NSString *Write(id v){return [[NSString alloc]initWithData:FoundationResourceJsonBytesV3(v,1048576) encoding:NSUTF8StringEncoding];}
static void Reject(void(^w)(void)){BOOL rejected=NO;@try{w();}@catch(NSException *e){rejected=YES;}NSCAssert(rejected,@"must reject");}
int main(){@autoreleasepool{
 NSCAssert([Write(Parse(@"{\"b\":-0,\"a\":1e2,\"c\":1.2500}"))isEqual:@"{\"a\":100,\"b\":0,\"c\":1.25}"],@"plain decimal");
 NSCAssert([Write(Parse(@"[1e-40]"))isEqual:@"[0.0000000000000000000000000000000000000001]"],@"small exponent");
 NSCAssert(FoundationResourceUIntV3(Parse(@"9007199254740991"),0)==9007199254740991LL,@"MAX_SAFE_INTEGER");
 NSCAssert(FoundationResourceUIntV3(Parse(@"1.000e0"),0)==1,@"integral exponent");
 NSCAssert(FoundationResourceUIntV3(Parse(@"-1"),-1)==-1,@"watermark");
 for(NSString *s in @[@"9007199254740992",@"9007199254740991.0000000000000000001",@"0.0000000000000000000000000000000000001",@"true"])Reject(^{FoundationResourceUIntV3(Parse(s),0);});
 for(NSString *s in @[@"{\"x\":1,\"x\":2}",@"{\"x\":1,\"\\u0078\":2}",@"[\"\\ud800\"]",@"[\"\\udc00\"]",@"[01]",@"[1.]",@"[1e309]",@"{}x",@"[1,]",@"{\"x\":1,}"])Reject(^{Parse(s);});
 unsigned char invalid[]={0xc3,0x28};NSData *badUTF8=[NSData dataWithBytes:invalid length:2];Reject(^{FoundationResourceParseJsonV3(badUTF8,100);});
 Reject(^{FoundationResourceJsonBytesV3(@(NAN),100);});Reject(^{FoundationResourceJsonBytesV3(@[@1,@2],3);});
 NSCAssert([Write(@"</\b\f\n\r\t\u0001\u2028\u2029")isEqual:@"\"</\\b\\f\\n\\r\\t\\u0001\u2028\u2029\""],@"fixed quote");
 NSString *astral=@"\U00010000",*bmp=@"\ue000";NSString *expected=[NSString stringWithFormat:@"{\"%@\":1,\"%@\":2}",astral,bmp];
 NSCAssert([Write(@{bmp:@2,astral:@1})isEqual:expected],@"UTF16 keys");
 NSCAssert([Write(@[@"\u00e9",@"e\u0301"])isEqual:@"[\"\u00e9\",\"e\u0301\"]"],@"no normalization");
 NSCAssert([Write(Parse(@"[\"\\ud83d\\ude00\"]"))isEqual:@"[\"\U0001f600\"]"],@"surrogate pair");
 NSMutableString *deep=[NSMutableString new];for(int i=0;i<66;i++)[deep appendString:@"["];[deep appendString:@"0"];for(int i=0;i<66;i++)[deep appendString:@"]"];Reject(^{Parse(deep);});
 puts("strict native JSON/canonical parity: PASS");return 0;
}}
`);
    const native = path.join(root, 'packages/foundation-native-storage/ios'), binary = path.join(work, 'probe');
    const result = spawnSync('xcrun', ['clang++', '-x', 'objective-c++', '-fobjc-arc', '-fblocks',
      '-std=c++20', '-framework', 'Foundation', '-I', native,
      path.join(native, 'FoundationResourceJsonV3.mm'), path.join(native, 'ResourceSessionAuthorityV3.m'),
      source, '-o', binary], { encoding: 'utf8', timeout: 120000 });
    assert.equal(result.status, 0, result.stderr);
    const run = spawnSync(binary, [], { encoding: 'utf8', timeout: 10000 });
    assert.equal(run.status, 0, run.stderr); assert.match(run.stdout, /parity: PASS/);
  } finally { fs.rmSync(work, { recursive: true, force: true }); }
});
