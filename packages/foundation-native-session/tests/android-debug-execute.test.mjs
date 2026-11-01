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
        end = source.indexOf("  private fun canonical(", start);
      assert.ok(start >= 0 && end > start);
      const actual = source.slice(start, end);
      const canonical = source.slice(
        end,
        source.indexOf("  private fun bytes(", end),
      );
      assert.ok(canonical.includes("private fun canonical"));
      const uint = source.slice(
        source.indexOf("  private fun uint("),
        source.indexOf("  private fun id("),
      );
      const pattern = source.match(
        /private val jsonEscapePattern = ([^\n]+)/,
      )?.[1];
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
      const optionalPattern = pattern
        ? `private val jsonEscapePattern=${pattern}\n`
        : "";
      const code =
        `import org.json.*\nimport java.math.BigDecimal\nimport java.nio.charset.CodingErrorAction\nprivate const val MAX=9007199254740991L\nclass Baseline {${baseline}\n${canonical}\n${uint}\nfun q(s:String)=quote(s)\nfun c(v:Any?)=canonical(v)\n}\nclass Actual {${optionalPattern}${actual}\n${canonical}\n${uint}\nfun q(s:String)=quote(s)\nfun c(v:Any?)=canonical(v)\n}\n` +
        String.raw`
fun main(){
 val a=Baseline();val b=Actual();var cases=0;var rejected=0
 fun result(work:()->String)=try{work() to ""}catch(e:Exception){null to e.javaClass.name}
 val vectors=mutableListOf("","plain","\"","\\","a\"b\\c","中文é€","\u2028\u2029","\u0000\u001f","\uD83D\uDE00")
 for(i in 0..255)vectors.add(i.toChar().toString())
 for(i in 0xd800..0xdfff)vectors.add("x"+i.toChar()+"y")
 for(i in 0..1023)vectors.add("x"+(0xd800+i).toChar()+(0xdc00+i).toChar()+"y")
 val random=java.util.Random(17201);repeat(1500){vectors.add(String(CharArray(random.nextInt(32)){random.nextInt(65536).toChar()}))}
 for(v in vectors){val x=result{a.q(v)};check(x==result{b.q(v)});if(x.second!="")rejected++;cases++}
 var canonicalCases=0
 for(v in vectors.take(256)){val obj=JSONObject().put("key\"\\",v).put("counter",1L).put("nested",JSONArray().put(true).put(JSONObject.NULL).put(v));check(result{a.c(obj)}==result{b.c(obj)});canonicalCases++}
 for(v in listOf("A".repeat(140*1024),java.util.Base64.getEncoder().encodeToString(ByteArray(105*1024){(it%251).toByte()}))){check(a.q(v)==b.q(v));check(a.c(JSONObject().put("cipher",v))==b.c(JSONObject().put("cipher",v)))}
 println(JSONObject().put("quoteCases",cases).put("canonicalCases",canonicalCases).put("malformedRejected",rejected).put("largePublicFixtures",2).toString())
}`;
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
      const observed = JSON.parse(run(java, ["-cp", cp, "QuoteKt"]));
      console.info("attach-quote-fixture", JSON.stringify(observed));
      assert.deepEqual(observed, {
        quoteCases: 4837,
        canonicalCases: 256,
        malformedRejected: 2565,
        largePublicFixtures: 2,
      });
    } finally {
      fs.rmSync(work, { recursive: true, force: true });
    }
  },
);
