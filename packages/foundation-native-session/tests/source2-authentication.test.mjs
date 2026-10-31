import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { spawnSync } from "node:child_process";
const root = process.cwd();
function run(bin, args) {
  const result = spawnSync(bin, args, {
    cwd: root,
    encoding: "utf8",
    timeout: 120000,
  });
  assert.equal(result.status, 0, result.stderr || result.stdout);
  return result.stdout;
}
const gradle = path.join(os.homedir(), ".gradle/caches/modules-2/files-2.1");
function jar(relative) {
  const directory = path.join(gradle, relative);
  for (const hash of fs.readdirSync(directory)) {
    const file = fs
      .readdirSync(path.join(directory, hash))
      .find((x) => x.endsWith(".jar"));
    if (file) return path.join(directory, hash, file);
  }
  throw Error("Missing installed compiler dependency " + relative);
}
test("actual Kotlin Source2 provider/approval/typed-marker logic preserves native source and cold-successor semantics", () => {
  const temporary = fs.mkdtempSync(
    path.join(os.tmpdir(), "foundation-source2-auth-kotlin-"),
  );
  try {
    const compiler = [
      "org.jetbrains.kotlin/kotlin-compiler-embeddable/2.1.20",
      "org.jetbrains.kotlin/kotlin-stdlib/2.1.20",
      "org.jetbrains.kotlin/kotlin-script-runtime/2.1.20",
      "org.jetbrains.kotlin/kotlin-reflect/1.6.10",
      "org.jetbrains.intellij.deps/trove4j/1.0.20181211",
      "org.jetbrains.kotlinx/kotlinx-coroutines-core-jvm/1.8.0",
      "org.jetbrains/annotations/13.0",
    ].map(jar);
    const json = jar("org.json/json/20180813");
    const classes = path.join(temporary, "classes");
    fs.mkdirSync(classes);
    const source = path.join(temporary, "Source2Runner.kt");
    fs.writeFileSync(
      source,
      String.raw`package org.foundation.session
import org.json.JSONObject
import java.util.concurrent.TimeUnit
private val expiry=System.currentTimeMillis()+3600000L
private val bytes=byteArrayOf(2,3,4,5)
private fun source(auth:Boolean)=JSONObject().put("schema",2).put("state",JSONObject().put("phase",if(auth)"authenticated" else "anonymous").put("accountId",if(auth)"account" else JSONObject.NULL).put("expiresAt",if(auth)expiry else JSONObject.NULL).put("cleanupPending",false).put("fence",JSONObject().put("installation","installation").put("bootId","boot").put("realmId","realm").put("environment","development").put("generation",if(auth)1 else 0).put("revision",1))).put("credentials",if(auth)JSONObject().put("accessToken","private-source-access").put("refreshToken","private-source-refresh").put("expiresAt",expiry) else JSONObject.NULL).put("pending",JSONObject.NULL)
private fun capture(value:JSONObject,raw:ByteArray=bytes)=FoundationSessionSource2Authentication.Capture.read("org.example.source2",raw,value)
private fun failure(code:String,work:()->Unit){var failed=false;try{work()}catch(error:Exception){val actual=error.cause?:error;check(actual.message==code){"wrong safe error"};failed=true};check(failed){"expected rejection"}}
private class Provider(val wrong:Boolean=false):SessionSource2AuthenticationProvider {
 var calls=0
 override fun authenticate(request:SessionAuthenticationRequest,completion:SessionAuthenticationCompletion){error("ordinary auth/refresh was not requested")}
 override fun validateExistingSource(request:SessionSource2AuthenticationRequest,completion:SessionSource2AuthenticationCompletion){
  calls++;check(request.applicationId=="org.example.source2" && request.bootId=="boot" && request.realmId=="realm" && request.revision==1L && request.accountId=="account")
  check(!request.toString().contains(request.accessToken))
  check(request.javaClass.declaredFields.none{it.name.contains("ticket",true) || it.name.contains("candidate",true)})
  completion.verified(SessionVerifiedAuthentication(request.accountId,if(wrong)"different" else request.accessToken,request.expiresAt,request.refreshToken));completion.rejected()
 }
}
fun main(){
 val policy=FoundationSessionSource2Authentication
 val anonymous=source(false);val oldAnon=capture(anonymous)
 val anonApproval=policy.authorize(null,oldAnon).get(1,TimeUnit.SECONDS)
 val anonMarker=anonApproval.claim(capture(anonymous)).normalized(capture(anonymous,byteArrayOf(2,9,8))).forCandidate(JSONObject(anonymous.toString()).put("schema",3),policy.hash(byteArrayOf(2,9,8)))
 check(anonMarker.getString("mode")=="anonymous" && anonMarker.getString("originalCipherHash")==policy.hash(bytes))
 // A new guest's P remains valid after real native business logic has changed credentials.
 // This helper fixture supplies those later validated payloads; it grants no Current by itself.
 val authenticated=source(true);val currentAuth=JSONObject(authenticated.toString()).put("schema",3)
 policy.validateStable(anonMarker,currentAuth,anonMarker.getString("normalizedCipherHash"),false)
 failure("E_AUTHENTICATION_REJECTED"){policy.validateStable(anonMarker,currentAuth,anonMarker.getString("normalizedCipherHash"),true)}
 val provider=Provider();val original=capture(authenticated)
 val approved=policy.authorize(provider,original).get(1,TimeUnit.SECONDS);check(provider.calls==1)
 val binding=approved.claim(capture(authenticated)).normalized(capture(authenticated))
 val marker=binding.forCandidate(currentAuth,policy.hash(bytes));check(marker.getString("mode")=="authenticated")
 val refreshed=JSONObject(currentAuth.toString());refreshed.getJSONObject("credentials").put("accessToken","new-native-verified-access");refreshed.getJSONObject("state").getJSONObject("fence").put("revision",4)
 policy.validateStable(marker,refreshed,policy.hash(bytes),false)
 failure("E_AUTHENTICATION_REJECTED"){policy.validateCandidate(marker,refreshed,policy.hash(bytes))}
 failure("E_AUTHENTICATION_REJECTED"){approved.claim(capture(authenticated))}
 failure("E_AUTHENTICATION_PROVIDER_REQUIRED"){policy.authorize(null,original).get()}
 failure("E_AUTHENTICATION_REJECTED"){policy.authorize(Provider(true),original).get()}
 val stale=policy.authorize(provider,original).get();failure("E_STALE_FENCE"){stale.claim(capture(authenticated,byteArrayOf(2,0,0)))}
 failure("E_AUTHENTICATION_REJECTED"){stale.claim(capture(authenticated))}
 val changed=JSONObject(authenticated.toString());changed.getJSONObject("state").getJSONObject("fence").put("revision",2)
 val claim=policy.authorize(provider,original).get().claim(capture(authenticated));failure("E_STALE_FENCE"){claim.normalized(capture(changed))}
 failure("E_AUTHENTICATION_PROVIDER_REQUIRED"){policy.validateCandidate(null,currentAuth,policy.hash(bytes))}
 failure("E_AUTHENTICATION_PROVIDER_REQUIRED"){policy.validateStable(null,currentAuth,policy.hash(bytes),false)}
 policy.validateCandidate(null,JSONObject(anonymous.toString()).put("schema",3),policy.hash(bytes))
 val bad=JSONObject(marker.toString()).put("extra",true);var rejected=false;try{policy.validateMarker(bad)}catch(_:Exception){rejected=true};check(rejected)
 var late:SessionSource2AuthenticationCompletion?=null
 val slow=object:SessionSource2AuthenticationProvider {override fun authenticate(r:SessionAuthenticationRequest,c:SessionAuthenticationCompletion){error("unexpected")};override fun validateExistingSource(r:SessionSource2AuthenticationRequest,c:SessionSource2AuthenticationCompletion){late=c}}
 val waiting=policy.authorize(slow,original,10);failure("E_AUTHENTICATION_REJECTED"){waiting.get(1,TimeUnit.SECONDS)}
 late?.verified(SessionVerifiedAuthentication("account","private-source-access",expiry,"private-source-refresh"));check(waiting.isCompletedExceptionally)
 println("source2-auth-native-policy:PASS")
}
`,
    );
    const native = path.join(
      root,
      "packages/foundation-native-session/android/src/main/java/org/foundation/session",
    );
    const storage = path.join(
      root,
      "packages/foundation-native-storage/android/src/main/java/org/foundation/storage",
    );
    const cp = [compiler[1], compiler.at(-1), json].join(":");
    run(
      "/opt/homebrew/opt/openjdk@17/libexec/openjdk.jdk/Contents/Home/bin/java",
      [
        "-cp",
        compiler.join(":"),
        "org.jetbrains.kotlin.cli.jvm.K2JVMCompiler",
        "-no-stdlib",
        "-no-reflect",
        "-classpath",
        cp,
        "-d",
        classes,
        path.join(native, "SessionAuthentication.kt"),
        path.join(native, "SessionSource2Authentication.kt"),
        path.join(storage, "FoundationResourceJsonV3.kt"),
        path.join(storage, "ResourceSessionAuthorityV3.kt"),
        source,
      ],
    );
    assert.match(
      run(
        "/opt/homebrew/opt/openjdk@17/libexec/openjdk.jdk/Contents/Home/bin/java",
        ["-cp", classes + ":" + cp, "org.foundation.session.Source2RunnerKt"],
      ),
      /source2-auth-native-policy:PASS/,
    );
  } finally {
    fs.rmSync(temporary, { recursive: true, force: true });
  }
});
