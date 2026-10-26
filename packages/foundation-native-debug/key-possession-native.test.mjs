/** Compiles the actual new production crypto helpers unchanged. Host JCE keys
 * are synthetic SecretKeySpec; no claim of AndroidKeyStore/Keychain enrollment.
 */
import test, { after } from "node:test";
import assert from "node:assert/strict";
import {
  mkdtempSync,
  readFileSync,
  readdirSync,
  writeFileSync,
  rmSync,
  existsSync,
} from "node:fs";
import { spawnSync } from "../foundation-native-session/tests/native-port-process.mjs";
import { homedir, tmpdir } from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";

const ROOT = path.resolve(import.meta.dirname, "../..");
const enabled = process.env.FOUNDATION_NATIVE_KEY_POSSESSION_TESTS === "1";
const fixture = JSON.parse(
  readFileSync(
    new URL("./test-cases/key-possession-v1.json", import.meta.url),
    "utf8",
  ),
);
const java =
  process.env.FOUNDATION_NATIVE_TEST_JAVA ??
  "/opt/homebrew/opt/openjdk@17/libexec/openjdk.jdk/Contents/Home/bin/java";
const work = mkdtempSync(path.join(tmpdir(), "native-key-possession-"));
const inputs = [
  "packages/foundation-native-session/android/src/main/java/org/foundation/session/FoundationSessionCandidateKeyPossessionV1.kt",
  "packages/foundation-native-session/ios/FoundationSessionCandidateKeyPossessionV1.h",
  "packages/foundation-native-debug/key-possession-native.test.mjs",
  "docs/tasks/b15b-candidate-key-possession-v1.md",
  "packages/foundation-native-debug/test-cases/key-possession-v1.json",
  "packages/foundation-native-debug/test-tools/generate-key-possession-v1-fixtures.mjs",
  "packages/foundation-native-session/android/src/main/java/org/foundation/session/FoundationSessionCandidateCommitmentV3.kt",
  "packages/foundation-native-session/ios/FoundationSessionCandidateCommitmentV3.h",
];
function inputHashes() {
  return Object.fromEntries(
    inputs.map((file) => [
      file,
      createHash("sha256")
        .update(readFileSync(path.join(ROOT, file)))
        .digest("hex"),
    ]),
  );
}
const originalHashes = inputHashes();
after(() => {
  try {
    assert.deepEqual(inputHashes(), originalHashes);
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
  assert.equal(existsSync(work), false);
});
function run(program, args, options = {}) {
  const result = spawnSync(program, args, {
    cwd: ROOT,
    encoding: "utf8",
    timeout: 120000,
    ...options,
  });
  assert.equal(
    result.status,
    0,
    result.stderr || result.stdout || String(result.error),
  );
  return result.stdout.trim();
}
function jar(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const name = path.join(dir, entry.name);
    if (entry.isFile() && name.endsWith(".jar")) return name;
    if (entry.isDirectory()) {
      const found = jar(name);
      if (found) return found;
    }
  }
}
let android, ios;
function androidHarness() {
  if (android) return android;
  const cache =
    process.env.FOUNDATION_KOTLIN_MAVEN_CACHE ??
    path.join(homedir(), ".gradle/caches/modules-2/files-2.1");
  const jars = [
    "org.jetbrains.kotlin/kotlin-compiler-embeddable/2.1.20",
    "org.jetbrains.kotlin/kotlin-stdlib/2.1.20",
    "org.jetbrains.kotlin/kotlin-script-runtime/2.1.20",
    "org.jetbrains.kotlin/kotlin-reflect/1.6.10",
    "org.jetbrains.intellij.deps/trove4j/1.0.20181211",
    "org.jetbrains.kotlinx/kotlinx-coroutines-core-jvm/1.8.0",
    "org.jetbrains/annotations/13.0",
  ].map((item) => jar(path.join(cache, item)));
  const json = jar(path.join(cache, "org.json/json/20180813"));
  assert.ok(jars.every(Boolean) && json);
  const classpath = [jars[1], jars.at(-1), json].join(":");
  const native = path.join(
    ROOT,
    "packages/foundation-native-session/android/src/main/java/org/foundation/session/FoundationSessionCandidateKeyPossessionV1.kt",
  );
  const source = path.join(work, "PossessionRunner.kt");
  writeFileSync(
    source,
    String.raw`package org.foundation.session
import org.json.JSONObject
import org.json.JSONArray
import java.io.File
import java.math.BigDecimal
import javax.crypto.spec.SecretKeySpec
private fun bytes(hex:String):ByteArray {check(hex.length%2==0);return ByteArray(hex.length/2){hex.substring(it*2,it*2+2).toInt(16).toByte()}}
private fun hex(value:ByteArray)=value.joinToString(""){"%02x".format(it)}
fun main(args:Array<String>){
 val fixture=JSONObject(File(args[0]).readText());val key=SecretKeySpec(bytes(fixture.getString("publicSyntheticKeyHex")),"HmacSHA256");val p=FoundationSessionCandidateKeyPossessionV1
 val results=JSONArray();val positives=fixture.getJSONArray("positives");for(i in 0 until positives.length()){
  val vector=positives.getJSONObject(i);val target=vector.getJSONObject("input");val before=target.toString();val message=p.canonicalBytes(target);val digest=p.possession(target,key)
  check(target.toString()==before&&p.matches(target,key,digest)&&p.constantTimeEqual32(digest,digest.copyOf()))
  for(index in 0 until 32){val wrong=digest.copyOf();wrong[index]=(wrong[index].toInt() xor 1).toByte();check(!p.constantTimeEqual32(digest,wrong)&&!p.matches(target,key,wrong))}
  check(!p.constantTimeEqual32(digest,ByteArray(31))&&!p.constantTimeEqual32(ByteArray(33),digest)&&!p.matches(target,key,ByteArray(31))&&!p.matches(target,key,ByteArray(33)))
  results.put(JSONObject().put("name",vector.getString("name")).put("bytes",message.size).put("canonicalHex",hex(message)).put("sha256",hex(java.security.MessageDigest.getInstance("SHA-256").digest(message))).put("hmacSha256",hex(digest)))
 }
 val rejected=JSONArray();val negatives=fixture.getJSONArray("negatives");for(i in 0 until negatives.length()){
  val v=negatives.getJSONObject(i);var failed=false;try{p.possession(v.getJSONObject("input"),key)}catch(_:FoundationSessionCandidateKeyPossessionV1.InvalidInput){failed=true};check(failed);rejected.put(v.getString("name"))
 }
 // The exact native decimal must be checked before any Double narrowing.
 var decimalRejected=0
 for(field in listOf("formatVersion","candidateCanonicalVersion"))for(value in listOf("1.0000000000000001","0.99999999999999999","1e2147483647","1e-2147483647")){
  val decimal=JSONObject(positives.getJSONObject(0).getJSONObject("input").toString());decimal.put(field,BigDecimal(value));var failed=false;try{p.canonicalBytes(decimal)}catch(_:FoundationSessionCandidateKeyPossessionV1.InvalidInput){failed=true};check(failed);decimalRejected++
 }
 val one=JSONObject(positives.getJSONObject(0).getJSONObject("input").toString());one.put("formatVersion",BigDecimal("1.0000000000000000"));check(p.canonicalBytes(one).contentEquals(p.canonicalBytes(positives.getJSONObject(0).getJSONObject("input"))))
 val mutable=p.canonicalBytes(positives.getJSONObject(0).getJSONObject("input"));mutable.fill(0);check(p.canonicalBytes(positives.getJSONObject(0).getJSONObject("input"))[0].toInt()!=0)
 print(JSONObject().put("positives",results).put("rejected",rejected).put("decimalRejected",decimalRejected).put("comparePositions",32).put("maxMessageBytes",p.MAX_MESSAGE_BYTES).toString())
}`,
  );
  const classes = path.join(work, "android-classes");
  run(java, [
    "-cp",
    jars.join(":"),
    "org.jetbrains.kotlin.cli.jvm.K2JVMCompiler",
    "-no-stdlib",
    "-no-reflect",
    "-classpath",
    classpath,
    "-d",
    classes,
    native,
    source,
  ]);
  // Compile the production helper against the Android SDK API, separately from
  // the host org.json harness. This is not a full APK or Keystore runtime test.
  const sdk =
    process.env.ANDROID_HOME ?? path.join(homedir(), "Library/Android/sdk");
  const platforms = readdirSync(path.join(sdk, "platforms"))
    .filter((name) => /^android-\d+$/u.test(name))
    .sort((a, b) => Number(b.slice(8)) - Number(a.slice(8)));
  assert.ok(platforms.length > 0);
  const androidJar = path.join(sdk, "platforms", platforms[0], "android.jar");
  run(java, [
    "-cp",
    jars.join(":"),
    "org.jetbrains.kotlin.cli.jvm.K2JVMCompiler",
    "-no-stdlib",
    "-no-reflect",
    "-classpath",
    [jars[1], jars.at(-1), androidJar].join(":"),
    "-d",
    path.join(work, "android-sdk-classes"),
    native,
  ]);
  android = () =>
    JSON.parse(
      run(java, [
        "-cp",
        `${classes}:${classpath}`,
        "org.foundation.session.PossessionRunnerKt",
        path.join(
          ROOT,
          "packages/foundation-native-debug/test-cases/key-possession-v1.json",
        ),
      ]),
    );
  return android;
}
function iosHarness() {
  if (ios) return ios;
  const source = path.join(work, "candidate.mm");
  const native = path.join(ROOT, "apps/mobile/ios/Boilerplate");
  writeFileSync(
    source,
    String.raw`#import "FoundationSessionCandidateKeyPossessionV1.h"
static NSData *Unhex(NSString *s){NSMutableData *data=[NSMutableData new];for(NSUInteger i=0;i<s.length;i+=2){unsigned int x=0;[[NSScanner scannerWithString:[s substringWithRange:NSMakeRange(i,2)]]scanHexInt:&x];uint8_t b=(uint8_t)x;[data appendBytes:&b length:1];}return data;}
static NSString *Hex(NSData *data){NSMutableString *s=[NSMutableString new];const uint8_t *b=(const uint8_t *)data.bytes;for(NSUInteger i=0;i<data.length;i++)[s appendFormat:@"%02x",b[i]];return s;}
static NSString *SHA256Hex(NSData *data){uint8_t digest[CC_SHA256_DIGEST_LENGTH];CC_SHA256(data.bytes,(CC_LONG)data.length,digest);return Hex([NSData dataWithBytes:digest length:CC_SHA256_DIGEST_LENGTH]);}
int main(int argc,char **argv){@autoreleasepool{
 NSDictionary *fixture=[NSJSONSerialization JSONObjectWithData:[NSData dataWithContentsOfFile:@(argv[1])] options:NSJSONReadingMutableContainers error:nil];FCKP1Require(fixture!=nil);NSData *key=Unhex(fixture[@"publicSyntheticKeyHex"]);NSMutableArray *results=[NSMutableArray new],*rejected=[NSMutableArray new];
 for(NSDictionary *vector in fixture[@"positives"]){NSDictionary *target=vector[@"input"];NSData *before=[NSJSONSerialization dataWithJSONObject:target options:NSJSONWritingSortedKeys error:nil];NSData *message=FCKP1Canonical(target),*digest=FCKP1Possession(target,key);
  FCKP1Require([before isEqual:[NSJSONSerialization dataWithJSONObject:target options:NSJSONWritingSortedKeys error:nil]]&&FCKP1Matches(target,key,digest)&&FCKP1Equal32(digest,[digest copy]));
  for(NSUInteger i=0;i<32;i++){NSMutableData *wrong=[digest mutableCopy];((uint8_t *)wrong.mutableBytes)[i]^=1;FCKP1Require(!FCKP1Equal32(digest,wrong)&&!FCKP1Matches(target,key,wrong));}
  FCKP1Require(!FCKP1Equal32(digest,[NSMutableData dataWithLength:31])&&!FCKP1Equal32([NSMutableData dataWithLength:33],digest)&&!FCKP1Matches(target,key,[NSMutableData dataWithLength:31])&&!FCKP1Matches(target,key,[NSMutableData dataWithLength:33]));
  [results addObject:@{@"name":vector[@"name"],@"bytes":@(message.length),@"canonicalHex":Hex(message),@"sha256":SHA256Hex(message),@"hmacSha256":Hex(digest)}];
 }
 for(NSDictionary *vector in fixture[@"negatives"]){
  // Build exact malformed native NSStrings after Foundation reads a safe fixture.
  if([vector[@"name"]hasPrefix:@"surrogate-"]){NSString *field=[vector[@"name"]substringFromIndex:10];unichar c=0xd800;NSString *bad=[NSString stringWithCharacters:&c length:1];FCKP1Require(bad.length==1&&[bad characterAtIndex:0]==c);vector[@"input"][field]=bad;}
  BOOL failed=NO;@try{FCKP1Possession(vector[@"input"],key);}@catch(NSException *e){FCKP1Require([e.name isEqual:@"FoundationSessionCandidateKeyPossessionV1"]&&[e.reason isEqual:@"E_INVALID_REQUEST"]);failed=YES;}FCKP1Require(failed);[rejected addObject:vector[@"name"]];}
 NSUInteger decimalRejected=0;
 for(NSString *field in @[@"formatVersion",@"candidateCanonicalVersion"])for(NSString *value in @[@"1.0000000000000001",@"0.99999999999999999",@"1e127",@"1e-127"]){NSMutableDictionary *decimal=[fixture[@"positives"][0][@"input"]mutableCopy];decimal[field]=[NSDecimalNumber decimalNumberWithString:value];BOOL failed=NO;@try{FCKP1Canonical(decimal);}@catch(NSException *e){failed=[e.name isEqual:@"FoundationSessionCandidateKeyPossessionV1"]&&[e.reason isEqual:@"E_INVALID_REQUEST"];}FCKP1Require(failed);decimalRejected++;}
 NSMutableDictionary *one=[fixture[@"positives"][0][@"input"]mutableCopy];one[@"formatVersion"]=[NSDecimalNumber decimalNumberWithString:@"1.0000000000000000"];FCKP1Require([FCKP1Canonical(one)isEqual:FCKP1Canonical(fixture[@"positives"][0][@"input"])]);
 NSUInteger badKeys=0;for(NSNumber *length in @[@31,@33]){BOOL rejected=NO;@try{FCKP1Possession(fixture[@"positives"][0][@"input"],[NSMutableData dataWithLength:length.unsignedIntegerValue]);}@catch(NSException *e){rejected=[e.name isEqual:@"FoundationSessionCandidateKeyPossessionV1"]&&[e.reason isEqual:@"E_INVALID_REQUEST"];}FCKP1Require(rejected);badKeys++;}
 NSDictionary *report=@{@"positives":results,@"rejected":rejected,@"decimalRejected":@(decimalRejected),@"comparePositions":@32,@"maxMessageBytes":@(FCKP1MaxMessageBytes),@"invalidKeysRejected":@(badKeys)};NSData *out=[NSJSONSerialization dataWithJSONObject:report options:0 error:nil];fwrite(out.bytes,1,out.length,stdout);return 0;
}}
`,
  );
  const binary = path.join(work, "ios-candidate");
  run("xcrun", [
    "clang++",
    "-std=c++20",
    "-fobjc-arc",
    "-framework",
    "Foundation",
    "-I",
    native,
    source,
    "-o",
    binary,
  ]);
  const sdk = run("xcrun", ["--sdk", "iphonesimulator", "--show-sdk-path"]);
  run("xcrun", [
    "clang++",
    "-std=c++20",
    "-fobjc-arc",
    "-fmodules",
    "-target",
    "arm64-apple-ios15.1-simulator",
    "-isysroot",
    sdk,
    "-I",
    native,
    "-c",
    source,
    "-o",
    path.join(work, "ios-candidate-sdk.o"),
  ]);
  const nativeInput = structuredClone(fixture);
  for (const field of ["appId", "installation"]) {
    nativeInput.negatives.find((v) => v.name === `surrogate-${field}`).input[
      field
    ] = "NATIVE_SURROGATE_SENTINEL";
  }
  const fixtureFile = path.join(work, "ios-fixture.json");
  writeFileSync(fixtureFile, JSON.stringify(nativeInput));
  ios = () => JSON.parse(run(binary, [fixtureFile]));
  return ios;
}
function verify(actual) {
  assert.equal(fixture.positives.length, 17);
  assert.equal(fixture.negatives.length, 81);
  assert.equal(actual.maxMessageBytes, 906);
  assert.equal(actual.decimalRejected, 8);
  assert.equal(actual.comparePositions, 32);
  assert.equal(actual.positives.length, fixture.positives.length);
  assert.deepEqual(
    actual.rejected,
    fixture.negatives.map((v) => v.name),
  );
  for (let i = 0; i < fixture.positives.length; i++) {
    const vector = fixture.positives[i];
    assert.deepEqual(actual.positives[i], {
      name: vector.name,
      ...vector.expected,
    });
  }
}
test(
  "actual possession-v1 Kotlin canonical/JCE HMAC + fixed32 comparison match all golden/negative cases; Android SDK compiles",
  { skip: !enabled },
  () => verify(androidHarness()()),
);
test(
  "actual possession-v1 Objective-C++ canonical/CommonCrypto HMAC + fixed32 comparison match all cases; iOS SDK compiles",
  { skip: !enabled || process.platform !== "darwin" },
  () => {
    const actual = iosHarness()();
    verify(actual);
    assert.equal(actual.invalidKeysRejected, 2);
  },
);
