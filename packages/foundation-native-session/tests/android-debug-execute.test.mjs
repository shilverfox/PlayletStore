/** Runs the exact production executeScript body and helpers with the real Current
 * policy, dynamic ResourceSessionScope and Debug reducers. The native ledger,
 * module lock and durable publisher are explicit fixture ports, not OS authority
 * or encrypted-WAL qualification. No bridge or evaluator is replaced in product. */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
const root = path.resolve(import.meta.dirname, "../../..");
const enabled = process.env.FOUNDATION_NATIVE_BUSINESS_V3_TESTS === "1";
function jar(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isFile() && p.endsWith(".jar")) return p;
    if (e.isDirectory()) {
      const v = jar(p);
      if (v) return v;
    }
  }
}
function run(bin, args) {
  const r = spawnSync(bin, args, {
    cwd: root,
    encoding: "utf8",
    timeout: 120000,
    maxBuffer: 8e6,
  });
  assert.equal(r.status, 0, r.stdout + r.stderr + String(r.error ?? ""));
  return r.stdout;
}
test(
  "actual execute body: durable first marker, same-scope validated no-op, fresh rejection and once-only evaluation",
  { skip: !enabled },
  () => {
    const work = fs.mkdtempSync(
      path.join(os.tmpdir(), "debug-execute-native-"),
    );
    try {
      const source = fs.readFileSync(
        path.join(
          root,
          "packages/foundation-native-session/android/src/main/java/org/foundation/session/FoundationSessionDebugDomainV3.kt",
        ),
        "utf8",
      );
      function slice(a, b) {
        const start = source.indexOf(a),
          end = source.indexOf(b, start);
        assert.ok(start >= 0 && end > start, a);
        return source.slice(start, end);
      }
      const methods =
        slice("  private fun copy(", "  private fun rows(") +
        slice("  private fun head(", "  private fun command(") +
        slice("  private val executedScripts", "  /** Both enqueue");
      const fixture = `package org.foundation.session\nimport org.foundation.storage.*\nimport org.json.*\nclass ExecuteBoundary(private val authority: CurrentPort, private val runtime: ModulePort) { private val domain="debug"\n${methods}\n}\n`;
      const write = (n, s) => {
        const p = path.join(work, n);
        fs.writeFileSync(p, s);
        return p;
      };
      const boundary = write("ExecuteBoundary.kt", fixture);
      const port = write(
        "Ports.kt",
        String.raw`package org.foundation.session
import org.foundation.storage.*
import org.json.*
import java.io.File
object FoundationSessionHost { fun configuration()=Configuration();class Configuration { val internalHost=true } }
class ModulePort {
 var held=false
 fun <T> withModuleAccess(token:String?,work:(()->Unit)->T):T { check(token==null);check(!held);held=true;try{return work { check(held) }}finally{held=false} }
}
fun identityJson(f:JSONObject)=JSONObject().put("installation",f.get("installation")).put("appId","com.boilerplate").put("environment",f.get("environment")).put("accountId",JSONObject.NULL).put("generation",f.get("generation"))
class CurrentPort(val value:JSONObject,val lock:File) {
 var held=false;var calls=0;var reads=0;var commitCalls=0;var durableWrites=0;var failWrite=false;var allowModule=true;var callerAllowed=true
 private val policy=FoundationSessionLifecyclePolicyV3("com.boilerplate","installation-a",JSONObject().put("lifecycleBytes",65536))
 fun context():JSONObject { val s=value.getJSONObject("state");val f=s.getJSONObject("fence");val life=value.getJSONObject("lifecycle");return JSONObject().put("kind","current").put("identity",identityJson(f).put("accountId",s.get("accountId"))).put("fence",JSONObject(f.toString())).put("ticket",JSONObject.NULL).put("producerClosedThrough",life.get("producerClosedThrough")).put("enrollment",life.getJSONObject("enrollment").get("debug")).put("retainedPins",JSONArray().put(identityJson(f))).put("admittedAt",System.currentTimeMillis()) }
 fun <T> withCurrent(target:ResourceIdentityV3,fence:ResourceFenceV3,work:(ResourceSessionScopeV3)->T):T {
  check(!held);calls++
  java.io.RandomAccessFile(lock,"rw").channel.use { c -> c.lock().use {
   held=true
   try {
    val f=JSONObject().put("installation",fence.installation).put("bootId",fence.bootId).put("realmId",fence.realmId).put("environment",fence.environment).put("generation",fence.generation).put("revision",fence.revision)
    val id=JSONObject().put("installation",target.installation).put("appId",target.appId).put("environment",target.environment).put("accountId",target.accountId?:JSONObject.NULL).put("generation",target.generation)
    policy.current(JSONObject().put("protocolVersion",3).put("identity",id).put("fence",f),value.getJSONObject("state"),System.currentTimeMillis(),value.getJSONObject("lifecycle"),value.optJSONObject("pending"))
    val life=value.getJSONObject("lifecycle");val all=life.getJSONObject("enrollment");val enrollments=all.keys().asSequence().associateWith { val e=all.getJSONObject(it);ResourceEnrollmentV3(e.getString("coverageId"),e.getString("environment"),e.getLong("startGeneration")) }
    return ResourceSessionScopeV3.runAuthorized(ResourceAuthorizationKindV3.CURRENT,target,fence,null,life.getLong("producerClosedThrough"),enrollments,authorizeModule={check(allowModule&&it=="debug-controller"){"E_MODULE_RETIRED"}},leaseMinter={error("unused lease")},publication=object:ResourceSessionPublicationV3 {
     override fun recordEnrollment(domain:String,durableHeadJSON:String):Unit=error("unused enrollment")
     override fun recordAdmission(domain:String,durableHeadJSON:String):Unit=error("unused admission")
     override fun recordCleanupConfirmation(domain:String,durableHeadJSON:String,basis:String):Unit=error("unused cleanup")
     override fun cachedCleanupConfirmation(domain:String):ResourceNativeConfirmationV3?=error("unused cleanup")
     override fun readEmbeddedDomainHead(domain:String):String { check(held&&domain=="debug");reads++;return value.getJSONObject("debugHead").toString() }
     override fun applyEmbeddedDomainCommand(domain:String,commandJSON:String):String { check(held&&domain=="debug");commitCalls++;val before=value.getJSONObject("debugHead");val next=FoundationSessionEmbeddedDomainReducerV3.apply(before,JSONObject(commandJSON),context());if(FoundationDebugIdentityRegistry.canonical(before)!=FoundationDebugIdentityRegistry.canonical(next)){check(!failWrite){"E_FIXTURE_DURABILITY"};value.put("debugHead",next);durableWrites++};return next.toString() }
    },retainedPins=listOf(target),work=work)
   } finally { held=false }
  } }
 }
}
fun main(args:Array<String>) {
 val template=JSONObject(File(args[0]).readText()).getJSONArray("cases").getJSONObject(0).getJSONObject("android")
 fun fixture():Triple<CurrentPort,ModulePort,ExecuteBoundary> {
  val value=JSONObject(template.toString());val port=CurrentPort(value,File(args[1],"port.lock"));val f=value.getJSONObject("state").getJSONObject("fence");val id=identityJson(f)
  val session=JSONObject().put("debugSessionId","debug-a").put("moduleId","module-a").put("namespace","debug/debug-a/module-a").put("owner",JSONObject().put("moduleId","debug-controller").put("sessionId","controller-a")).put("creatorRealmId",f.get("realmId")).put("executionRealmId",JSONObject.NULL).put("stages",JSONArray()).put("repairs",JSONArray()).put("handoff",JSONObject.NULL)
  value.getJSONObject("debugHead").getJSONArray("live").put(JSONObject().put("identity",id).put("status","prepared").put("payload",JSONObject().put("sessions",JSONArray().put(session))))
  val runtime=ModulePort();return Triple(port,runtime,ExecuteBoundary(port,runtime))
 }
 fun request(p:CurrentPort,path:String="index.bundle"):JSONObject=JSONObject().put("protocolVersion",3).put("identity",identityJson(p.value.getJSONObject("state").getJSONObject("fence")).put("accountId",p.value.getJSONObject("state").get("accountId"))).put("fence",JSONObject(p.value.getJSONObject("state").getJSONObject("fence").toString())).put("debugSessionId","debug-a").put("moduleId","module-a").put("namespace","debug/debug-a/module-a").put("artifactId","sha256:"+"a".repeat(64)).put("relativePath",path)
 fun session(p:CurrentPort)=p.value.getJSONObject("debugHead").getJSONArray("live").getJSONObject(0).getJSONObject("payload").getJSONArray("sessions").getJSONObject(0)
 var evaluated=0;var cases=0
 fun invoke(p:CurrentPort,m:ModulePort,d:ExecuteBoundary,r:JSONObject=request(p),change:()->Unit={}):Int = d.executeScript(r,{check(p.callerAllowed){"E_DEBUG_CALLER_REALM"};check(p.held||!m.held)}) { path,held -> check(path.endsWith(".bundle"));held();change();{check(!p.held&&!m.held);check(session(p).getString("executionRealmId")==r.getJSONObject("fence").getString("realmId"));evaluated++;evaluated} }
 fun rejected(code:String,work:()->Unit){val n=evaluated;val e=runCatching(work).exceptionOrNull();check(e!=null && (e.message==code || e is FoundationSessionLifecyclePolicyV3.Rejected&&e.code==code)){"expected $code got $e"};check(evaluated==n);cases++}
 run { val(p,m,d)=fixture();p.failWrite=true;rejected("E_FIXTURE_DURABILITY"){invoke(p,m,d)};check(p.commitCalls==1&&p.durableWrites==0&&session(p).isNull("executionRealmId"));p.failWrite=false;invoke(p,m,d);check(p.commitCalls==2&&p.durableWrites==1&&session(p).getString("executionRealmId")=="realm-a");cases++ }
 run { val(p,m,d)=fixture();invoke(p,m,d);val before=p.value.getJSONObject("debugHead").toString();invoke(p,m,d,request(p,"chunk.bundle"));check(p.commitCalls==1&&p.durableWrites==1&&p.calls==6&&p.reads==6&&p.value.getJSONObject("debugHead").toString()==before);cases++;rejected("E_DEBUG_SCRIPT_CONSUMED"){invoke(p,m,d)} }
 run { val(p,m,d)=fixture();invoke(p,m,d);p.allowModule=false;rejected("E_MODULE_RETIRED"){invoke(p,m,d,request(p,"chunk.bundle"))};check(p.commitCalls==1) }
 run { val(p,m,d)=fixture();invoke(p,m,d);rejected("E_RESOURCE_RETIRED"){invoke(p,m,d,request(p,"chunk.bundle")){p.value.getJSONObject("debugHead").getJSONObject("environments").getJSONObject("development").put("retiredThrough",0)}};check(p.commitCalls==1) }
 run { val(p,m,d)=fixture();invoke(p,m,d);rejected("E_STALE_FENCE"){invoke(p,m,d,request(p,"chunk.bundle")){p.value.getJSONObject("state").getJSONObject("fence").put("revision",99)}};check(p.commitCalls==1) }
 run { val(p,m,d)=fixture();p.value.getJSONObject("state").put("phase","authenticated").put("accountId","account-a").put("expiresAt",System.currentTimeMillis()+3600000);p.value.getJSONObject("debugHead").getJSONArray("live").getJSONObject(0).getJSONObject("identity").put("accountId","account-a");invoke(p,m,d);rejected("E_STALE_FENCE"){invoke(p,m,d,request(p,"chunk.bundle")){p.value.getJSONObject("state").put("expiresAt",1)}};check(p.commitCalls==1) }
 run { val(p,m,d)=fixture();invoke(p,m,d);val other=JSONObject(session(p).toString()).put("debugSessionId","other").put("moduleId","module-b").put("namespace","debug/other/module-b");p.value.getJSONObject("debugHead").getJSONArray("legacy").put(JSONObject().put("identity",JSONObject(identityJson(p.value.getJSONObject("state").getJSONObject("fence")).toString()).put("generation",1)).put("status","completed").put("payload",JSONObject().put("sessions",JSONArray().put(other))));rejected("E_RESTART_REQUIRED"){invoke(p,m,d,request(p,"chunk.bundle"))};check(p.commitCalls==1) }
 run { val(p,m,d)=fixture();session(p).put("executionRealmId","realm-other");rejected("E_DEBUG_OWNER"){invoke(p,m,d)};check(p.commitCalls==0) }
 run { val(p,m,d)=fixture();val r=request(p).put("debugSessionId","other").put("namespace","debug/other/module-a");rejected("E_DEBUG_OWNER"){invoke(p,m,d,r)};check(p.commitCalls==0) }
 run { val(p,m,d)=fixture();invoke(p,m,d);rejected("E_INVALID_REQUEST"){invoke(p,m,d,request(p,"chunk.bundle")){p.value.getJSONObject("lifecycle").put("producerClosedThrough",0)}} }
 run { val(p,m,d)=fixture();invoke(p,m,d);rejected("E_DEBUG_CALLER_REALM"){invoke(p,m,d,request(p,"chunk.bundle")){p.callerAllowed=false}};check(p.commitCalls==1) }
 println(JSONObject().put("cases",cases).put("actualExecuteBody",true).put("realCurrentPolicy",true).put("osAuthorityQualified",false).put("counterSemantics","commitCalls count publisher entry; durableWrites only changed reducer output").toString())
}
`,
      );
      const cache = path.join(
        os.homedir(),
        ".gradle/caches/modules-2/files-2.1",
      );
      const jars = [
        "org.jetbrains.kotlin/kotlin-compiler-embeddable/2.1.20",
        "org.jetbrains.kotlin/kotlin-stdlib/2.1.20",
        "org.jetbrains.kotlin/kotlin-script-runtime/2.1.20",
        "org.jetbrains.kotlin/kotlin-reflect/1.6.10",
        "org.jetbrains.intellij.deps/trove4j/1.0.20181211",
        "org.jetbrains.kotlinx/kotlinx-coroutines-core-jvm/1.8.0",
        "org.jetbrains/annotations/13.0",
      ].map((x) => jar(path.join(cache, x)));
      const java = path.join(
        process.env.FOUNDATION_NATIVE_TEST_JDK ??
          "/opt/homebrew/opt/openjdk@17/libexec/openjdk.jdk/Contents/Home",
        "bin/java",
      );
      const classes = path.join(work, "classes");
      fs.mkdirSync(classes);
      const cp = [
        classes,
        jars[1],
        jars.at(-1),
        jar(path.join(cache, "org.json/json/20180813")),
      ].join(path.delimiter);
      const src = (pkg, name) =>
        path.join(
          root,
          `packages/foundation-native-${pkg}/android/src/main/java/org/foundation/${pkg === "session" ? "session" : pkg === "storage" ? "storage" : "http"}/${name}.kt`,
        );
      const sources = [
        ...[
          "FoundationDebugIdentityRegistry",
          "FoundationSessionDebugFilesV3",
          "FoundationSessionDebugCommandsV3",
          "FoundationSessionEmbeddedDomainReducerV3",
          "FoundationSessionLifecyclePolicyV3",
        ].map((x) => src("session", x)),
        ...["ResourceSessionAuthorityV3", "FoundationResourceJsonV3"].map((x) =>
          src("storage", x),
        ),
        src("http", "FoundationNetworkFenceGuard"),
      ];
      run(java, [
        "-cp",
        jars.join(path.delimiter),
        "org.jetbrains.kotlin.cli.jvm.K2JVMCompiler",
        "-no-stdlib",
        "-no-reflect",
        "-classpath",
        cp,
        "-d",
        classes,
        ...sources,
        boundary,
        port,
      ]);
      const observed = JSON.parse(
        run(java, [
          "-cp",
          cp,
          "org.foundation.session.PortsKt",
          path.join(
            root,
            "tests/native/mobile-host/test-cases/session-payload-v3.json",
          ),
          work,
        ]),
      );
      assert.equal(observed.actualExecuteBody, true);
      assert.equal(observed.realCurrentPolicy, true);
      assert.equal(observed.osAuthorityQualified, false);
      assert.equal(observed.cases, 13);
      console.info("native-execute-fixture", JSON.stringify(observed));
    } finally {
      fs.rmSync(work, { recursive: true, force: true });
    }
  },
);

