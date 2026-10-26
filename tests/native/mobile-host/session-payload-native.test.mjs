/** Compiles the actual complete retained payload codecs. Pure JSON only; no
 * Session/React/persistence/native key/provider wiring or device claim. */
import test, { after } from "node:test";
import { createHash } from "node:crypto";
import assert from "node:assert/strict";
import {
  mkdtempSync,
  readFileSync,
  readdirSync,
  writeFileSync,
  rmSync,
} from "node:fs";
import { spawnSync } from "../../../packages/foundation-native-session/tests/native-port-process.mjs";
import { homedir, tmpdir } from "node:os";
import path from "node:path";

const ROOT = path.resolve(import.meta.dirname, "../../..");
const enabled = process.env.FOUNDATION_NATIVE_PAYLOAD_TESTS === "1";
const fixture = JSON.parse(
  readFileSync(
    new URL("./test-cases/session-payload-v3.json", import.meta.url),
    "utf8",
  ),
);
const java =
  process.env.FOUNDATION_NATIVE_TEST_JAVA ??
  "/opt/homebrew/opt/openjdk@17/libexec/openjdk.jdk/Contents/Home/bin/java";
const work = mkdtempSync(path.join(tmpdir(), "native-session-payload-"));
after(() => rmSync(work, { recursive: true, force: true }));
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
function androidHarness() {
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
  ].map((p) => jar(path.join(cache, p)));
  const json = jar(path.join(cache, "org.json/json/20180813"));
  assert.ok(jars.every(Boolean) && json);
  const source = path.join(
    ROOT,
    "packages/foundation-native-session/android/src/main/java/org/foundation/session",
  );
  const files = [
    "FoundationSessionPayloadCodecV3.kt",
    "FoundationSessionLifecyclePolicyV3.kt",
  ].map((p) => path.join(source, p));
  const runner = path.join(work, "PayloadRunner.kt");
  writeFileSync(
    runner,
    String.raw`package org.foundation.session
import org.json.JSONObject
import org.json.JSONArray
import java.io.File
import java.math.BigDecimal
fun main(args:Array<String>){val f=JSONObject(File(args[0]).readText());val results=JSONArray();val p=FoundationSessionPayloadCodecV3
for(i in 0 until f.getJSONArray("cases").length()){val c=f.getJSONArray("cases").getJSONObject(i);val v=c.getJSONObject("android");val before=v.toString();var accepted=false;var code="";var measured:JSONObject?=null;try{val sizes=p.validate(v,f.getString("appId"),f.getString("installation"));measured=JSONObject().put("base",sizes.base).put("lifecycle",sizes.lifecycle).put("debug",sizes.debug).put("network",sizes.network).put("receipts",sizes.receipts).put("whole",sizes.whole);val encoded=p.encode(v,f.getString("appId"),f.getString("installation"));val decoded=p.decode(encoded,f.getString("appId"),f.getString("installation"));check(p.encode(decoded,f.getString("appId"),f.getString("installation")).contentEquals(encoded));accepted=true}catch(e:FoundationSessionPayloadCodecV3.Rejected){code=e.code};check(v.toString()==before);results.put(JSONObject().put("name",c.getString("name")).put("accepted",accepted).put("code",code).put("sizes",measured?:JSONObject.NULL))};
val decimals=listOf("7.0000000000000001","9007199254740991.0000000000000000001");for(raw in decimals){val v=JSONObject(f.getJSONArray("cases").getJSONObject(0).getJSONObject("android").toString());v.getJSONObject("state").getJSONObject("fence").put("revision",BigDecimal(raw));var failed=false;try{p.validate(v,f.getString("appId"),f.getString("installation"))}catch(e:FoundationSessionPayloadCodecV3.Rejected){check(e.code=="E_INVALID_REQUEST");failed=true};check(failed)}
for(cp in listOf(0,31,127,133,159,8203,65279,0x4e2d,0x1f600)){val actual=Character.getType(cp)==Character.CONTROL.toInt()||Character.getType(cp)==Character.FORMAT.toInt();check(actual==(cp in listOf(0,31,127,133,159,8203,65279)))}
val rawCases=f.optJSONArray("rawCases")?:JSONArray();for(i in 0 until rawCases.length()){val c=rawCases.getJSONObject(i);var accepted=false;var code="";try{p.decode(java.util.Base64.getDecoder().decode(c.getString("androidRawBase64")),f.getString("appId"),f.getString("installation"));accepted=true}catch(e:FoundationSessionPayloadCodecV3.Rejected){code=e.code};results.put(JSONObject().put("name",c.getString("name")).put("accepted",accepted).put("code",code))};print(results.toString())}
`,
  );
  const cp = [jars[1], jars.at(-1), json].join(":");
  const classes = path.join(work, "kclasses");
  const compiler = [
    "-cp",
    jars.join(":"),
    "org.jetbrains.kotlin.cli.jvm.K2JVMCompiler",
    "-no-stdlib",
    "-no-reflect",
  ];
  run(java, [...compiler, "-classpath", cp, "-d", classes, ...files, runner]);
  const sdk =
    process.env.ANDROID_HOME ?? path.join(homedir(), "Library/Android/sdk");
  const platform = readdirSync(path.join(sdk, "platforms"))
    .filter((x) => /^android-\d+$/.test(x))
    .sort((a, b) => Number(b.slice(8)) - Number(a.slice(8)))[0];
  run(java, [
    ...compiler,
    "-classpath",
    [
      jars[1],
      jars.at(-1),
      path.join(sdk, "platforms", platform, "android.jar"),
    ].join(":"),
    "-d",
    path.join(work, "sdkclasses"),
    ...files,
  ]);
  return (input) =>
    JSON.parse(
      run(java, [
        "-cp",
        `${classes}:${cp}`,
        "org.foundation.session.PayloadRunnerKt",
        input,
      ]),
    );
}
function iosHarness() {
  const source = path.join(ROOT, "packages/foundation-native-session/ios");
  const runner = path.join(work, "payload.mm");
  writeFileSync(
    runner,
    String.raw`#import "FoundationSessionPayloadCodecV3.h"
int main(int argc,char **argv){@autoreleasepool{NSDictionary *f=[NSJSONSerialization JSONObjectWithData:[NSData dataWithContentsOfFile:@(argv[1])] options:NSJSONReadingMutableContainers error:nil];FSC3Check(f!=nil);NSMutableArray *results=[NSMutableArray new];for(NSDictionary *c in f[@"cases"]){NSDictionary *v=c[@"ios"];NSData *before=FSC3JSON(v);BOOL accepted=NO;NSString *code=@"";NSDictionary *measured=nil;@try{measured=FSC3Validate(v,f[@"appId"],f[@"installation"]);NSData *encoded=FSC3Encode(v,f[@"appId"],f[@"installation"]);NSDictionary *decoded=FSC3Decode(encoded,f[@"appId"],f[@"installation"]);FSC3Check([encoded isEqual:FSC3Encode(decoded,f[@"appId"],f[@"installation"])]);accepted=YES;}@catch(NSException *e){FSC3Check([e.name isEqual:FSC3Error]);code=e.reason;}FSC3Check([before isEqual:FSC3JSON(v)]);[results addObject:@{@"name":c[@"name"],@"accepted":@(accepted),@"code":code,@"sizes":measured?:NSNull.null}];}for(NSString *raw in @[@"7.0000000000000001",@"9007199254740991.0000000000000000001"]){NSMutableDictionary *v=[NSJSONSerialization JSONObjectWithData:FSC3JSON(f[@"cases"][0][@"ios"]) options:NSJSONReadingMutableContainers error:nil];v[@"fence"][@"revision"]=[NSDecimalNumber decimalNumberWithString:raw];BOOL failed=NO;@try{FSC3Validate(v,f[@"appId"],f[@"installation"]);}@catch(NSException *e){FSC3Check([e.name isEqual:FSC3Error]&&[e.reason isEqual:@"E_INVALID_REQUEST"]);failed=YES;}FSC3Check(failed);}
for(NSNumber *point in @[@0,@31,@127,@133,@159,@8203,@65279,@0x4e2d,@0x1f600]){BOOL actual=[NSCharacterSet.controlCharacterSet longCharacterIsMember:point.unsignedIntValue];FSC3Check(actual==[@[@0,@31,@127,@133,@159,@8203,@65279]containsObject:point]);}
for(NSDictionary *c in f[@"rawCases"]){BOOL accepted=NO;NSString *code=@"";@try{NSData *raw=[[NSData alloc]initWithBase64EncodedString:c[@"iosRawBase64"] options:0];FSC3Decode(raw,f[@"appId"],f[@"installation"]);accepted=YES;}@catch(NSException *e){FSC3Check([e.name isEqual:FSC3Error]);code=e.reason;}[results addObject:@{@"name":c[@"name"],@"accepted":@(accepted),@"code":code}];}NSData *out=FSC3JSON(results);fwrite(out.bytes,1,out.length,stdout);return 0;}}
`,
  );
  const binary = path.join(work, "ios-payload");
  run("xcrun", [
    "clang++",
    "-std=c++20",
    "-fobjc-arc",
    "-framework",
    "Foundation",
    "-I",
    source,
    runner,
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
    source,
    "-c",
    runner,
    "-o",
    path.join(work, "ios-sdk.o"),
  ]);
  return (input) => JSON.parse(run(binary, [input]));
}
function verify(results, input, platform) {
  const expected = [...input.cases, ...input.rawCases];
  assert.equal(results.length, expected.length);
  for (let i = 0; i < results.length; i++) {
    assert.equal(results[i].name, expected[i].name);
    assert.equal(
      results[i].accepted,
      expected[i].accepted,
      JSON.stringify(results[i]),
    );
    for (const [key, n] of Object.entries(
      expected[i].expectedMetrics?.[platform] ?? {},
    ))
      assert.equal(results[i].sizes[key], n, `${expected[i].name}:${key}`);
    if (expected[i].code)
      assert.equal(results[i].code, expected[i].code, expected[i].name);
  }
}
function inputFixture() {
  const input = structuredClone(fixture);
  input.rawCases = [];
  const first = fixture.cases[0];
  const raw = (name, fn, accepted = false, code) => {
    const c = { name, accepted, code };
    for (const platform of ["android", "ios"]) {
      const original = JSON.stringify(first[platform]);
      const result = fn(original, platform);
      c[`${platform}RawBase64`] = Buffer.from(result).toString("base64");
    }
    input.rawCases.push(c);
  };
  raw("raw-valid-whitespace", (s) => " \n" + s + "\r\n", true);
  raw(
    "raw-exact-integral-scientific",
    (s) => s.replace('"revision":3', '"revision":30e-1'),
    true,
  );
  raw(
    "raw-integral-decimal",
    (s) => s.replace('"revision":3', '"revision":3.0000'),
    true,
  );
  raw("raw-numeric-tiny-fraction", (s) =>
    s.replace('"revision":3', '"revision":3.0000000000000001'),
  );
  raw("raw-fraction-beyond-nsdecimal-precision", (s) =>
    s.replace('"revision":3', '"revision":3.' + "0".repeat(100) + "1"),
  );
  raw("raw-numeric-over-safe", (s) =>
    s.replace('"revision":3', '"revision":9007199254740992'),
  );
  raw("raw-large-exponent", (s) =>
    s.replace('"revision":3', '"revision":1e999999'),
  );
  raw(
    "raw-zero-large-exponent",
    (s) => s.replace('"revision":3', '"revision":0e1000'),
    true,
  );
  raw("raw-duplicate-root-key", (s, p) =>
    s.replace("{", p === "android" ? '{"schema":3,' : '{"formatVersion":3,'),
  );
  raw("raw-escaped-duplicate-key", (s, p) =>
    s.replace(
      "{",
      p === "android" ? '{"sch\\u0065ma":3,' : '{"formatV\\u0065rsion":3,',
    ),
  );
  raw("raw-duplicate-nested-key", (s) =>
    s.replace('"bootId":"boot-a"', '"bootId":"boot-a","bootId":"boot-a"'),
  );
  raw("raw-trailing-second-value", (s) => s + "{}");
  raw("raw-trailing-comma", (s) => s.replace(/}$/, ",}"));
  raw("raw-unpaired-surrogate", (s) => s.replace("boot-a", "\\ud800"));
  raw("raw-leading-zero", (s) => s.replace('"revision":3', '"revision":03'));
  raw("raw-nan", (s) => s.replace('"revision":3', '"revision":NaN'));
  raw("raw-invalid-utf8", (s) =>
    Buffer.concat([Buffer.from([0xc0, 0xaf]), Buffer.from(s)]),
  );
  raw("raw-leading-bom", (s) =>
    Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(s)]),
  );
  raw(
    "raw-oversize-zero-write",
    (s) => " ".repeat(901121) + s,
    false,
    "E_IDENTITY_METADATA_CAPACITY",
  );
  // These are additional independent synthetic inputs; Root owns shared fixture.
  const modify = (name, base, fn, accepted = false, code) => {
    const c = { name, accepted, code };
    for (const platform of ["android", "ios"]) {
      c[platform] = structuredClone(base[platform]);
      fn(c[platform], platform);
    }
    input.cases.push(c);
  };
  modify("native-id-final-newline", first, (v, p) => {
    const state = p === "android" ? v.state : v;
    state.fence.bootId += "\n";
  });
  modify(
    "native-candidate-count-capacity",
    fixture.cases.find((c) => c.name === "authenticated-current"),
    (v, p) => {
      const state = p === "android" ? v.state : v;
      state.fence.generation = 10;
      v.lifecycle.candidates = Array.from({ length: 5 }, (_, i) => ({
        ticket: `ticket-${i}`,
        identity: {
          installation: fixture.installation,
          appId: fixture.appId,
          environment: "development",
          accountId: "a",
          generation: i,
        },
      }));
    },
    false,
    "E_IDENTITY_METADATA_CAPACITY",
  );
  modify(
    "native-shared-receipt-count-capacity",
    first,
    (v, p) => {
      const state =
        p === "android"
          ? v.state
          : {
              fence: v.fence,
              phase: v.phase,
              accountId: v.accountId,
              expiresAt: v.expiresAt,
              cleanupPending: false,
            };
      const entries = Array.from({ length: 257 }, (_, i) => ({
        requestHash: "0".repeat(64),
        receipt: {
          operationId: `op-${i}`,
          status: "committed",
          code: "OK",
          state: structuredClone(state),
          ticket: null,
        },
      }));
      if (p === "android") v.receipts = entries;
      else {
        v.receipts = Object.fromEntries(
          entries.map((e) => [e.receipt.operationId, e]),
        );
        v.order = entries.map((e) => e.receipt.operationId);
      }
    },
    false,
    "E_IDENTITY_METADATA_CAPACITY",
  );
  const hash = (s) => createHash("sha256").update(s).digest("hex");
  const tokenCase = { name: "maximum-escaped-tokens", accepted: true };
  for (const p of ["android", "ios"]) {
    const v = structuredClone(
      fixture.cases.find((c) => c.name === "authenticated-current")[p],
    );
    v.credentials.accessToken = '"\\'.repeat(8192);
    v.credentials.refreshToken = '\\"'.repeat(8192);
    tokenCase[p] = v;
  }
  input.cases.push(tokenCase);
  const makeMetric = (name, field, target, build) => {
    const c = { name, accepted: true, expectedMetrics: {} };
    for (const p of ["android", "ios"]) {
      const { v, slots } = build(p);
      const metric = () =>
        Buffer.byteLength(
          JSON.stringify(
            field === "receipts"
              ? {
                  receipts: v.receipts,
                  ...(p === "ios" ? { order: v.order } : {}),
                  lifecycleReceipts: v.lifecycleReceipts,
                }
              : v[field],
          ),
        );
      let difference = target - metric();
      assert.ok(difference >= 0, `${name} baseline ${difference}`);
      for (const slot of slots) {
        const n = Math.min(difference, slot.max - slot.get().length);
        if (n > 0) {
          slot.set(slot.get() + "a".repeat(n));
          difference -= n;
        }
        if (!difference) break;
      }
      assert.equal(difference, 0, `${name} capacity`);
      assert.equal(metric(), target);
      c[p] = v;
      c.expectedMetrics[p] = {
        [field === "debugHead"
          ? "debug"
          : field === "networkHead"
            ? "network"
            : field]: target,
      };
    }
    input.cases.push(c);
    return c;
  };
  const fresh = (p, g = 1000) => {
    const v = structuredClone(first[p]);
    const state = p === "android" ? v.state : v;
    state.fence.generation = g;
    v.lifecycle.producerClosedThrough = g - 1;
    for (const h of [v.debugHead, v.networkHead])
      h.environments.development.retiredThrough = -1;
    return v;
  };
  const debug = makeMetric(
    "debug-head-exact-384k",
    "debugHead",
    393216,
    (p) => {
      const v = fresh(p);
      const row = {
        identity: {
          installation: fixture.installation,
          appId: fixture.appId,
          environment: "development",
          accountId: null,
          generation: 1000,
        },
        status: "prepared",
        payload: { sessions: [] },
      };
      v.debugHead.live = [row];
      const slots = [];
      for (let i = 0; i < 26; i++) {
        const h = {
          link: "foundation-debug://session?url=",
          digest: "",
          expiresAt: 1,
        };
        h.digest = hash(h.link);
        row.payload.sessions.push({
          debugSessionId: `s-${i}`,
          moduleId: "module",
          namespace: `debug/s-${i}/module`,
          owner: { moduleId: "module", sessionId: `owner-${i}` },
          creatorRealmId: "realm-a",
          executionRealmId: null,
          stages: [],
          repairs: [],
          handoff: h,
        });
        slots.push({
          max: 16384,
          get: () => h.link,
          set: (x) => {
            h.link = x;
            h.digest = hash(x);
          },
        });
      }
      return { v, slots };
    },
  );
  const debugOver = {
    name: "debug-head-one-byte-over",
    accepted: false,
    code: "E_IDENTITY_METADATA_CAPACITY",
  };
  for (const p of ["android", "ios"]) {
    const v = structuredClone(debug[p]);
    const h = v.debugHead.live[0].payload.sessions.at(-1).handoff;
    h.link += "a";
    h.digest = hash(h.link);
    debugOver[p] = v;
  }
  input.cases.push(debugOver);
  const network = makeMetric(
    "network-head-exact-128k",
    "networkHead",
    131072,
    (p) => {
      const v = fresh(p),
        slots = [];
      v.networkHead.live = [];
      v.networkHead.legacy = [];
      for (let i = 0; i < 384; i++) {
        const ident = {
          installation: fixture.installation,
          appId: fixture.appId,
          environment: "development",
          accountId: "a",
          generation: i,
        };
        const row = { identity: ident, status: "completed", payload: {} };
        if (i < 256) v.networkHead.live.push(row);
        else {
          row.sourceVersion = 2;
          row.sourceDigest = "0".repeat(64);
          v.networkHead.legacy.push(row);
        }
        slots.push({
          max: 256,
          get: () => ident.accountId,
          set: (x) => (ident.accountId = x),
        });
      }
      return { v, slots };
    },
  );
  const networkOver = {
    name: "network-head-one-byte-over",
    accepted: false,
    code: "E_IDENTITY_METADATA_CAPACITY",
  };
  for (const p of ["android", "ios"]) {
    const v = structuredClone(network[p]);
    v.networkHead.legacy.at(-1).identity.accountId += "a";
    networkOver[p] = v;
  }
  input.cases.push(networkOver);
  const rs = makeMetric("receipts-exact-192k", "receipts", 196608, (p) => {
    const v = structuredClone(first[p]),
      slots = [];
    const entries = Array.from({ length: 256 }, (_, i) => {
      const state = {
        fence: {
          installation: fixture.installation,
          bootId: "b",
          realmId: "r",
          environment: "development",
          generation: 0,
          revision: 0,
        },
        phase: "anonymous",
        accountId: null,
        expiresAt: null,
        cleanupPending: false,
      };
      for (const key of ["bootId", "realmId"])
        slots.push({
          max: 256,
          get: () => state.fence[key],
          set: (x) => (state.fence[key] = x),
        });
      return {
        requestHash: "0".repeat(64),
        receipt: {
          operationId: `op-${i}`,
          status: "committed",
          code: "OK",
          state,
          ticket: null,
        },
      };
    });
    if (p === "android") v.receipts = entries;
    else {
      v.receipts = Object.fromEntries(
        entries.map((e) => [e.receipt.operationId, e]),
      );
      v.order = entries.map((e) => e.receipt.operationId);
    }
    return { v, slots };
  });
  const rsOver = {
    name: "receipts-one-byte-over",
    accepted: false,
    code: "E_IDENTITY_METADATA_CAPACITY",
  };
  for (const p of ["android", "ios"]) {
    const v = structuredClone(rs[p]);
    const row =
      p === "android" ? v.receipts.at(-1) : v.receipts[v.order.at(-1)];
    row.receipt.state.fence.realmId += "a";
    rsOver[p] = v;
  }
  input.cases.push(rsOver);
  modify(
    "valid-long-old-repair-target",
    fixture.cases.find((c) => c.name === "debug-owned-session-and-repair"),
    (v) => {
      const s = v.debugHead.live[0].payload.sessions[0];
      s.debugSessionId = "a".repeat(200);
      s.namespace = `debug/${s.debugSessionId}/${s.moduleId}`;
      s.repairs[0].target = `installed/${s.namespace}/` + "a".repeat(64);
    },
    true,
  );
  modify(
    "handoff-c1-with-correct-digest",
    fixture.cases.find((c) => c.name === "debug-owned-session-and-repair"),
    (v) => {
      const s = v.debugHead.live[0].payload.sessions[0];
      const link =
        "foundation-debug://session?url=https://synthetic.invalid/\u0085";
      s.handoff = { link, digest: hash(link), expiresAt: 1 };
    },
  );
  modify(
    "valid-unicode-handoff-retained",
    fixture.cases.find((c) => c.name === "debug-owned-session-and-repair"),
    (v) => {
      const s = v.debugHead.live[0].payload.sessions[0];
      const link =
        "foundation-debug://session?url=https://synthetic.invalid/中文";
      s.handoff = { link, digest: hash(link), expiresAt: 1 };
    },
    true,
  );
  modify(
    "handoff-cf-with-correct-digest",
    fixture.cases.find((c) => c.name === "debug-owned-session-and-repair"),
    (v) => {
      const s = v.debugHead.live[0].payload.sessions[0];
      const link =
        "foundation-debug://session?url=https://synthetic.invalid/\u200b";
      s.handoff = { link, digest: hash(link), expiresAt: 1 };
    },
  );
  modify(
    "handoff-stored-expiry-zero",
    fixture.cases.find((c) => c.name === "debug-owned-session-and-repair"),
    (v) => {
      const s = v.debugHead.live[0].payload.sessions[0];
      const link = "foundation-debug://session?url=https://synthetic.invalid/";
      s.handoff = { link, digest: hash(link), expiresAt: 0 };
    },
  );
  modify(
    "valid-supplementary-unicode-handoff",
    fixture.cases.find((c) => c.name === "debug-owned-session-and-repair"),
    (v) => {
      const s = v.debugHead.live[0].payload.sessions[0];
      const link =
        "foundation-debug://session?url=https://synthetic.invalid/😀";
      s.handoff = { link, digest: hash(link), expiresAt: 1 };
    },
    true,
  );
  const migrationSource = fixture.cases.find(
    (c) => c.name === "publishing-retained-migration",
  );
  const migrationOver = {
    name: "retained-migration-target-overbudget-unchanged",
    accepted: false,
    code: "E_IDENTITY_METADATA_CAPACITY",
  };
  for (const p of ["android", "ios"]) {
    const v = structuredClone(migrationSource[p]);
    v.debugHead = structuredClone(debugOver[p].debugHead);
    v.debugHead.environments = structuredClone(
      migrationSource[p].debugHead.environments,
    );
    v.debugHead.live[0].identity.generation =
      p === "android" ? v.state.fence.generation : v.fence.generation;
    const h = v.debugHead.live[0].payload.sessions.at(-1).handoff;
    h.link += "a".repeat(
      393217 - Buffer.byteLength(JSON.stringify(v.debugHead)),
    );
    h.digest = hash(h.link);
    migrationOver[p] = v;
  }
  input.cases.push(migrationOver);
  const migrationAt = {
    name: "retained-migration-target-at-budget",
    accepted: true,
    expectedMetrics: {},
  };
  for (const p of ["android", "ios"]) {
    const v = structuredClone(migrationOver[p]);
    const h = v.debugHead.live[0].payload.sessions.at(-1).handoff;
    h.link = h.link.slice(0, -1);
    h.digest = hash(h.link);
    migrationAt[p] = v;
    migrationAt.expectedMetrics[p] = { debug: 393216 };
  }
  input.cases.push(migrationAt);
  const file = path.join(work, "input.json");
  writeFileSync(file, JSON.stringify(input));
  return { input, file };
}
test(
  "actual Kotlin full codec + strict decode/shared/negative inputs; Android SDK compiles",
  { skip: !enabled },
  () => {
    const { input, file } = inputFixture();
    verify(androidHarness()(file), input, "android");
  },
);
test(
  "actual Objective-C++ full codec + strict decode/shared/negative inputs; iOS SDK compiles",
  { skip: !enabled },
  () => {
    const { input, file } = inputFixture();
    verify(iosHarness()(file), input, "ios");
  },
);
