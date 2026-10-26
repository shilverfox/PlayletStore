package org.foundation.files

import com.facebook.react.bridge.*
import java.io.File
import java.nio.file.Files
import java.util.Base64

private fun ok(work:(TestPromise)->Unit):Any? {val p=TestPromise();work(p);p.await();check(p.code==null){"Unexpected ${p.code}"};return p.value}
private fun denied(code:String="file",work:(TestPromise)->Unit) {val p=TestPromise();work(p);p.await();check(p.code==code){"Expected $code got ${p.code}"}}
fun main(args:Array<String>) {
 val scenario=args[0];val directory=File(args[1]).apply{mkdirs()};val context=ReactApplicationContext(directory)
 val root=File(context.filesDir,"foundation")
 val module=FoundationFilesModule(context)
 fun file(path:String,value:String="old"):File = File(root,path).apply{parentFile.mkdirs();writeText(value)}
 try {
 when(scenario) {
  "smallfile" -> {
   val value=Base64.getEncoder().encodeToString("hello".toByteArray())
   ok{module.writeBase64("data/a",value,it)};check(ok{module.readBase64("data/a",it)}==value)
   denied{module.writeBase64("data/a",value,it)};check(file("data/dir/keep").exists())
   denied{module.remove("data/dir",it)};ok{module.remove("data/a",it)};denied{module.readBase64("data/a",it)}
   ok{module.remove("data/a",it)}
  }
  "limits" -> {
   denied{module.writeBase64("data/too-large","A".repeat(1398105),it)}
   denied{module.writeTextAtomic("pointers/big","x".repeat(1048577),it)}
   val large=file("data/large");large.writeBytes(ByteArray(1048577));denied{module.readBase64("data/large",it)};denied{module.readText("data/large",it)}
  }
  "paths" -> {
   for(path in listOf("","../escape","/absolute","a/../b","a//b","a/./b","a\\b","a/-b","a/space x")) denied{module.readBase64(path,it)}
   val outside=File(directory,"outside").apply{mkdirs()};File(outside,"secret").writeText("safe")
   Files.createSymbolicLink(File(root,"linked").toPath(),outside.toPath())
   denied{module.readBase64("linked/secret",it)};denied{module.writeBase64("linked/new","eA==",it)}
   check(File(outside,"secret").readText()=="safe");check(!File(outside,"new").exists())
  }
  "root-symlink" -> {
   check(root.delete());val outside=File(directory,"other").apply{mkdirs()}
   Files.createSymbolicLink(root.toPath(),outside.toPath());denied{module.readText("pointers/a",it)}
  }
  "text" -> {
   check(ok{module.readText("pointers/missing",it)}==null)
   for(path in listOf("pointers/main","staging/module/state","journals/mod-1.json","installed/module/signed-artifact.json")) {
    ok{module.writeTextAtomic(path,"one",it)};ok{module.writeTextAtomic(path,"two",it)};check(ok{module.readText(path,it)}=="two")
   }
   denied{module.writeTextAtomic("installed/module/code.js","bad",it)};denied{module.writeTextAtomic("journals/nested/a.json","bad",it)}
   file("pointers/bad").writeBytes(byteArrayOf(0xc3.toByte(),0x28));denied{module.readText("pointers/bad",it)}
   check(root.walkTopDown().none{it.name.endsWith(".tmp")})
  }
  "commit" -> {
   file("staging/from","new");file("pointers/current","old")
   ok{module.commit("staging/from","pointers/current",it)};check(File(root,"pointers/current").readText()=="new");check(!File(root,"staging/from").exists())
   val outside=file("data/outside","keep");Files.createSymbolicLink(File(root,"pointers/link").toPath(),outside.toPath())
   file("staging/other","other");denied{module.commit("staging/other","pointers/link",it)};check(outside.readText()=="keep")
  }
  "installer" -> {
   ok{module.mkdir("staging/a",it)};denied{module.mkdir("staging/a",it)};denied{module.mkdir("installed/new",it)}
   file("installed/a/main.js","code");check((ok{module.fileUrl("installed/a/main.js",it)} as String).startsWith("file:"))
   denied{module.fileUrl("staging/a/main.js",it)};denied{module.fileUrl("installed/a",it)}
   denied{module.moveDirectory("installed/a","installed/b",it)}
   denied{module.moveDirectory("staging/a","installed/a",it)}
   file("quarantine/old/data");ok{module.removeTree("quarantine/old",it)};check(!File(root,"quarantine/old").exists())
   file("journals/old.json");ok{module.removeTree("journals/old.json",it)}
   for(path in listOf("installed/a","staging","quarantine","pointers/main","journals/nested/a.json"))denied{module.removeTree(path,it)}
  }
  "inventory" -> {
   file("staging/a/x");file("staging/a/b/y")
   val children=ok{module.listChildren("staging/a",it)} as WritableArray;check(children.data.size==2)
   val listing=ok{module.list("staging/a",it)} as WritableArray;check(listing.data.size==2)
   check((ok{module.listChildren("staging/missing",it)} as WritableArray).data.isEmpty())
   check((ok{module.freeBytes(it)} as Double)>0)
   val outside=File(directory,"outside").apply{mkdirs()};Files.createSymbolicLink(File(root,"staging/a/link").toPath(),outside.toPath())
   denied{module.listChildren("staging/a",it)};denied{module.list("staging/a",it)};denied{module.removeTree("staging/a",it)}
   check(File(root,"staging/a/x").exists())
  }
  "debug-default" -> {file("installed/debug/ns/module/keep");denied{module.clearDebugNamespace("debug/ns/module",it)};check(File(root,"installed/debug/ns/module/keep").exists())}
  "debug-enabled" -> {
   val internal=FoundationFilesModule(context,FilesHostConfiguration(true))
   try {
    file("installed/debug/ns/module/main.js");file("pointers/debug/ns/module/state");file("installed/production/main.js")
    for(path in listOf("production/ns/module","debug/ns","debug/../module","debug/ns/module/extra"))denied{internal.clearDebugNamespace(path,it)}
    ok{internal.clearDebugNamespace("debug/ns/module",it)};check(!File(root,"installed/debug/ns/module").exists());check(!File(root,"pointers/debug/ns/module").exists());check(File(root,"installed/production/main.js").exists())
   } finally {internal.invalidate()}
  }
  "lock-input" -> {
   for(name in listOf("","../bad","-bad","a".repeat(65)))denied("E_LOCK"){module.acquireModuleLock(name,100.0,it)}
   for(ms in listOf(Double.NaN,Double.POSITIVE_INFINITY,0.0,60001.0,1.5))denied("E_LOCK"){module.acquireModuleLock("valid",ms,it)}
   denied{module.releaseModuleLock("unknown",it)}
  }
  "lock-serial" -> {
   val other=FoundationFilesModule(context)
   try {
    val token=ok{module.acquireModuleLock("module",1000.0,it)} as String
    val pending=TestPromise();other.acquireModuleLock("module",2000.0,pending);Thread.sleep(80);check(pending.settlements.get()==0)
    ok{module.releaseModuleLock(token,it)};pending.await();check(pending.code==null);ok{other.releaseModuleLock(pending.value as String,it)}
   } finally {other.invalidate()}
  }
  "lock-timeout" -> {
   val token=ok{module.acquireModuleLock("module",1000.0,it)} as String
   denied("E_LOCK"){module.acquireModuleLock("module",80.0,it)};ok{module.releaseModuleLock(token,it)}
   denied{module.releaseModuleLock(token,it)}
  }
  "lock-process" -> {
   fun child(expect:String) {
    val process=ProcessBuilder(File(System.getProperty("java.home"),"bin/java").path,"-cp",System.getProperty("java.class.path"),"org.foundation.files.AndroidFilesContractKt","lock-child",directory.path,expect).redirectErrorStream(true).start()
    val output=process.inputStream.bufferedReader().readText();check(process.waitFor()==0){output};check(output.startsWith("PASS")){output}
   }
   val token=ok{module.acquireModuleLock("process",1000.0,it)} as String;child("blocked");ok{module.releaseModuleLock(token,it)};child("available")
  }
  "lock-child" -> {if(args[2]=="blocked")denied("E_LOCK"){module.acquireModuleLock("process",80.0,it)} else {val token=ok{module.acquireModuleLock("process",500.0,it)} as String;ok{module.releaseModuleLock(token,it)}}}
  "invalidate" -> {
   ok{module.acquireModuleLock("close",1000.0,it)}
   val pending=TestPromise();module.acquireModuleLock("close",2000.0,pending);Thread.sleep(60);module.invalidate();pending.await();check(pending.code=="E_LOCK")
   denied("E_LOCK"){module.acquireModuleLock("late",1000.0,it)};denied{module.readText("pointers/late",it)}
   val other=FoundationFilesModule(context);try {val token=ok{other.acquireModuleLock("close",1000.0,it)} as String;ok{other.releaseModuleLock(token,it)}}finally{other.invalidate()}
  }
  "package" -> {
   for(enabled in listOf(false,true)) {
    val pkg=if(enabled)FoundationFilesPackage(FilesHostConfiguration(true)) else FoundationFilesPackage()
    check(pkg.createViewManagers(context).isEmpty());val modules=pkg.createNativeModules(context);check(modules.size==1)
    val actual=modules[0] as FoundationFilesModule;try{check(actual.getName()=="FoundationFiles");if(enabled)ok{actual.clearDebugNamespace("debug/ns/module",it)}else denied{actual.clearDebugNamespace("debug/ns/module",it)}}finally{actual.invalidate()}
   }
  }
  else -> error(scenario)
 }
 println("PASS $scenario")
 } finally {module.invalidate()}
}
