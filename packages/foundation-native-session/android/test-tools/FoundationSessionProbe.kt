package org.foundation.session

import org.foundation.storage.*
import android.content.Context
import android.content.ContextWrapper
import java.io.File
import java.security.KeyStore
/** Non-exported app_process test entry. Uses a separate UID-local alias/root, never production state. */
object FoundationSessionProbe {
 @JvmStatic fun main(args:Array<String>) {
  require(args.size==2&&args[1].matches(Regex("[a-z0-9-]{1,50}")))
  val thread=Class.forName("android.app.ActivityThread").getMethod("systemMain").invoke(null)
  val system=thread.javaClass.getMethod("getSystemContext").invoke(thread) as Context
  val base=system.createPackageContext(args[0],Context.CONTEXT_IGNORE_SECURITY)
  run(base,args[1])
 }
 @JvmStatic fun run(base:Context,probeId:String) {
  require(probeId.matches(Regex("[a-z0-9-]{1,50}")))
  val directory=File(base.noBackupFilesDir,"session-probe-$probeId")
  val context=object:ContextWrapper(base){override fun getNoBackupFilesDir()=directory;override fun getPackageName()=base.packageName+".session-probe."+probeId}
  val alias="foundation.session.v2.aes.${context.packageName}"
  val store=FoundationSessionStore(context)
  try {
   check(runCatching{store.safeInteger(0.5)}.isFailure);check(runCatching{store.safeInteger(9007199254740992.0)}.isFailure)
   check(runCatching{store.environment("arbitrary")}.isFailure)
   store.locked { val value=store.read("boot-1","realm-1","development");val bad=org.json.JSONObject(value.toString());bad.getJSONObject("state").getJSONObject("fence").put("generation",0.5);check(runCatching{store.write(bad)}.isFailure)
    val pending=org.json.JSONObject(value.toString()).put("pending",org.json.JSONObject().put("kind","transition"));check(runCatching{store.write(pending)}.isFailure)
    store.write(value);check(store.read("boot-1","realm-1","development").getJSONObject("state").getString("phase")=="anonymous") }
   val ledger=File(directory,"foundation-session-v2/state.enc");val bytes=ledger.readBytes();check(!String(bytes).contains("generation"));val damaged=bytes.copyOf();damaged[damaged.lastIndex]=(damaged.last().toInt() xor 1).toByte();ledger.writeBytes(damaged)
   check(runCatching{store.locked{store.read("boot-1","realm-1","development")}}.isFailure);ledger.writeBytes(bytes)
   val ks=KeyStore.getInstance("AndroidKeyStore").apply{load(null)};check(ks.getKey(alias,null).encoded==null);ks.deleteEntry(alias)
   check(runCatching{store.locked{store.read("boot-1","realm-1","development")}}.isFailure)
   ledger.delete();check(runCatching{FoundationSessionStore(context).locked{FoundationSessionStore(context).read("boot-1","realm-1","development")}}.isFailure)
   println("PASS actual Android Keystore non-exportable AES-GCM, ciphertext tamper, missing key, missing initialized ledger; production state untouched")
  } finally {
   // This isolated provider probe owns only its synthetic package + installation.
   // Never enumerate/delete floors belonging to the application's real context.
   val keys=KeyStore.getInstance("AndroidKeyStore").apply{load(null)}
   val marker=File(directory,"foundation-session-v2/installation.id")
   if(!FoundationCommitAndroidFiles.isSymbolicLink(marker)&&marker.isFile&&marker.length()==36L){
    val installation=marker.readText(Charsets.US_ASCII)
    if(installation.matches(Regex("[a-f0-9-]{36}"))){
     val prefixes=listOf("foundation.commit.session.","foundation.session.network.retired.","foundation.session.debug.registry.").map{it+context.packageName+"."+installation+"."}
     keys.aliases().asSequence().toList().filter{key->prefixes.any{prefix->key.startsWith(prefix)&&key.removePrefix(prefix).matches(Regex("[1-9][0-9]{0,15}\\.[a-f0-9]{64}"))}}.forEach{keys.deleteEntry(it)}
    }
   }
   keys.deleteEntry(alias);directory.deleteRecursively()
  }
 }
}
