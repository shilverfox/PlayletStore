import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawnSync } from 'node:child_process';

const root = path.resolve(import.meta.dirname, '../../..');
function jar(directory) {
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    const file = path.join(directory, entry.name);
    if (entry.isFile() && file.endsWith('.jar')) return file;
    if (entry.isDirectory()) { const found = jar(file); if (found) return found; }
  }
  return undefined;
}
function run(java, args) {
  const result = spawnSync(java, args, { encoding: 'utf8', timeout: 120000 });
  assert.equal(result.status, 0, result.stderr || result.stdout);
  return result.stdout;
}
// Runs the actual Image owner/head and shared strict parser/authority classes.
// The explicit in-memory ledger and physical ports exercise the state machine;
// this is not evidence of Android Keystore/WAL, decoder or native UI operation.
test('Android actual Image V3 owner fences production, preserves migration and settles cleanup', () => {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'image-v3-domain-'));
  try {
    const cache = path.join(os.homedir(), '.gradle/caches/modules-2/files-2.1');
    const jars = [
      'org.jetbrains.kotlin/kotlin-compiler-embeddable/2.1.20',
      'org.jetbrains.kotlin/kotlin-stdlib/2.1.20',
      'org.jetbrains.kotlin/kotlin-script-runtime/2.1.20',
      'org.jetbrains.kotlin/kotlin-reflect/1.6.10',
      'org.jetbrains.intellij.deps/trove4j/1.0.20181211',
      'org.jetbrains.kotlinx/kotlinx-coroutines-core-jvm/1.8.0',
      'org.jetbrains/annotations/13.0',
    ].map(c => jar(path.join(cache, c)));
    const json = jar(path.join(cache, 'org.json/json/20180813'));
    const java = process.env.FOUNDATION_NATIVE_TEST_JAVA ??
      (process.env.JAVA_HOME ? path.join(process.env.JAVA_HOME, 'bin/java') : 'java');
    const write = (name, value) => {
      const file = path.join(work, name); fs.writeFileSync(file, value); return file;
    };
    const context = write('Context.kt', `package android.content
class Context(val packageName:String)
`);
    const ports = write('Ledger.kt', `package org.foundation.image
import android.content.Context
import org.json.JSONObject
import org.foundation.storage.FoundationResourceJsonV3
interface InstallationProvider
fun verifiedInstallationV3(context:Context, provider:InstallationProvider)="install"
internal class FoundationImageIdentityLedger(context:Context, provider:InstallationProvider, headV3:Boolean) {
 companion object {val heads=mutableMapOf<String,JSONObject>();var writes=0}
 private val key=context.packageName
 fun <T> exclusive(work:()->T):T=work()
 fun readHeadV3():JSONObject?=heads[key]?.let{FoundationResourceJsonV3.copy(it)}
 fun writeHeadV3(head:JSONObject) {heads[key]=FoundationResourceJsonV3.copy(head);writes++}
}
`);
    const runner = write('Runner.kt', `package org.foundation.image
import android.content.Context
import org.json.*
import org.foundation.storage.*
fun reject(work:()->Unit) {var rejected=false;try{work()}catch(e:Exception){rejected=true};check(rejected)}
class Authority:ResourceSessionAuthorityV3,ResourceSessionPublicationV3 {
 var current=ResourceIdentityV3("install","app","production","account",1)
 var fence=ResourceFenceV3("install","boot","realm","production",1,1)
 var closed=0L;var active=false;var module=true;var pins:List<ResourceIdentityV3>?=listOf(current)
 val slots=mutableMapOf<String,ResourceEnrollmentV3>();var confirmations=0;var recorded=0
 private fun <T> call(kind:ResourceAuthorizationKindV3,id:ResourceIdentityV3,f:ResourceFenceV3,t:String?,work:(ResourceSessionScopeV3)->T):T {
  check(!active&&f==fence)
  check(if(kind==ResourceAuthorizationKindV3.CLEANUP)id.generation<=closed else id==current)
  active=true
  try{return ResourceSessionScopeV3.runAuthorized(kind,id,f,t,closed,slots,
   {check(module){"DENIED"}}, {error("not storage")}, publication=this,retainedPins=pins,work=work)}finally{active=false}
 }
 override fun <T> withObservation(f:ResourceFenceV3,w:(ResourceSessionScopeV3)->T)=call(ResourceAuthorizationKindV3.OBSERVATION,current,f,null,w)
 override fun <T> withEnrollment(i:ResourceIdentityV3,f:ResourceFenceV3,w:(ResourceSessionScopeV3)->T)=call(ResourceAuthorizationKindV3.ENROLLMENT,i,f,null,w)
 override fun <T> withCurrent(i:ResourceIdentityV3,f:ResourceFenceV3,w:(ResourceSessionScopeV3)->T)=call(ResourceAuthorizationKindV3.CURRENT,i,f,null,w)
 override fun <T> withCandidate(i:ResourceIdentityV3,f:ResourceFenceV3,t:String,w:(ResourceSessionScopeV3)->T)=call(ResourceAuthorizationKindV3.CANDIDATE,i,f,t,w)
 override fun <T> withCleanup(i:ResourceIdentityV3,f:ResourceFenceV3,t:String,w:(ResourceSessionScopeV3)->T)=call(ResourceAuthorizationKindV3.CLEANUP,i,f,t,w)
 override fun recordEnrollment(d:String,h:String) {
  check(active);val slot=JSONObject(h).getJSONObject("environments").getJSONObject(current.environment)
  slots[d]=ResourceEnrollmentV3(slot.getString("coverageId"),current.environment,slot.getLong("startGeneration"));recorded++
 }
 override fun recordAdmission(d:String,h:String){check(active);recorded++}
 override fun recordCleanupConfirmation(d:String,h:String,b:String){check(active);confirmations++}
 override fun cachedCleanupConfirmation(d:String):ResourceNativeConfirmationV3?=null
}
class Physical(val authority:Authority):FoundationImageDomainV3.PhysicalResources {
 var settled=true;var retires=0;var removed=0;var legacy:JSONObject?=null
 override fun retire(identity:ResourceIdentityV3){retires++}
 override fun isSettled(identity:ResourceIdentityV3)=settled
 override fun restartRequired(identity:ResourceIdentityV3)=false
 override fun remove(payload:JSONObject){removed++}
 override fun <T> withLegacySnapshot(work:(JSONObject?)->T):T{check(!authority.active);return work(legacy)}
 override fun metadataPruned(identity:ResourceIdentityV3){check(settled)}
}
fun main(){
 val a=Authority();val physical=Physical(a);val owner=FoundationImageDomainV3(Context("app"),object:InstallationProvider{},a,Any(),physical)
 check(owner.inspectHead()==null);check(FoundationImageIdentityLedger.writes==0)
 owner.enroll(a.current,a.fence);check(a.recorded==1)
 val initial=owner.inspectHead()!!;val coverage=initial.getJSONObject("environments").getJSONObject("production")
 check(coverage.getLong("startGeneration")==1L&&coverage.getLong("retiredThrough")==0L)
 reject{owner.withCurrent(a.current,a.fence,"module"){}}
 for(d in RESOURCE_DOMAINS_V3)a.slots[d]=ResourceEnrollmentV3(if(d=="image")coverage.getString("coverageId") else d,"production",1)
 val before=FoundationImageIdentityLedger.writes;a.module=false
 reject{owner.withCurrent(a.current,a.fence,"module"){}};check(FoundationImageIdentityLedger.writes==before);a.module=true
 reject{owner.withCurrent(a.current,a.fence,"module",validate={error("invalid request")}){}}
 check(FoundationImageIdentityLedger.writes==before)
 val lease=owner.withCurrent(a.current,a.fence,"module"){it}
 owner.pinTemporary(lease,".incoming-00000000-0000-0000-0000-000000000000",true)
 check(owner.inspectHead()!!.getJSONArray("live").getJSONObject(0).getJSONObject("payload").getJSONArray("temporaryFiles").length()==1)
 reject{owner.pinTemporary(lease,"../outside",true)}
 val previous=a.current;a.current=previous.copy(generation=2);a.fence=a.fence.copy(generation=2,revision=2);a.closed=1;a.pins=listOf(a.current,previous)
 reject{owner.withLease(lease){}}
 physical.settled=false;owner.beginCleanup(previous,a.fence,"ticket")
 check(physical.retires==1&&owner.completeCleanup(previous,a.fence,"ticket").getString("status")=="pending"&&a.confirmations==0)
 physical.settled=true
 check(owner.completeCleanup(previous,a.fence,"ticket").getString("basis")=="physical")
 check(physical.removed==1&&a.confirmations==1)
 check(owner.compact(a.fence).getString("status")=="deferred")
 a.pins=null;reject{owner.compact(a.fence)}
 a.pins=listOf(a.current);check(owner.compact(a.fence).getLong("retiredThrough")==1L)
 check(owner.inspectHead()!!.getJSONArray("live").length()==0)
 check(owner.inspectRetired(a.fence,1).getString("status")=="retired-covered")
 val raw=FoundationResourceJsonV3.canonical(initial).replace("\\\"revision\\\":1","\\\"revision\\\":1,\\\"revision\\\":1")
 reject{FoundationResourceJsonV3.parse(raw.toByteArray())}
 println("V3 native owner: enrollment, native gate, validation, temp pins, stale lease, pending/physical cleanup, retained compaction and strict JSON passed")
}
`);
    const storage = path.join(root, 'packages/foundation-native-storage/android/src/main/java/org/foundation/storage');
    const image = path.join(root, 'packages/foundation-native-image/android/src/main/java/org/foundation/image');
    const cp = [jars[1], jars.at(-1), json].join(':');
    const classes = path.join(work, 'classes');
    run(java, ['-cp', jars.join(':'), 'org.jetbrains.kotlin.cli.jvm.K2JVMCompiler',
      '-no-stdlib', '-no-reflect', '-classpath', cp, '-d', classes, context, ports,
      path.join(storage, 'ResourceSessionAuthorityV3.kt'), path.join(storage, 'FoundationResourceJsonV3.kt'),
      path.join(image, 'FoundationImageDomainHeadV3.kt'), path.join(image, 'FoundationImageDomainV3.kt'), runner]);
    const output = run(java, ['-cp', `${classes}:${cp}`, 'org.foundation.image.RunnerKt']);
    assert.match(output, /retained compaction and strict JSON passed/);
  } finally { fs.rmSync(work, { recursive: true, force: true }); }
});
