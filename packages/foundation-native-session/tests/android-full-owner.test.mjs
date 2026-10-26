import test, { after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "./native-port-process.mjs";
const enabled =
  process.env.FOUNDATION_NATIVE_SESSION_FULL_OWNER === "1" ||
  process.env.FOUNDATION_NATIVE_SESSION_PORTS === "1";
const root = path.resolve(import.meta.dirname, "../../..");
let work;
function run(bin, args) {
  const r = spawnSync(bin, args, {
    cwd: root,
    encoding: "utf8",
    timeout: 120000,
    maxBuffer: 12e6,
  });
  assert.equal(r.status, 0, r.stdout + r.stderr + String(r.error ?? ""));
  return r.stdout;
}
function jar(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isFile() && e.name.endsWith(".jar")) return p;
    if (e.isDirectory()) {
      const got = jar(p);
      if (got) return got;
    }
  }
}
after(() => {
  if (work) fs.rmSync(work, { recursive: true, force: true });
});
test(
  "complete actual Android Session owner bridges, encrypted Store, Boot gate, HTTP retirement and Debug exact filesystem cleanup cooperate",
  { skip: !enabled },
  () => {
    work = fs.mkdtempSync(
      path.join(os.tmpdir(), "foundation-session-full-owner-"),
    );
    const write = (name, body) => {
      const p = path.join(work, name);
      fs.writeFileSync(p, body);
      return p;
    };
    const existing = fs.readFileSync(
      path.join(
        root,
        "packages/foundation-native-debug/android-candidate-enrollment-gate.test.mjs",
      ),
      "utf8",
    );
    const javaBody =
      /String\.raw`(package org\.foundation\.session;[\s\S]*?)`/.exec(existing);
    assert.ok(javaBody, "Explicit existing synthetic JCA keystore model");
    const provider = write("ModelAndroidKeyStore.java", javaBody[1]);
    const model = [];
    for (const name of [
      "Context.kt",
      "Clock.kt",
      "Keys.kt",
      "Os.kt",
      "Base64.kt",
    ]) {
      const pattern = new RegExp(
        'file\\(\\s*"' +
          name.replace(".", "\\.") +
          '",\\s*String\\.raw`([\\s\\S]*?)`',
      );
      const found = pattern.exec(existing);
      assert.ok(found, name);
      let body = found[1];
      if (name === "Context.kt")
        body = body.replace(
          "val applicationContext get()=this;",
          'val filesDir=File(noBackupFilesDir.parentFile,"files").apply{mkdirs()};val applicationContext get()=this;',
        );
      model.push(write(name, body));
    }
    model.push(
      write(
        "RN.kt",
        String.raw`package com.facebook.react.bridge
import android.content.Context
import java.io.File
import org.json.JSONObject
import org.json.JSONArray
interface NativeModule
open class ReactApplicationContext(root:File):Context(root)
open class ReactContextBaseJavaModule(val reactContext:ReactApplicationContext):NativeModule {open fun getName()="";open fun invalidate(){}}
annotation class ReactMethod
class ReadableMap(private val value:Map<String,Any?>){fun toHashMap()=HashMap(value)}
interface Promise {fun resolve(value:Any?);fun reject(code:String,message:String)}
object Arguments {fun makeNativeMap(value:Map<String,Any?>)=value}
`,
      ),
    );
    model.push(
      write(
        "ReactPackage.kt",
        String.raw`package com.facebook.react
import com.facebook.react.bridge.*
import com.facebook.react.uimanager.ViewManager
interface ReactPackage {fun createNativeModules(context:ReactApplicationContext):List<NativeModule>;fun createViewManagers(context:ReactApplicationContext):List<ViewManager<*,*>>}
`,
      ),
    );
    model.push(
      write(
        "ViewManager.kt",
        "package com.facebook.react.uimanager\nopen class ViewManager<T,U>\n",
      ),
    );
    const runner = write(
      "FullOwner.kt",
      String.raw`package org.foundation.session
import org.foundation.boot.*
import org.foundation.http.*
import com.facebook.react.bridge.*
import com.boilerplate.FoundationDebugIdentityFiles
import com.boilerplate.FoundationDebugIdentityCleanup
import java.io.File
import java.security.Security
import org.json.JSONObject
import org.json.JSONArray
fun map(value:Any?):Any?=when(value){null,JSONObject.NULL->null;is JSONObject->value.keys().asSequence().associateWith{map(value.get(it))};is JSONArray->(0 until value.length()).map{map(value.get(it))};else->value}
fun fields(v:JSONObject)=map(v) as Map<String,Any?>
fun nativeValue(value:Any?):Any=when(value){null->JSONObject.NULL;is Map<*,*>->JSONObject().apply{for((k,v)in value)put(k as String,nativeValue(v))};is List<*>->JSONArray(value.map{nativeValue(it)});else->value}
class Result:Promise {var value:Any?=null;var error:String?=null;var count=0;override fun resolve(value:Any?){count++;this.value=value};override fun reject(code:String,message:String){count++;error=code}}
fun call(expected:String?=null,work:(Promise)->Unit):JSONObject{val p=Result();work(p);check(p.count==1&&p.error==expected){"bridge terminal: "+p.error};return if(expected==null)nativeValue(p.value) as JSONObject else JSONObject()}
fun identity(state:JSONObject):JSONObject{val f=state.getJSONObject("fence");return JSONObject().put("installation",f.get("installation")).put("appId","com.boilerplate").put("environment",f.get("environment")).put("accountId",state.get("accountId")).put("generation",f.get("generation"))}
fun current(state:JSONObject)=JSONObject().put("protocolVersion",2).put("identity",identity(state)).put("fence",state.get("fence"))
fun main(args:Array<String>){
 check(JSONObject(mapOf("accountId" to null)).has("accountId")){"Actual Android JSON semantics required"};val base=File(args[0]).apply{mkdirs()};System.setProperty("model.secure",File(base,"keys").path);Security.addProvider(ModelAndroidKeyStore());val context=ReactApplicationContext(File(base,"no-backup").apply{mkdirs()})
 val events=mutableListOf<String>();FoundationSessionHost.configure(SessionHostConfiguration(context.packageName,true,false,"",object:SessionModuleStoragePort {
 override fun <T> withExclusiveLock(context:android.content.Context,work:()->T):T=FoundationDebugIdentityFiles.locked(context){events.add("module-lock");work()}
 override fun validateEmptyLegacyInventory(context:android.content.Context){events.add("inventory");FoundationDebugIdentityFiles.legacyEmpty(context)}
 }))
 FoundationBootHost.configure(BootHostConfiguration({FoundationSessionHost.preBootCheck(it)},{"test-binary-fixed"},{ }))
 val boot=FoundationBootLedger.beginHostBoot(context).getString("bootId");val module=FoundationSessionModule(context)
 check(call{module.getCapabilities(ReadableMap(mapOf("protocolVersion" to 2)),it)}.getInt("protocolVersion")==2)
 var state=call{module.attach(ReadableMap(mapOf("protocolVersion" to 2,"bootId" to boot,"environment" to "development")),it)}
 val installation=state.getJSONObject("fence").getString("installation");check(state.getString("phase")=="anonymous")
 val sessionRoot=File(context.noBackupFilesDir,"foundation-session-v2");val beforeDuplicate=File(sessionRoot,"state.enc").readBytes()
 call("E_SESSION"){module.attach(ReadableMap(mapOf("protocolVersion" to 2,"bootId" to boot,"environment" to "development")),it)};check(File(sessionRoot,"state.enc").readBytes().contentEquals(beforeDuplicate))
 check(FoundationSessionDebugGateway.operate(context,"prepare",current(state)).getString("status")=="prepared");check(events==listOf("module-lock","inventory"))
 var number=0;fun execute(kind:String,extra:JSONObject=JSONObject()):JSONObject{val x=JSONObject().put("protocolVersion",2).put("kind",kind).put("operationId","op-"+(++number)).put("fence",JSONObject(state.getJSONObject("fence").toString()));for(k in extra.keys())x.put(k,extra.get(k));val reply=call{module.execute(ReadableMap(fields(x)),it)};check(reply.getJSONObject("receipt").getString("code")=="OK");state=reply.getJSONObject("receipt").getJSONObject("state");return reply}
 val old=identity(state);var reply=execute("begin",JSONObject().put("intent","switch").put("nextEnvironment","development"));var ticket=reply.getJSONObject("receipt").getString("ticket")
 val http=FoundationSessionHttpService(context);var cancelled=0;http.retireIdentity(fields(old)){cancelled++};check(cancelled==1)
 fun clean(target:JSONObject){val raw=JSONObject().put("protocolVersion",2).put("identity",target);check(FoundationSessionDebugGateway.operate(context,"begin",raw).getString("status")=="pending");val done=FoundationDebugIdentityCleanup.run("complete",{FoundationSessionDebugGateway.operate(context,"complete",raw)},{FoundationSessionDebugGateway.cleanupPlan(context,raw)},{work->FoundationDebugIdentityFiles.locked(context,work)},{error("cancel not expected for complete")},{registry,record->FoundationDebugIdentityFiles.assertOwned(context,registry);FoundationDebugIdentityFiles.cleanup(context,record)});check(done.getString("status")=="completed")}
 clean(old);execute("acknowledgeCleanup",JSONObject().put("ticket",ticket).put("completed",JSONArray(listOf("network","query","images","debug","storage"))))
 val prepared=identity(state).put("accountId","account-a");val request=JSONObject().put("protocolVersion",2).put("identity",prepared).put("fence",state.get("fence"));check(FoundationSessionDebugGateway.operate(context,"prepare",request).getString("status")=="prepared")
 val credentials=JSONObject().put("accessToken","synthetic-access-only").put("expiresAt",System.currentTimeMillis()+3600000)
 execute("commit",JSONObject().put("ticket",ticket).put("accountId","account-a").put("credentials",credentials));check(state.getString("phase")=="authenticated")
 val authIdentity=identity(state);val authFence=JSONObject(state.getJSONObject("fence").toString());var dispatch=0
 check(http.withFence(fields(authIdentity),fields(authFence),"native-session"){token->dispatch++;token}=="Bearer synthetic-access-only"&&dispatch==1)
 check(runCatching{http.withFence(fields(authIdentity),fields(JSONObject(authFence.toString()).put("revision",authFence.getLong("revision")+1)),"native-session"){dispatch++}}.isFailure&&dispatch==1)
 val registration=current(state).put("debugSessionId","debug-a").put("moduleId","module-a").put("namespace","debug/debug-a/module-a").put("owner",JSONObject().put("moduleId","debug-controller").put("sessionId","fixture-owner"));FoundationSessionDebugGateway.operate(context,"register",registration)
 val stage="staging/modules-debug-v2-stage-a";FoundationSessionDebugGateway.operate(context,"stage",JSONObject(registration.toString()).remove("owner").let{JSONObject(registration.toString()).apply{remove("owner")}.put("stage",stage)})
 val root=File(context.filesDir,"foundation");val payload=File(root,"installed/debug/debug-a/module-a/"+"a".repeat(64)+"/payload").apply{parentFile.mkdirs();writeText("owned")};val stageFile=File(root,stage+"/partial").apply{parentFile.mkdirs();writeText("stage")};val keep=File(root,"installed/production/formal").apply{parentFile.mkdirs();writeText("keep")}
 reply=execute("begin",JSONObject().put("intent","logout").put("nextEnvironment","development"));ticket=reply.getJSONObject("receipt").getString("ticket");http.retireIdentity(fields(authIdentity)){cancelled++};check(runCatching{http.withFence(fields(authIdentity),fields(authFence),"native-session"){dispatch++}}.isFailure&&dispatch==1)
 clean(authIdentity);check(!payload.exists()&&!stageFile.exists()&&keep.readText()=="keep")
 execute("acknowledgeCleanup",JSONObject().put("ticket",ticket).put("completed",JSONArray(listOf("network","query","images","debug","storage"))));execute("commit",JSONObject().put("ticket",ticket).put("accountId",JSONObject.NULL).put("credentials",JSONObject.NULL));check(state.getString("phase")=="anonymous")
 val operation="op-"+number;check(call{module.inspect(ReadableMap(mapOf("protocolVersion" to 2,"bootId" to boot,"environment" to "development","operationId" to operation)),it)}.getString("status")=="committed")
 FoundationBootLedger.hostReady(context,boot);module.invalidate();call("E_DISPOSED"){module.getCapabilities(ReadableMap(mapOf("protocolVersion" to 2)),it)}
 val next=FoundationBootLedger.beginHostBoot(context).getString("bootId");val fresh=FoundationSessionModule(context);val cold=call{fresh.attach(ReadableMap(mapOf("protocolVersion" to 2,"bootId" to next,"environment" to "development")),it)};check(cold.getJSONObject("fence").getString("installation")==installation&&cold.getString("phase")=="anonymous");check(cold.getJSONObject("fence").getLong("revision")==state.getJSONObject("fence").getLong("revision")+1)
 println(JSONObject().put("actualWholeSessionOwner",true).put("bridgeMethods",4).put("dispatches",dispatch).put("cancelCallbacks",cancelled).put("moduleInventoryCalls",events.count{it=="inventory"}).put("exactFilesDeleted",true).put("formalFilePreserved",true).put("installationPreservedAcrossBoot",true).put("disposedRejected",true).toString())
}
`,
    );
    const cache = path.join(os.homedir(), ".gradle/caches/modules-2/files-2.1"),
      jars = [
        "org.jetbrains.kotlin/kotlin-compiler-embeddable/2.1.20",
        "org.jetbrains.kotlin/kotlin-stdlib/2.1.20",
        "org.jetbrains.kotlin/kotlin-script-runtime/2.1.20",
        "org.jetbrains.kotlin/kotlin-reflect/1.6.10",
        "org.jetbrains.intellij.deps/trove4j/1.0.20181211",
        "org.jetbrains.kotlinx/kotlinx-coroutines-core-jvm/1.8.0",
        "org.jetbrains/annotations/13.0",
      ].map((p) => jar(path.join(cache, p)));
    const java = path.join(
      process.env.FOUNDATION_NATIVE_TEST_JDK ??
        "/opt/homebrew/opt/openjdk@17/libexec/openjdk.jdk/Contents/Home",
      "bin/java",
    );
    const classes = path.join(work, "classes"),
      cp = [
        classes,
        jars[1],
        jars.at(-1),
        jar(path.join(cache, "org.json/json/20180813")),
      ].join(path.delimiter);
    fs.mkdirSync(classes);
    const sdkJSON = path.join(
      process.env.ANDROID_HOME ??
        path.join(os.homedir(), "Library/Android/sdk"),
      "sources/android-36.1/org/json",
    );
    assert.ok(
      fs.existsSync(sdkJSON),
      "Actual Android JSON sources required: Maven JSON drops null map entries",
    );
    const annotations = {
      "android/annotation/SystemApi.java":
        "package android.annotation; public @interface SystemApi { Client client(); public enum Client { MODULE_LIBRARIES } }",
      "android/compat/annotation/UnsupportedAppUsage.java":
        "package android.compat.annotation; public @interface UnsupportedAppUsage {}",
      "libcore/util/NonNull.java":
        "package libcore.util; @java.lang.annotation.Target({java.lang.annotation.ElementType.TYPE_USE}) public @interface NonNull {}",
      "libcore/util/Nullable.java":
        "package libcore.util; @java.lang.annotation.Target({java.lang.annotation.ElementType.TYPE_USE}) public @interface Nullable {}",
    };
    const annotationFiles = Object.entries(annotations).map(([name, body]) => {
      const p = path.join(work, name);
      fs.mkdirSync(path.dirname(p), { recursive: true });
      fs.writeFileSync(p, body);
      return p;
    });
    run(path.join(path.dirname(java), "javac"), [
      "-d",
      classes,
      provider,
      ...annotationFiles,
      ...fs
        .readdirSync(sdkJSON)
        .filter((f) => f.endsWith(".java"))
        .map((f) => path.join(sdkJSON, f)),
    ]);
    const session = path.join(
        root,
        "packages/foundation-native-session/android/src/main/java/org/foundation/session",
      ),
      src = fs
        .readdirSync(session)
        .filter((f) => f.endsWith(".kt"))
        .map((f) => path.join(session, f));
    for (const [folder, names] of [
      [
        "foundation-native-storage",
        [
          "CommitContracts.kt",
          "FoundationRecoverableCommit.kt",
          "FoundationCommitAndroidFiles.kt",
        ],
      ],
      [
        "foundation-native-boot",
        ["FoundationBootLedger.kt", "BootHostConfiguration.kt"],
      ],
      [
        "foundation-native-http",
        ["FoundationNetworkFenceGuard.kt", "NativeHttpSessionService.kt"],
      ],
    ])
      for (const name of names)
        src.push(
          path.join(
            root,
            "packages",
            folder,
            "android/src/main/java/org/foundation",
            folder === "foundation-native-storage"
              ? "storage"
              : folder === "foundation-native-boot"
                ? "boot"
                : "http",
            name,
          ),
        );
    for (const name of [
      "FoundationDebugIdentityFiles.kt",
      "FoundationDebugIdentityFilePolicy.kt",
      "FoundationDebugIdentityCleanup.kt",
    ])
      src.push(
        path.join(
          root,
          "apps/mobile/android/app/src/main/java/com/boilerplate",
          name,
        ),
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
      ...src,
      ...model,
      runner,
    ]);
    const observed = JSON.parse(
      run(java, [
        "-cp",
        cp,
        "org.foundation.session.FullOwnerKt",
        path.join(work, "actual-state"),
      ]),
    );
    assert.equal(observed.actualWholeSessionOwner, true);
    assert.equal(observed.bridgeMethods, 4);
    assert.equal(observed.dispatches, 1);
    assert.equal(observed.cancelCallbacks, 2);
    assert.equal(observed.exactFilesDeleted, true);
    assert.equal(observed.formalFilePreserved, true);
  },
);