test(
  "actual Attach quote preserves UTF8 rejection and canonical bytes against retained original",
  { skip: !enabled },
  () => {
    const work = fs.mkdtempSync(path.join(os.tmpdir(), "attach-quote-native-"));
    try {
      const source = fs.readFileSync(
        path.join(
          root,
          "packages/foundation-native-session/android/src/main/java/org/foundation/session/FoundationSessionAttachV3.kt",
        ),
        "utf8",
      );
      const start = source.indexOf("  private fun quote("),
        end = source.indexOf("  private fun bytes(", start);
      assert.ok(start >= 0 && end > start);
      const actual = source.slice(start, end);
      // Independent original R20 canonical loop, not extracted from the candidate.
      const baselineCanonical = String.raw`  private fun canonical(v: Any?): String =
      when (v) {
        is JSONObject ->
            v.keys().asSequence().toList().sorted().joinToString(",", "{", "}") {
              quote(it) + ":" + canonical(v.get(it))
            }
        is JSONArray -> (0 until v.length()).joinToString(",", "[", "]") { canonical(v.get(it)) }
        is String -> quote(v)
        is Boolean -> v.toString()
        is Number -> uint(v, -1).toString()
        JSONObject.NULL,
        null -> "null"
        else -> error("Attach value")
      }

`;
      assert.equal(
        createHash("sha256").update(baselineCanonical).digest("hex"),
        "5780f422629922a4fe413856c670d29b96c65a788c2f460b931a45c71c3b5ef0",
      );
      const uint = source.slice(
        source.indexOf("  private fun uint("),
        source.indexOf("  private fun id("),
      );
      const retained = JSON.parse(
        fs.readFileSync(
          path.join(
            root,
            "packages/foundation-native-session/tests/fixtures/attach-quote-794fbf3.json",
          ),
          "utf8",
        ),
      );
      assert.equal(retained.schemaVersion, 1);
      assert.equal(
        retained.source.sha256,
        "d0fa3f3cd243bdecae044bfc2e745ea5a093a46ed5417880e172b525a683da40",
      );
      assert.equal(
        retained.quoteSHA256,
        "dbf29f134a85a77e2b29b53e38391aea553230bef0f5e1f09e4cf1ebfcedeb6f",
      );
      assert.equal(
        createHash("sha256").update(retained.quoteSource).digest("hex"),
        retained.quoteSHA256,
      );
      const baseline = retained.quoteSource;
      const code =
        `import org.json.*\nimport java.math.BigDecimal\nimport java.nio.charset.CodingErrorAction\nprivate const val MAX=9007199254740991L\nclass Baseline {${baseline}\n${baselineCanonical}\n${uint}\nfun q(s:String)=quote(s)\nfun c(v:Any?)=canonical(v)\n}\nclass Actual {${actual}\n${uint}\nfun q(s:String)=quote(s)\nfun c(v:Any?)=canonical(v)\n}\n` +
        String.raw`
class QuotingObject(private val events: MutableList<String>) : JSONObject() {
  override fun keys(): MutableIterator<String> {
    events.add("keys");
    return super.keys()
  };

  override fun get(key: String): Any {
    events.add("get:" + key);
    return super.get(key)
  }
}

class QuotingArray(private val events: MutableList<String>) : JSONArray() {
  override fun length(): Int {
    events.add("length");
    return super.length()
  };

  override fun get(index: Int): Any {
    events.add("array:" + index);
    return super.get(index)
  }
}

class QuotingNumber : Number() {
  var strings = 0;

  override fun toString(): String {
    strings++;
    return "1.00"
  };

  override fun toByte(): Byte = error("unexpected-number-conversion");

  override fun toShort(): Short = error("unexpected-number-conversion");

  override fun toInt(): Int = error("unexpected-number-conversion");

  override fun toLong(): Long = error("unexpected-number-conversion");

  override fun toFloat(): Float = error("unexpected-number-conversion");

  override fun toDouble(): Double = error("unexpected-number-conversion")
}

fun main(args: Array<String>) {
  val a = Baseline();
  val b = Actual();
  var cases = 0;
  var rejected = 0
  fun result(work: () -> String) =
      try {
        Triple(work(), "", 0)
      } catch (e: Exception) {
        Triple(
            null,
            e.javaClass.name,
            (e as? java.nio.charset.MalformedInputException)?.inputLength ?: 0)
      }
  val vectors =
      mutableListOf(
          "",
          "plain",
          "\"",
          "\\",
          "a\"b\\c",
          "中文é€",
          "\u2028\u2029",
          "\u0000\u001f",
          "\uD83D\uDE00")
  for (i in 0..255) vectors.add(i.toChar().toString())
  for (i in 0xd800..0xdfff) vectors.add("x" + i.toChar() + "y")
  for (i in 0..1023) vectors.add("x" + (0xd800 + i).toChar() + (0xdc00 + i).toChar() + "y")
  val random = java.util.Random(17201);
  repeat(1500) {
    vectors.add(String(CharArray(random.nextInt(32)) { random.nextInt(65536).toChar() }))
  }
  for (v in vectors) {
    val x = result { a.q(v) };
    check(x == result { b.q(v) });
    if (x.second != "") {
      check(x.second == java.nio.charset.MalformedInputException::class.java.name && x.third == 1);
      rejected++
    };
    cases++
  }
  var canonicalCases = 0
  for (v in vectors.take(256)) {
    val obj =
        JSONObject()
            .put("key\"\\", v)
            .put("counter", 1L)
            .put("nested", JSONArray().put(true).put(JSONObject.NULL).put(v));
    check(result { a.c(obj) } == result { b.c(obj) });
    canonicalCases++
  }
  for (v in
      listOf(
          "A".repeat(140 * 1024),
          java.util.Base64.getEncoder()
              .encodeToString(ByteArray(105 * 1024) { (it % 251).toByte() }))) {
    check(a.q(v) == b.q(v));
    check(a.c(JSONObject().put("cipher", v)) == b.c(JSONObject().put("cipher", v)))
  }

  val traceResults =
      (0..1).map { which ->
        val e = mutableListOf<String>();
        val obj = QuotingObject(e);
        val array = QuotingArray(e);
        array.put(1L).put("public");
        obj.put("z", array).put("a", true);
        e.clear();
        val text = if (which == 0) a.c(obj) else b.c(obj);
        text to e.toList()
      };
  check(traceResults[0] == traceResults[1]) {
    "Public access trace differs: " + traceResults.map { it.second }
  };
  check(traceResults[0].second.take(4) == listOf("keys", "get:a", "get:z", "length"));
  check(traceResults[0].second.filter { it.startsWith("array:") } == listOf("array:0", "array:1"))
  for (which in 0..1) {
    val events = mutableListOf<String>();
    val bad = QuotingObject(events).put(0xd800.toChar().toString(), 1L);
    events.clear();
    val observed = result { if (which == 0) a.c(bad) else b.c(bad) };
    check(
        observed.second == java.nio.charset.MalformedInputException::class.java.name &&
            observed.third == 1);
    check(events == listOf("keys"));
    val n = QuotingNumber();
    check((if (which == 0) a.c(n) else b.c(n)) == "1");
    check(n.strings == 1)
  }
  val publicCases = JSONObject(java.io.File(args[0]).readText()).getJSONArray("cases");
  var payloadCases = 0
  fun exactPayload(obj: JSONObject) {
    val x = a.c(obj);
    val y = b.c(obj);
    check(x == y);
    check(x.toByteArray(Charsets.UTF_8).contentEquals(y.toByteArray(Charsets.UTF_8)));
    payloadCases++
  }
  for (index in 0 until publicCases.length()) {
    val item = publicCases.getJSONObject(index);
    if (item.getBoolean("accepted") && payloadCases < 3) exactPayload(item.getJSONObject("android"))
  }
  val nested =
      JSONObject()
          .put("schema", 3L)
          .put(
              "state",
              JSONObject()
                  .put(
                      "identity",
                      JSONObject()
                          .put("installation", "public-installation")
                          .put("environment", "development")
                          .put("generation", 7L))
                  .put("fence", JSONObject().put("revision", 31L)))
          .put("receipts", JSONArray());
  repeat(32) { i ->
    nested
        .getJSONArray("receipts")
        .put(
            JSONObject()
                .put("sequence", i)
                .put("retained", i % 2 == 0)
                .put("data", JSONArray().put(i.toLong()).put(JSONObject.NULL).put("public-" + i)))
  };
  exactPayload(nested);
  check(payloadCases == 4)
  println(
      JSONObject()
          .put("quoteCases", cases)
          .put("canonicalCases", canonicalCases)
          .put("malformedRejected", rejected)
          .put("largePublicFixtures", 2)
          .put("publicPayloadStructures", payloadCases)
          .put("accessOrderEqual", true)
          .put("customNumberToStringOnce", true)
          .put("outputUTF8BytesEqual", true)
          .toString())
}
`;
      const file = path.join(work, "Quote.kt");
      fs.writeFileSync(file, code);
      const cache = path.join(
        os.homedir(),
        ".gradle/caches/modules-2/files-2.1",
      );
      const jars = [
        "org.jetbrains.kotlin/kotlin-compiler-embeddable/2.1.20",
        "org.jetbrains.kotlin/kotlin-stdlib/2.1.20",
        "org.jetbrains.kotlin/kotlin-script-runtime/2.1.20",
        "org.jetbrains.kotlin/kotlin-reflect/1.6.10",
        "org.jetbrains.intellij.deps/trove4j/1.0.20181211",
        "org.jetbrains.kotlinx/kotlinx-coroutines-core-jvm/1.8.0",
        "org.jetbrains/annotations/13.0",
      ].map((x) => jar(path.join(cache, x)));
      const java = path.join(
        process.env.FOUNDATION_NATIVE_TEST_JDK ??
          "/opt/homebrew/opt/openjdk@17/libexec/openjdk.jdk/Contents/Home",
        "bin/java",
      );
      const classes = path.join(work, "classes");
      fs.mkdirSync(classes);
      const cp = [
        classes,
        jars[1],
        jars.at(-1),
        jar(path.join(cache, "org.json/json/20180813")),
      ].join(path.delimiter);
      run(java, [
        "-cp",
        jars.join(path.delimiter),
        "org.jetbrains.kotlin.cli.jvm.K2JVMCompiler",
        "-no-stdlib",
        "-no-reflect",
        "-classpath",
        cp,
        "-d",
        classes,
        file,
      ]);
      const observed = JSON.parse(
        run(java, [
          "-cp",
          cp,
          "QuoteKt",
          path.join(
            root,
            "tests/native/mobile-host/test-cases/session-payload-v3.json",
          ),
        ]),
      );
      console.info("attach-quote-fixture", JSON.stringify(observed));
      assert.deepEqual(observed, {
        quoteCases: 4837,
        canonicalCases: 256,
        malformedRejected: 2565,
        largePublicFixtures: 2,
        publicPayloadStructures: 4,
        accessOrderEqual: true,
        customNumberToStringOnce: true,
        outputUTF8BytesEqual: true,
      });
    } finally {
      fs.rmSync(work, { recursive: true, force: true });
    }
  },
);

test(
  "typed NativeV3 entry and actual frozen lookup component never initialize an owner or bypass a rejected domain",
  { skip: !enabled },
  () => {
    const work = fs.mkdtempSync(path.join(os.tmpdir(), "debug-entry-native-"));
    try {
      const session = path.join(
        root,
        "packages/foundation-native-session/android/src/main/java/org/foundation/session",
      );
      const hostSource = fs.readFileSync(
        path.join(session, "SessionHostConfiguration.kt"),
        "utf8",
      );
      const start = hostSource.indexOf(
          "  @Synchronized\n  internal fun existingDomainOwner(",
        ),
        end = hostSource.indexOf("  /** Native composition only;", start);
      assert.ok(start >= 0 && end > start);
      const getter = hostSource.slice(start, end);
      const packageSource = fs.readFileSync(
        path.join(session, "FoundationSessionPackage.kt"),
        "utf8",
      );
      const callerStart = packageSource.indexOf(
          "  internal fun checkDebugCallerFenceV3(",
        ),
        callerEnd = packageSource.indexOf("  private fun clone(", callerStart);
      assert.ok(callerStart >= 0 && callerEnd > callerStart);
      const caller = packageSource.slice(callerStart, callerEnd);
      const write = (name, text) => {
        const file = path.join(work, name);
        fs.writeFileSync(file, text);
        return file;
      };
      const context = write(
        "Context.kt",
        String.raw`package android.content
open class Context(val packageName:String="com.boilerplate") { val applicationContext get()=this }
`,
      );
      const react = write(
        "React.kt",
        String.raw`package com.facebook.react.bridge
class ReactApplicationContext(name:String="com.boilerplate"):android.content.Context(name) {
 var module:org.foundation.session.FoundationSessionModule?=org.foundation.session.FoundationSessionModule()
 fun <T> getNativeModule(type:Class<T>):T?=module?.let { if(type.isInstance(it))type.cast(it) else null }
}
`,
      );
      const ports = write(
        "EntryPorts.kt",
        `package org.foundation.session\nimport android.content.Context\nimport org.foundation.storage.*\nimport org.json.JSONObject\nobject FoundationSessionHost {\n data class Configuration(val applicationId:String="com.boilerplate",val candidateKeyProviderEnabled:Boolean=true)\n var configured=Configuration()\n fun configuration()=configured\n var factoryCalls=0\n private var frozenDomainOwners:List<ResourceDomainOwnerV3>?=null\n fun installFixture(enabled:Boolean,owners:List<ResourceDomainOwnerV3>?){configured=Configuration(candidateKeyProviderEnabled=enabled);frozenDomainOwners=owners;factoryCalls=0}\n fun domainOwner(context:Context,domain:String):ResourceDomainOwnerV3{factoryCalls++;error("E_FIXTURE_FACTORY_CALLED")}\n fun domainOwners(context:Context):List<ResourceDomainOwnerV3>{factoryCalls++;error("E_FIXTURE_FACTORY_CALLED")}\n${getter}\n}\nclass FoundationSessionModule { var closed=false;var attachedBoot:String?="boot-a";var realm="realm-a"\n${caller}\n}\n` +
          String.raw`
// These ports never grant Current. Real Domain/Current positives stay in the
// first test above; a domain rejection here proves entry delegation is not swallowed.
object FoundationSessionDebugGateway {var selectors=0;fun usesV3(context:Context):Boolean{selectors++;error("E_FIXTURE_GENERIC_SELECTOR")}}
open class OtherOwner(override val domain:String="debug"):ResourceDomainOwnerV3 {
 override fun inspectHead(installation:String):String?=error("unused inspect")
 override fun enrollCurrent(identity:ResourceIdentityV3,fence:ResourceFenceV3):Unit=error("unused enroll")
 override fun admitCandidate(identity:ResourceIdentityV3,currentFence:ResourceFenceV3,transitionTicket:String):Unit=error("unused admit")
 override fun closeAndConfirm(previousIdentity:ResourceIdentityV3,currentFence:ResourceFenceV3,cleanupTicket:String):Unit=error("unused cleanup")
}
class FoundationSessionDebugDomainV3:OtherOwner() {
 var entries=0;var rejection="E_FIXTURE_DOMAIN_HANDOFF"
 fun lifecycle(operation:String,request:JSONObject):JSONObject=error("unused lifecycle")
 fun moduleFile(request:JSONObject,check:()->Unit):Any?=error("unused module file")
 fun receiveTransfer(request:JSONObject,check:()->Unit):JSONObject=error("unused transfer")
 fun <T> executeScript(request:JSONObject,check:()->Unit,prepare:(String,()->Unit)->(()->T)):T {entries++;check();error(rejection)}
}
fun main(){
 val context=com.facebook.react.bridge.ReactApplicationContext();val owner=FoundationSessionDebugDomainV3()
 val request=JSONObject().put("fence",JSONObject().put("installation","installation-a").put("bootId","boot-a").put("realmId","realm-a").put("environment","development").put("generation",0).put("revision",3))
 var prepares=0;var evaluations=0;var cases=0
 fun invoke(ctx:Context=context):Boolean=FoundationSessionDebugNativeV3.executeScript(ctx,request){_,_->prepares++;{evaluations++;true}}
 fun rejected(code:String,ctx:Context=context){val before=owner.entries;val error=runCatching{invoke(ctx)}.exceptionOrNull();check(error?.message==code){"expected $code got $error"};check(FoundationSessionHost.factoryCalls==0&&prepares==0&&evaluations==0&&FoundationSessionDebugGateway.selectors==0);cases++}
 FoundationSessionHost.installFixture(false,null);rejected("E_DEBUG_V3_REQUIRED");check(owner.entries==0)
 FoundationSessionHost.installFixture(true,null);rejected("E_DEBUG_OWNER_CONFIGURATION");check(owner.entries==0)
 // Direct getter missing/wrong-app checks exercise its actual production body.
 check(runCatching{FoundationSessionHost.existingDomainOwner(context,"debug")}.exceptionOrNull()?.message=="E_DEBUG_OWNER_CONFIGURATION");check(FoundationSessionHost.factoryCalls==0);cases++
 FoundationSessionHost.installFixture(true,listOf(owner));check(FoundationSessionHost.existingDomainOwner(context,"debug")===owner&&FoundationSessionHost.factoryCalls==0);cases++
 rejected("E_LIFECYCLE_OWNERS_INVALID",com.facebook.react.bridge.ReactApplicationContext("wrong.app"));check(owner.entries==0)
 context.module=null;rejected("E_DEBUG_CALLER_REALM");check(owner.entries==0);context.module=FoundationSessionModule()
 context.module!!.realm="old-realm";rejected("E_DEBUG_CALLER_REALM");check(owner.entries==0);context.module!!.realm="realm-a"
 context.module!!.closed=true;rejected("E_DEBUG_CALLER_REALM");check(owner.entries==0);context.module!!.closed=false
 rejected("E_DEBUG_CALLER_REALM",Context());check(owner.entries==0)
 FoundationSessionHost.installFixture(true,listOf(OtherOwner()));rejected("E_DEBUG_OWNER_CONFIGURATION");check(owner.entries==0)
 FoundationSessionHost.installFixture(true,listOf(owner));rejected("E_FIXTURE_DOMAIN_HANDOFF");check(owner.entries==1)
 // Explicit rejected-Current/codec/FINAL ports, NOT proof of real decryption or OS FINAL.
 for(code in listOf("E_FIXTURE_SCHEMA2","E_FIXTURE_MISSING","E_FIXTURE_CORRUPT","E_FIXTURE_NOT_FINAL","E_RECOVERY_REQUIRED")){owner.rejection=code;rejected(code)}
 check(owner.entries==6&&prepares==0&&evaluations==0)
 val generic=runCatching{FoundationSessionDebugNativeV3.moduleFile(context,request)}.exceptionOrNull();check(generic?.message=="E_FIXTURE_GENERIC_SELECTOR"&&FoundationSessionDebugGateway.selectors==1&&FoundationSessionHost.factoryCalls==0);cases++
 println(JSONObject().put("componentCases",cases).put("factoryCalls",FoundationSessionHost.factoryCalls).put("prepareCalls",prepares).put("evaluationCalls",evaluations).put("OSCodecOrCurrentQualification",false).toString())
}
`,
      );
      const cache = path.join(
        os.homedir(),
        ".gradle/caches/modules-2/files-2.1",
      );
      const jars = [
        "org.jetbrains.kotlin/kotlin-compiler-embeddable/2.1.20",
        "org.jetbrains.kotlin/kotlin-stdlib/2.1.20",
        "org.jetbrains.kotlin/kotlin-script-runtime/2.1.20",
        "org.jetbrains.kotlin/kotlin-reflect/1.6.10",
        "org.jetbrains.intellij.deps/trove4j/1.0.20181211",
        "org.jetbrains.kotlinx/kotlinx-coroutines-core-jvm/1.8.0",
        "org.jetbrains/annotations/13.0",
      ].map((x) => jar(path.join(cache, x)));
      const java = path.join(
        process.env.FOUNDATION_NATIVE_TEST_JDK ??
          "/opt/homebrew/opt/openjdk@17/libexec/openjdk.jdk/Contents/Home",
        "bin/java",
      );
      const classes = path.join(work, "classes");
      fs.mkdirSync(classes);
      const cp = [
        classes,
        jars[1],
        jars.at(-1),
        jar(path.join(cache, "org.json/json/20180813")),
      ].join(path.delimiter);
      const storage = path.join(
        root,
        "packages/foundation-native-storage/android/src/main/java/org/foundation/storage",
      );
      run(java, [
        "-cp",
        jars.join(path.delimiter),
        "org.jetbrains.kotlin.cli.jvm.K2JVMCompiler",
        "-no-stdlib",
        "-no-reflect",
        "-classpath",
        cp,
        "-d",
        classes,
        context,
        react,
        ports,
        path.join(session, "FoundationSessionDebugNativeV3.kt"),
        path.join(storage, "ResourceSessionAuthorityV3.kt"),
        path.join(storage, "FoundationResourceJsonV3.kt"),
      ]);
      const observed = JSON.parse(
        run(java, ["-cp", cp, "org.foundation.session.EntryPortsKt"]),
      );
      assert.equal(observed.componentCases, 17);
      assert.equal(observed.factoryCalls, 0);
      assert.equal(observed.prepareCalls, 0);
      assert.equal(observed.evaluationCalls, 0);
      assert.equal(observed.OSCodecOrCurrentQualification, false);
      console.info("native-entry-component", JSON.stringify(observed));
    } finally {
      fs.rmSync(work, { recursive: true, force: true });
    }
  },
);

test(
  "actual Debug cleanup body publishes clear, finish and confirmation once with fresh CAS and readback",
  { skip: !enabled },
  () => {
    const work = fs.mkdtempSync(
      path.join(os.tmpdir(), "debug-cleanup-native-"),
    );
    try {
      const source = fs.readFileSync(
        path.join(
          root,
          "packages/foundation-native-session/android/src/main/java/org/foundation/session/FoundationSessionDebugDomainV3.kt",
        ),
        "utf8",
      );
      const slice = (a, b) => {
        const start = source.indexOf(a),
          end = source.indexOf(b, start);
        assert.ok(start >= 0 && end > start, a);
        return source.slice(start, end);
      };
      const methods =
        slice("  private fun copy(", "  override fun inspectHead(") +
        slice("  override fun closeAndConfirm(", "  fun operate(").replace(
          "override fun closeAndConfirm",
          "fun closeAndConfirm",
        );
      const write = (n, s) => {
        const p = path.join(work, n);
        fs.writeFileSync(p, s);
        return p;
      };
      const boundary = write(
        "CleanupBoundary.kt",
        `package org.foundation.session\nimport org.foundation.storage.*\nimport org.json.*\nclass CleanupBoundary(private val authority:CleanupPort,private val runtime:PhysicalPort){private val domain="debug";private val monitor=Any();private fun ownCancellation(id:ResourceIdentityV3):()->Unit= {check(!authority.held);runtime.cancelled=true}\n${methods}\nfun preview(scope:ResourceSessionScopeV3,head:JSONObject)=finishedCleanupHead(scope,head)\n}\n`,
      );
      const port = write(
        "CleanupPorts.kt",
        String.raw`package org.foundation.session

import java.io.File
import org.foundation.storage.*
import org.json.*

fun clone(v: JSONObject) = JSONObject(v.toString())

fun same(a: Any?, b: Any?) =
  FoundationDebugIdentityRegistry.canonical(a) == FoundationDebugIdentityRegistry.canonical(b)

fun identityOf(v: JSONObject): JSONObject {
  val s = v.getJSONObject("state")
  val f = s.getJSONObject("fence")
  return JSONObject()
    .put("installation", f.get("installation"))
    .put("appId", "com.boilerplate")
    .put("environment", f.get("environment"))
    .put("accountId", s.get("accountId"))
    .put("generation", f.get("generation"))
}

fun nativeIdentity(v: JSONObject) =
  ResourceIdentityV3(
    v.getString("installation"),
    v.getString("appId"),
    v.getString("environment"),
    if (v.isNull("accountId")) null else v.getString("accountId"),
    v.getLong("generation"),
  )

fun nativeFence(v: JSONObject) =
  ResourceFenceV3(
    v.getString("installation"),
    v.getString("bootId"),
    v.getString("realmId"),
    v.getString("environment"),
    v.getLong("generation"),
    v.getLong("revision"),
  )

class PhysicalPort(val authority: CleanupPort) {
  var held = false
  var cancelled = false
  var removed = false
  var rejectPhysical = false
  var rejectLock = false
  var physicalCommitCalls = 0
  var physicalCalls = 0
  var afterPhysical: () -> Unit = {}

  fun captureCancellation(row: JSONObject): () -> Unit {
    check(authority.held && !held)
    return {
      check(!authority.held)
      cancelled = true
    }
  }

  fun <T> withModuleLock(work: () -> T): T {
    check(!authority.held && cancelled)
    check(!rejectLock) { "E_FIXTURE_MODULE_LOCK" }
    held = true
    try {
      return work()
    } finally {
      held = false
    }
  }

  fun validateInventory(registry: JSONObject) {
    check(held && authority.held)
  }

  fun cleanupAndVerify(registry: JSONObject, row: JSONObject) {
    check(held && authority.held && cancelled)
    check(!rejectPhysical) { "E_FIXTURE_PHYSICAL" }
    physicalCommitCalls = authority.commitCalls
    physicalCalls++
    removed = true
    afterPhysical()
  }
}

class CleanupPort(var value: JSONObject) {
  var held = false
  var calls = 0
  var commitCalls = 0
  var durableWrites = 0
  var confirmations = 0
  var rejectConfirmation = false
  var interruptAfterCommit = false
  var corruptReadback = false
  var lastFact: JSONObject? = null
  var lastFactSource: JSONObject? = null
  val commands = mutableListOf<String>()
  internal val reducer =
    FoundationSessionBusinessReducerV3("com.boilerplate", "installation-a") { "cleanup-ticket" }
  private val policy =
    FoundationSessionLifecyclePolicyV3(
      "com.boilerplate",
      "installation-a",
      JSONObject().put("lifecycleBytes", 65536),
    )

  fun jsonId(id: ResourceIdentityV3) =
    JSONObject()
      .put("installation", id.installation)
      .put("appId", id.appId)
      .put("environment", id.environment)
      .put("accountId", id.accountId ?: JSONObject.NULL)
      .put("generation", id.generation)

  fun jsonFence(f: ResourceFenceV3) =
    JSONObject()
      .put("installation", f.installation)
      .put("bootId", f.bootId)
      .put("realmId", f.realmId)
      .put("environment", f.environment)
      .put("generation", f.generation)
      .put("revision", f.revision)

  fun <T> withCleanup(
    id: ResourceIdentityV3,
    f: ResourceFenceV3,
    ticket: String,
    work: (ResourceSessionScopeV3) -> T,
  ): T {
    check(!held)
    calls++
    val target = jsonId(id)
    val fence = jsonFence(f)
    policy.pendingCleanup(
      JSONObject()
        .put("protocolVersion", 3)
        .put("previousIdentity", target)
        .put("currentFence", fence)
        .put("cleanupTicket", ticket),
      value.getJSONObject("state"),
      value.getJSONObject("pending"),
      value.getJSONObject("lifecycle"),
    )
    val life = value.getJSONObject("lifecycle")
    val all = life.getJSONObject("enrollment")
    val enrollments =
      all.keys().asSequence().associateWith {
        val e = all.getJSONObject(it)
        ResourceEnrollmentV3(
          e.getString("coverageId"),
          e.getString("environment"),
          e.getLong("startGeneration"),
        )
      }
    held = true
    try {
      return ResourceSessionScopeV3.runAuthorized(
        ResourceAuthorizationKindV3.CLEANUP,
        id,
        f,
        ticket,
        life.getLong("producerClosedThrough"),
        enrollments,
        authorizeModule = { error("unused producer") },
        leaseMinter = { error("unused lease") },
        publication =
          object : ResourceSessionPublicationV3 {
            override fun recordEnrollment(domain: String, head: String): Unit =
              error("unused enrollment")

            override fun recordAdmission(domain: String, head: String): Unit =
              error("unused admission")

            override fun readEmbeddedDomainHead(domain: String): String {
              check(held)
              val head = clone(value.getJSONObject(domain + "Head"))
              if (corruptReadback && confirmations > 0)
                head.put("revision", head.getLong("revision") + 1)
              return head.toString()
            }

            override fun applyEmbeddedDomainCommand(domain: String, raw: String): String {
              check(held)
              commitCalls++
              val command = JSONObject(raw)
              commands.add(command.getString("kind"))
              val result =
                reducer.embeddedDomainFact(
                  value,
                  JSONObject()
                    .put("kind", "native-embedded-domain-command")
                    .put("domain", domain)
                    .put("command", command)
                    .put(
                      "context",
                      JSONObject()
                        .put("kind", "cleanup")
                        .put("identity", target)
                        .put("fence", fence)
                        .put("ticket", ticket),
                    )
                    .put("admittedAt", System.currentTimeMillis()),
                )
              value = result.payload
              if (result.changed) durableWrites++
              return result.reply.toString()
            }

            override fun recordCleanupConfirmation(domain: String, head: String, basis: String) {
              check(held)
              commitCalls++
              check(!rejectConfirmation) { "E_FIXTURE_CONFIRMATION" }
              val fact =
                reducer.domainFact(
                  value,
                  "native-cleanup-confirmation",
                  domain,
                  JSONObject(head),
                  target,
                  fence,
                  ticket,
                  basis,
                )
              lastFactSource = clone(value)
            val result = reducer.applyDomainFact(value, fact)
              lastFact = clone(fact)
              value = result.payload
              if (result.changed) durableWrites++
              confirmations++
              check(!interruptAfterCommit) { "E_FIXTURE_AFTER_COMMIT" }
            }

            override fun cachedCleanupConfirmation(domain: String): ResourceNativeConfirmationV3? {
              val c =
                value.getJSONObject("lifecycle").optJSONObject("cleanupConfirmation") ?: return null
              val p = c.getJSONObject("domains").optJSONObject(domain) ?: return null
              return ResourceNativeConfirmationV3(
                p.getString("coverageId"),
                p.getLong("headRevision"),
                p.getString("basis"),
              )
            }
          },
        retainedPins = listOf(id),
        work = work,
      )
    } finally {
      held = false
    }
  }
}

fun main(args: Array<String>) {
  val template =
    JSONObject(File(args[0]).readText())
      .getJSONArray("cases")
      .getJSONObject(0)
      .getJSONObject("android")
  fun fixture(escrow: Boolean = false): Triple<CleanupPort, PhysicalPort, CleanupBoundary> {
    var value = clone(template)
    val id = identityOf(value)
    val session =
      JSONObject()
        .put("debugSessionId", "debug-a")
        .put("moduleId", "module-a")
        .put("namespace", "debug/debug-a/module-a")
        .put(
          "owner",
          JSONObject().put("moduleId", "debug-controller").put("sessionId", "controller-a"),
        )
        .put("creatorRealmId", "realm-old")
        .put("executionRealmId", JSONObject.NULL)
        .put("stages", JSONArray())
        .put("repairs", JSONArray())
        .put("handoff", JSONObject.NULL)
    value
      .getJSONObject("debugHead")
      .getJSONArray("live")
      .put(
        JSONObject()
          .put("identity", id)
          .put("status", "prepared")
          .put("payload", JSONObject().put("sessions", JSONArray().put(session)))
      )
    val p = CleanupPort(value)
    if (escrow) {
      session.put(
        "creatorRealmId",
        value.getJSONObject("state").getJSONObject("fence").getString("realmId"),
      )
      val link = "foundation-debug://session?url=https%3A%2F%2Fexample.invalid%2Fsession"
      val digest =
        java.security.MessageDigest.getInstance("SHA-256").digest(link.toByteArray()).joinToString(
          ""
        ) {
          "%02x".format(it)
        }
      val command =
        JSONObject()
          .put("kind", "debug-handoff")
          .put("debugSessionId", "debug-a")
          .put("moduleId", "module-a")
          .put("namespace", "debug/debug-a/module-a")
          .put("owner", session.getJSONObject("owner"))
          .put("link", link)
          .put("digest", digest)
          .put("expiresAt", System.currentTimeMillis() + 60000)
      value =
        p.reducer
          .embeddedDomainFact(
            value,
            JSONObject()
              .put("kind", "native-embedded-domain-command")
              .put("domain", "debug")
              .put("command", command)
              .put("admittedAt", System.currentTimeMillis())
              .put(
                "context",
                JSONObject()
                  .put("kind", "current")
                  .put("identity", id)
                  .put("fence", value.getJSONObject("state").getJSONObject("fence"))
                  .put("ticket", JSONObject.NULL),
              ),
          )
          .payload
    }
    p.value =
      p.reducer
        .negativeTransition(
          value,
          JSONObject()
            .put("protocolVersion", 2)
            .put("kind", "begin")
            .put("operationId", "cleanup-begin")
            .put("fence", value.getJSONObject("state").getJSONObject("fence"))
            .put("intent", if (escrow) "restore" else "logout")
            .put("nextEnvironment", "development"),
          System.currentTimeMillis(),
        )
        .payload
    val m = PhysicalPort(p)
    return Triple(p, m, CleanupBoundary(p, m))
  }
  fun old(p: CleanupPort) =
    identityOf(JSONObject().put("state", p.value.getJSONObject("pending").get("cleanupPrevious")))
  fun <T> scope(p: CleanupPort, work: (ResourceSessionScopeV3) -> T) =
    p.withCleanup(
      nativeIdentity(old(p)),
      nativeFence(p.value.getJSONObject("state").getJSONObject("fence")),
      "cleanup-ticket",
      work,
    )
  fun invoke(
    p: CleanupPort,
    d: CleanupBoundary,
    id: JSONObject? = null,
    f: JSONObject? = null,
    ticket: String = "cleanup-ticket",
  ) {
    d.closeAndConfirm(
      nativeIdentity(id ?: old(p)),
      nativeFence(f ?: p.value.getJSONObject("state").getJSONObject("fence")),
      ticket,
    )
  }
  fun target(p: CleanupPort) =
    p.value.getJSONObject("debugHead").getJSONArray("live").getJSONObject(0)
  fun legacy(p: CleanupPort, kind: String) {
    scope(p) { s ->
      val cmd = JSONObject().put("kind", kind)
      if (kind == "debug-clear-retired")
        cmd.put("expectedRevision", p.value.getJSONObject("debugHead").getLong("revision"))
      s.applyEmbeddedDomainCommand("debug", cmd.toString())
    }
  }
  val names = mutableListOf<String>()
  fun case(name: String, work: () -> Unit) {
    try {
      work()
    } catch (e: Throwable) {
      throw AssertionError(name, e)
    }
    names.add(name)
  }
  fun reject(code: String? = null, work: () -> Unit) {
    val e = runCatching(work).exceptionOrNull()
    check(e != null) { "expected rejection" }
    if (code != null) check(e.message == code) { "expected $code got ${"${"}e.message}" }
  }
  case(
    "one publication after physical verification, proof matches actual final head, cached retry"
  ) {
    val (p, m, d) = fixture()
    invoke(p, d)
    check(m.removed && p.confirmations == 1 && p.commitCalls == 2 && p.durableWrites == 2)
    check(p.commitCalls - m.physicalCommitCalls == 1 && p.commands == listOf("retire"))
    val head = clone(p.value.getJSONObject("debugHead"))
    val proof =
      p.value
        .getJSONObject("lifecycle")
        .getJSONObject("cleanupConfirmation")
        .getJSONObject("domains")
        .getJSONObject("debug")
    check(head.getLong("revision") == 2L && proof.getLong("headRevision") == 2L)
    check(
      same(p.lastFact!!.get("head"), head) &&
        p.lastFact!!.getString("headDigest") ==
          java.security.MessageDigest.getInstance("SHA-256")
            .digest(FoundationDebugIdentityRegistry.canonical(head).toByteArray(Charsets.UTF_8))
            .joinToString("") { "%02x".format(it) }
    )
    check(target(p).getString("status") == "completed")
    invoke(p, d)
    check(p.commitCalls == 2 && same(p.value.getJSONObject("debugHead"), head))
  }
  case("existing cleanup fact replay binds final head and rejects a corrupted digest") {
    val (p, _, d) = fixture()
    invoke(p, d)
    val source = clone(p.lastFactSource!!)
    val original = source.toString()
    val fact = clone(p.lastFact!!)
    val replay = p.reducer.applyDomainFact(source, fact)
    check(replay.changed && same(replay.payload, p.value))
    fact.put("headDigest", "0".repeat(64))
    reject("E_CANDIDATE_MISMATCH") { p.reducer.applyDomainFact(source, fact) }
    check(source.toString() == original)
  }
  case("post-physical pre-publication crash retains retiring original payload and retries") {
    val (p, m, d) = fixture()
    m.afterPhysical = { error("E_FIXTURE_PHYSICAL_CUT") }
    reject("E_FIXTURE_PHYSICAL_CUT") { invoke(p, d) }
    check(m.removed && p.confirmations == 0 && target(p).getString("status") == "retiring")
    check(target(p).getJSONObject("payload").getJSONArray("sessions").length() == 1)
    m.afterPhysical = {}
    invoke(p, d)
    check(p.confirmations == 1 && m.physicalCalls == 2)
  }
  case("publication rejection retains original retiring payload and retries") {
    val (p, m, d) = fixture()
    p.rejectConfirmation = true
    reject("E_FIXTURE_CONFIRMATION") { invoke(p, d) }
    check(m.removed && p.confirmations == 0 && target(p).getString("status") == "retiring")
    check(target(p).getJSONObject("payload").getJSONArray("sessions").length() == 1)
    p.rejectConfirmation = false
    invoke(p, d)
    check(p.confirmations == 1)
  }
  case("committed callback interruption keeps fact and cached retry makes no second write") {
    val (p, m, d) = fixture()
    p.interruptAfterCommit = true
    reject("E_FIXTURE_AFTER_COMMIT") { invoke(p, d) }
    check(p.confirmations == 1 && target(p).getString("status") == "completed")
    val calls = p.commitCalls
    p.interruptAfterCommit = false
    invoke(p, d)
    check(p.commitCalls == calls && m.physicalCalls == 1)
  }
  case("actual post-publication readback mismatch fails without claiming rollback") {
    val (p, _, d) = fixture()
    p.corruptReadback = true
    reject("E_CANDIDATE_MISMATCH") { invoke(p, d) }
    check(p.confirmations == 1 && target(p).getString("status") == "completed")
    check(p.value.getJSONObject("debugHead").getLong("revision") == 2L)
  }
  for (mode in listOf("revision", "payload")) case(
    "fresh CAS rejects $mode change after physical cleanup"
  ) {
    val (p, m, d) = fixture()
    m.afterPhysical = {
      if (mode == "revision") p.value.getJSONObject("debugHead").put("revision", 2)
      else
        target(p)
          .getJSONObject("payload")
          .getJSONArray("sessions")
          .getJSONObject(0)
          .put("creatorRealmId", "other-old-realm")
    }
    reject("E_CANDIDATE_MISMATCH") { invoke(p, d) }
    check(m.removed && p.confirmations == 0 && p.commands == listOf("retire"))
  }
  case("module lock failure performs no physical cleanup") {
    val (p, m, d) = fixture()
    m.rejectLock = true
    reject("E_FIXTURE_MODULE_LOCK") { invoke(p, d) }
    check(!m.removed && p.confirmations == 0)
  }
  case("old durable clear without confirmation remains resumable") {
    val (p, m, d) = fixture()
    legacy(p, "retire")
    legacy(p, "debug-clear-retired")
    val rev = p.value.getJSONObject("debugHead").getLong("revision")
    val writes = p.durableWrites
    invoke(p, d)
    check(m.removed && p.confirmations == 1 && p.durableWrites == writes + 1)
    check(p.value.getJSONObject("debugHead").getLong("revision") == rev + 1)
  }
  case("old durable finish without confirmation remains resumable") {
    val (p, m, d) = fixture()
    legacy(p, "retire")
    legacy(p, "debug-clear-retired")
    legacy(p, "finish")
    val rev = p.value.getJSONObject("debugHead").getLong("revision")
    invoke(p, d)
    check(
      !m.removed &&
        p.confirmations == 1 &&
        p.value.getJSONObject("debugHead").getLong("revision") == rev
    )
  }
  case("original two-change MAX-1 overflow remains rejected before publication") {
    val (p, m, d) = fixture()
    legacy(p, "retire")
    p.value.getJSONObject("debugHead").put("revision", 9007199254740990L)
    reject("E_IDENTITY_METADATA_CAPACITY") { invoke(p, d) }
    check(m.removed && p.confirmations == 0 && target(p).getString("status") == "retiring")
    check(target(p).getJSONObject("payload").getJSONArray("sessions").length() == 1)
  }
  case("two-change MAX-2 still succeeds only at one publication revision") {
    val (p, _, d) = fixture()
    legacy(p, "retire")
    p.value.getJSONObject("debugHead").put("revision", 9007199254740989L)
    invoke(p, d)
    check(
      p.confirmations == 1 &&
        p.value.getJSONObject("debugHead").getLong("revision") == 9007199254740990L
    )
  }
  case("old cleared MAX-1 keeps original one-change capacity") {
    val (p, _, d) = fixture()
    legacy(p, "retire")
    legacy(p, "debug-clear-retired")
    p.value.getJSONObject("debugHead").put("revision", 9007199254740990L)
    invoke(p, d)
    check(
      p.confirmations == 1 &&
        p.value.getJSONObject("debugHead").getLong("revision") == 9007199254740991L
    )
  }
  case("real clear and finish preserve escrow metadata-only source stub and references") {
    val (p, _, d) = fixture(true)
    val refs = clone(p.value.getJSONObject("debugHead").getJSONObject("references"))
    check(!refs.isNull("handoffEscrow"))
    invoke(p, d)
    check(same(refs, p.value.getJSONObject("debugHead").getJSONObject("references")))
    val sessions = target(p).getJSONObject("payload").getJSONArray("sessions")
    check(sessions.length() == 1)
    val s = sessions.getJSONObject(0)
    check(
      s.getJSONArray("stages").length() == 0 &&
        s.getJSONArray("repairs").length() == 0 &&
        s.isNull("handoff")
    )
  }
  for (escrow in listOf(false, true)) case(
    "staged head matches actual old clear+finish except publication revision, escrow=$escrow"
  ) {
    val (p, _, d) = fixture(escrow)
    legacy(p, "retire")
    scope(p) { s ->
      val before = clone(p.value.getJSONObject("debugHead"))
      val captured = before.toString()
      val staged = d.preview(s, before)
      s.applyEmbeddedDomainCommand(
        "debug",
        JSONObject()
          .put("kind", "debug-clear-retired")
          .put("expectedRevision", before.getLong("revision"))
          .toString(),
      )
      s.applyEmbeddedDomainCommand("debug", "{\"kind\":\"finish\"}")
      val oldHead = clone(p.value.getJSONObject("debugHead"))
      check(
        before.toString() == captured &&
          staged.getLong("revision") == before.getLong("revision") + 1
      )
      staged.put("revision", oldHead.getLong("revision"))
      check(same(staged, oldHead))
    }
  }
  case("pure preview cannot clear a prepared row") {
    val (p, _, d) = fixture()
    scope(p) { s ->
      reject("E_CLEANUP_REQUIRED") { d.preview(s, p.value.getJSONObject("debugHead")) }
    }
    check(p.confirmations == 0)
  }
  case("original exact expectedRevision and canFinish reject unchanged") {
    val (p, _, _) = fixture()
    legacy(p, "retire")
    scope(p) { s ->
      reject("E_CANDIDATE_MISMATCH") {
        s.applyEmbeddedDomainCommand(
          "debug",
          "{\"kind\":\"debug-clear-retired\",\"expectedRevision\":999}",
        )
      }
      reject("E_CLEANUP_REQUIRED") {
        s.applyEmbeddedDomainCommand("debug", "{\"kind\":\"finish\"}")
      }
    }
    check(p.confirmations == 0 && target(p).getString("status") == "retiring")
  }
  case("expired scope cannot preview publication") {
    val (p, _, d) = fixture()
    var escaped: ResourceSessionScopeV3? = null
    scope(p) { escaped = it }
    reject { d.preview(escaped!!, p.value.getJSONObject("debugHead")) }
    check(p.confirmations == 0)
  }
  for (kind in listOf("ticket", "fence", "producer", "realm", "physical", "identity")) case(
    "fresh $kind rejection is retained"
  ) {
    val (p, m, d) = fixture()
    when (kind) {
      "producer" -> p.value.getJSONObject("lifecycle").put("producerClosedThrough", -1)
      "realm" ->
        target(p)
          .getJSONObject("payload")
          .getJSONArray("sessions")
          .getJSONObject(0)
          .put("executionRealmId", "realm-a")
      "physical" -> m.rejectPhysical = true
    }
    reject {
      invoke(
        p,
        d,
        if (kind == "identity") identityOf(template).put("accountId", "wrong") else null,
        if (kind == "fence")
          clone(p.value.getJSONObject("state").getJSONObject("fence")).put("revision", 999)
        else null,
        if (kind == "ticket") "wrong-ticket" else "cleanup-ticket",
      )
    }
    check(p.confirmations == 0)
  }
  println(
    JSONObject()
      .put("cases", names.size)
      .put("caseNames", JSONArray(names))
      .put("actualCleanupBody", true)
      .put("realReducerAndScope", true)
      .put("fixtureLedgerAndPhysicalPorts", true)
      .put("osAuthorityQualified", false)
      .toString()
  )
}
`,
      );
      const cache = path.join(
        os.homedir(),
        ".gradle/caches/modules-2/files-2.1",
      );
      const jars = [
        "org.jetbrains.kotlin/kotlin-compiler-embeddable/2.1.20",
        "org.jetbrains.kotlin/kotlin-stdlib/2.1.20",
        "org.jetbrains.kotlin/kotlin-script-runtime/2.1.20",
        "org.jetbrains.kotlin/kotlin-reflect/1.6.10",
        "org.jetbrains.intellij.deps/trove4j/1.0.20181211",
        "org.jetbrains.kotlinx/kotlinx-coroutines-core-jvm/1.8.0",
        "org.jetbrains/annotations/13.0",
      ].map((x) => jar(path.join(cache, x)));
      const cp = [
        path.join(work, "classes"),
        jars[1],
        jars.at(-1),
        jar(path.join(cache, "org.json/json/20180813")),
      ].join(path.delimiter);
      const native = path.join(
        root,
        "packages/foundation-native-session/android/src/main/java/org/foundation/session",
      );
      const storage = path.join(
        root,
        "packages/foundation-native-storage/android/src/main/java/org/foundation/storage",
      );
      const sources = [
        "FoundationSessionBusinessReducerV3",
        "FoundationSessionEmbeddedDomainReducerV3",
        "FoundationSessionDebugCommandsV3",
        "FoundationSessionPayloadCodecV3",
        "FoundationSessionLifecyclePolicyV3",
        "FoundationSessionCandidateCommitmentV3",
        "FoundationSessionPersistenceV3",
        "FoundationDebugIdentityRegistry",
        "FoundationSessionReferenceGraphV3",
        "SessionAuthentication",
        "FoundationSessionAnonymousPolicyV3",
        "FoundationSessionDebugTransitionV3",
        "FoundationSessionDebugFilesV3",
      ].map((n) => path.join(native, n + ".kt"));
      sources.push(
        ...[
          "CommitContracts",
          "ResourceSessionAuthorityV3",
          "FoundationResourceJsonV3",
        ].map((n) => path.join(storage, n + ".kt")),
        path.join(
          root,
          "packages/foundation-native-http/android/src/main/java/org/foundation/http/FoundationNetworkFenceGuard.kt",
        ),
      );
      const java =
        "/opt/homebrew/opt/openjdk@17/libexec/openjdk.jdk/Contents/Home/bin/java";
      run(java, [
        "-cp",
        jars.join(path.delimiter),
        "org.jetbrains.kotlin.cli.jvm.K2JVMCompiler",
        "-no-stdlib",
        "-no-reflect",
        "-classpath",
        cp,
        "-d",
        path.join(work, "classes"),
        ...sources,
        boundary,
        port,
      ]);
      const observed = JSON.parse(
        run(java, [
          "-cp",
          cp,
          "org.foundation.session.CleanupPortsKt",
          path.join(
            root,
            "tests/native/mobile-host/test-cases/session-payload-v3.json",
          ),
        ]),
      );
      assert.equal(observed.actualCleanupBody, true);
      assert.equal(observed.realReducerAndScope, true);
      assert.equal(observed.osAuthorityQualified, false);
      assert.equal(observed.cases, 26);
      console.info("native-debug-cleanup-fixture", JSON.stringify(observed));
    } finally {
      fs.rmSync(work, { recursive: true, force: true });
    }
  },
);
