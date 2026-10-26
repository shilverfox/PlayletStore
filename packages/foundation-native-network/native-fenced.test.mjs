import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { spawn, spawnSync } from "node:child_process";
import {
  mkdtempSync,
  readFileSync,
  writeFileSync,
  readdirSync,
  rmSync,
  existsSync,
  realpathSync,
} from "node:fs";
import path from "node:path";
import os from "node:os";
import { fileURLToPath } from "node:url";
const ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../..",
);
const enabled = process.env.FOUNDATION_NATIVE_FENCED_TESTS === "1";
const base = path.join(os.homedir(), ".gradle/caches/modules-2/files-2.1");
const firstJar = (directory) => {
  for (const item of readdirSync(directory, { withFileTypes: true })) {
    const file = path.join(directory, item.name);
    if (item.isFile() && file.endsWith(".jar")) return file;
    if (item.isDirectory()) {
      const found = firstJar(file);
      if (found) return found;
    }
  }
};
const fence = {
  installation: "installation-a",
  bootId: "boot-a",
  realmId: "realm-a",
  environment: "development",
  generation: 7,
  revision: 9,
};
const identity = {
  installation: fence.installation,
  appId: "com.boilerplate",
  environment: "development",
  accountId: "account-a",
  generation: 7,
};
const state = {
  fence,
  accountId: "account-a",
  phase: "authenticated",
  cleanupPending: false,
  expiresAt: 200000,
};
const credentials = {
  accessToken: "synthetic-native-only-a",
  expiresAt: 200000,
};
const copy = structuredClone;
function cases() {
  const valid = {
    identity: copy(identity),
    fence: copy(fence),
    state: copy(state),
    credentials: copy(credentials),
    retired: [],
    headers: {},
    authentication: "native-session",
    binaryAppId: "com.boilerplate",
    now: 100000,
  };
  const rows = [];
  const add = (name, mutate, expected, operation = "authorize") => {
    const value = copy(valid);
    mutate(value);
    rows.push({ name, ...value, operation, expected });
  };
  add("authenticated", () => {}, "allow-native");
  add("none-authenticated", (v) => (v.authentication = "none"), "allow-none");
  add(
    "anonymous-none",
    (v) => {
      v.identity.accountId = null;
      v.state.accountId = null;
      v.state.phase = "anonymous";
      v.state.expiresAt = null;
      v.credentials = null;
      v.authentication = "none";
    },
    "allow-none",
  );
  add(
    "anonymous-authentication",
    (v) => {
      v.identity.accountId = null;
      v.state.accountId = null;
      v.state.phase = "anonymous";
      v.state.expiresAt = null;
      v.credentials = null;
    },
    "E_AUTH_REQUIRED",
  );
  for (const key of Object.keys(fence))
    add(
      "stale-" + key,
      (v) =>
        (v.fence[key] =
          typeof v.fence[key] === "number"
            ? v.fence[key] + 1
            : key === "environment"
              ? "staging"
              : "other"),
      "E_STALE_FENCE",
    );
  for (const key of [
    "installation",
    "accountId",
    "generation",
    "environment",
    "appId",
  ])
    add(
      "identity-" + key,
      (v) =>
        (v.identity[key] =
          typeof v.identity[key] === "number"
            ? v.identity[key] + 1
            : key === "environment"
              ? "staging"
              : "other"),
      "E_STALE_FENCE",
    );
  add(
    "none-stale-generation",
    (v) => {
      v.identity.generation = 6;
      v.authentication = "none";
    },
    "E_STALE_FENCE",
  );
  add(
    "transitioning",
    (v) => (v.state.phase = "transitioning"),
    "E_STALE_FENCE",
  );
  add(
    "cleanup-pending",
    (v) => (v.state.cleanupPending = true),
    "E_STALE_FENCE",
  );
  add(
    "expired-session",
    (v) => (v.state.expiresAt = 99999),
    "E_SESSION_EXPIRED",
  );
  add(
    "expired-credentials",
    (v) => (v.credentials.expiresAt = 99999),
    "E_SESSION_EXPIRED",
  );
  add("credential-required", (v) => (v.credentials = null), "E_AUTH_REQUIRED");
  add(
    "invalid-native-token",
    (v) => (v.credentials.accessToken = "line\nbreak"),
    "E_AUTH_REQUIRED",
  );
  const identityKey = createHash("sha256")
    .update(
      JSON.stringify(
        Object.fromEntries(
          Object.entries(identity).sort(([a], [b]) => a.localeCompare(b)),
        ),
      ),
    )
    .digest("hex");
  add(
    "retired-authenticated",
    (v) => (v.retired = [identityKey]),
    "E_IDENTITY_RETIRED",
  );
  add(
    "retired-none",
    (v) => {
      v.retired = [identityKey];
      v.authentication = "none";
    },
    "E_IDENTITY_RETIRED",
  );
  for (const name of [
    "Authorization",
    "authorization",
    "AUTHORIZATION",
    "aUtHoRiZaTiOn",
  ])
    add(
      "js-header-" + name,
      (v) => (v.headers = { [name]: "not-native-secret" }),
      "E_INVALID_REQUEST",
    );
  add(
    "retire-exact-replay",
    (v) => {
      v.retired = [identityKey];
      v.previous = null;
    },
    "retired-replay",
    "retire",
  );
  add(
    "foreign-binary",
    (v) => (v.binaryAppId = "other.binary"),
    "E_STALE_FENCE",
  );
  add(
    "boolean-generation",
    (v) => (v.fence.generation = true),
    "E_INVALID_REQUEST",
  );
  add(
    "extra-fence-field",
    (v) => (v.fence.token = "forbidden"),
    "E_INVALID_REQUEST",
  );
  add(
    "missing-identity-field",
    (v) => delete v.identity.accountId,
    "E_INVALID_REQUEST",
  );
  add(
    "unsafe-generation",
    (v) => (v.identity.generation = 9007199254740992),
    "E_INVALID_REQUEST",
  );
  add(
    "retire-native-previous",
    (v) => {
      v.previous = copy(v.state);
      v.state.fence.generation = 8;
      v.state.accountId = null;
      v.state.phase = "transitioning";
    },
    "retired-new",
    "retire",
  );
  add(
    "retire-new-current-forbidden",
    (v) => (v.previous = null),
    "E_STALE_FENCE",
    "retire",
  );
  add(
    "retire-wrong-account",
    (v) => {
      v.previous = copy(v.state);
      v.previous.accountId = "other";
    },
    "E_STALE_FENCE",
    "retire",
  );
  return rows;
}
function kotlin(value) {
  if (value === null) return "null";
  if (typeof value === "string")
    return JSON.stringify(value).replaceAll("$", "\\$");
  if (typeof value === "number") return String(value) + ".0";
  if (typeof value === "boolean") return String(value);
  if (Array.isArray(value))
    return "listOf<Any?>(" + value.map(kotlin).join(",") + ")";
  return (
    "mapOf<String,Any?>(" +
    Object.entries(value)
      .map(([key, v]) => kotlin(key) + " to " + kotlin(v))
      .join(",") +
    ")"
  );
}
function command(program, args, options = {}) {
  const r = spawnSync(program, args, {
    encoding: "utf8",
    cwd: ROOT,
    ...options,
  });
  assert.equal(r.status, 0, r.stderr || r.stdout);
  return r.stdout.trim();
}
let prepared;
function prepare() {
  if (prepared) return prepared;
  const directory = mkdtempSync(
    path.join(realpathSync(os.tmpdir()), "native-fenced-"),
  );
  process.once("exit", () =>
    rmSync(directory, { recursive: true, force: true }),
  );
  const rows = cases(),
    corpus = path.join(directory, "cases.json");
  writeFileSync(corpus, JSON.stringify(rows));
  const jars = [
    "org.jetbrains.kotlin/kotlin-compiler-embeddable/2.1.20",
    "org.jetbrains.kotlin/kotlin-stdlib/2.1.20",
    "org.jetbrains.kotlin/kotlin-script-runtime/2.1.20",
    "org.jetbrains.kotlin/kotlin-reflect/1.6.10",
    "org.jetbrains.intellij.deps/trove4j/1.0.20181211",
    "org.jetbrains.kotlinx/kotlinx-coroutines-core-jvm/1.8.0",
    "org.jetbrains/annotations/13.0",
  ].map((p) => firstJar(path.join(base, p)));
  const java =
    process.env.FOUNDATION_NATIVE_TEST_JAVA ??
    "/opt/homebrew/opt/openjdk@17/libexec/openjdk.jdk/Contents/Home/bin/java";
  const kotlinRunner = path.join(directory, "Runner.kt");
  writeFileSync(
    kotlinRunner,
    `package com.boilerplate
import org.foundation.http.*
fun main(){
 val rows=${kotlin(rows)}
 for(raw in rows){ val c=raw as Map<String,Any?>;val identity=c["identity"] as Map<String,Any?>;val state=c["state"] as Map<String,Any?>;var result="";
 try {FoundationNetworkFenceGuard.headers(c["headers"] as Map<String,Any?>);val retired=(c["retired"] as List<String>).toSet();if(c["operation"]=="retire")result=if(FoundationNetworkFenceGuard.retirementIsNew(identity,state,c["previous"] as? Map<String,Any?>,retired,c["binaryAppId"] as String))"retired-new" else "retired-replay"
 else result=if(FoundationNetworkFenceGuard.authorize(identity,c["fence"] as Map<String,Any?>,c["authentication"] as String,state,c["credentials"] as? Map<String,Any?>,retired,c["binaryAppId"] as String,(c["now"] as Number).toLong())==null)"allow-none" else "allow-native"}
 catch(e:NetworkFenceException){result=e.code}
 println(c["name"].toString()+":"+result)
 }
 println("KEY:"+FoundationNetworkFenceGuard.key(${kotlin(identity)}))
 val first=FoundationNetworkFenceGuard.key(${kotlin(identity)});val second="b".repeat(64)
 val latest=listOf(first,second);val floor=FoundationNetworkFenceGuard.retirementDigest(latest)
 FoundationNetworkFenceGuard.verifyRetirementFloor(emptyList(),null)
 FoundationNetworkFenceGuard.verifyRetirementFloor(latest,floor)
 fun rejected(rows:List<String>,digest:String?){var blocked=false;try{FoundationNetworkFenceGuard.verifyRetirementFloor(rows,digest)}catch(e:NetworkFenceException){check(e.code=="E_SESSION_UNAVAILABLE");blocked=true};check(blocked)}
 rejected(listOf(first),floor) // Restore a valid but older encrypted session payload.
 rejected(latest,null) // Missing Keystore floor cannot bootstrap over existing receipts.
 rejected(emptyList(),floor) // A deleted retirement set is not an empty initial installation.
 rejected(listOf(first,first),floor)
 rejected(listOf("bad-key"),floor)
 rejected(latest,"broken")
 println("FLOOR:pass")
}`,
  );
  const classes = path.join(directory, "classes");
  command(java, [
    "-cp",
    jars.join(":"),
    "org.jetbrains.kotlin.cli.jvm.K2JVMCompiler",
    "-no-stdlib",
    "-no-reflect",
    "-classpath",
    jars[1] + ":" + jars.at(-1),
    "-d",
    classes,
    path.join(
      ROOT,
      "packages/foundation-native-http/android/src/main/java/org/foundation/http/FoundationNetworkFenceGuard.kt",
    ),
    kotlinRunner,
  ]);
  const objc = path.join(directory, "Runner.mm"),
    binary = path.join(directory, "runner");
  writeFileSync(
    objc,
    `#import "FoundationNetworkFenceGuard.h"
#include <sys/file.h>
#include <sys/stat.h>
#include <fcntl.h>
#include <unistd.h>
static id parse(NSString *file){int fd=open(file.fileSystemRepresentation,O_RDONLY|O_NOFOLLOW);FNCheck(fd>=0,@"E_SESSION_UNAVAILABLE");@try{struct stat s;FNCheck(fstat(fd,&s)==0&&S_ISREG(s.st_mode)&&s.st_size>0&&s.st_size<1048576,@"E_SESSION_UNAVAILABLE");NSMutableData *d=[NSMutableData dataWithLength:s.st_size];FNCheck(read(fd,d.mutableBytes,d.length)==d.length,@"E_SESSION_UNAVAILABLE");id v=[NSJSONSerialization JSONObjectWithData:d options:NSJSONReadingMutableContainers error:nil];FNCheck(v!=nil,@"E_SESSION_UNAVAILABLE");return v;}@finally{close(fd);}}
static void save(NSString *file,id value){NSData *d=[NSJSONSerialization dataWithJSONObject:value options:NSJSONWritingSortedKeys error:nil];NSString *tmp=[file stringByAppendingFormat:@".%@",NSUUID.UUID.UUIDString];int fd=open(tmp.fileSystemRepresentation,O_WRONLY|O_CREAT|O_EXCL|O_NOFOLLOW,0600);FNCheck(fd>=0,@"E_SESSION_UNAVAILABLE");FNCheck(write(fd,d.bytes,d.length)==d.length&&fsync(fd)==0,@"E_SESSION_UNAVAILABLE");close(fd);FNCheck(rename(tmp.fileSystemRepresentation,file.fileSystemRepresentation)==0,@"E_SESSION_UNAVAILABLE");int dir=open(file.stringByDeletingLastPathComponent.fileSystemRepresentation,O_RDONLY|O_DIRECTORY);FNCheck(dir>=0&&fsync(dir)==0,@"E_SESSION_UNAVAILABLE");close(dir);}
int main(int argc,char **argv){@autoreleasepool{ @try {
 NSString *operation=@(argv[1]);
 if([operation isEqual:@"corpus"]){for(NSDictionary *c in parse(@(argv[2]))){NSString *result;@try{FNJSHeaders(c[@"headers"]);NSSet *retired=[NSSet setWithArray:c[@"retired"]];if([c[@"operation"]isEqual:@"retire"])result=FNRetirementIsNew(c[@"identity"],c[@"state"],c[@"previous"]==NSNull.null?nil:c[@"previous"],retired,c[@"binaryAppId"])?@"retired-new":@"retired-replay";else result=FNAuthorize(c[@"identity"],c[@"fence"],c[@"authentication"],c[@"state"],c[@"credentials"]==NSNull.null?nil:c[@"credentials"],retired,c[@"binaryAppId"],[c[@"now"]unsignedLongLongValue])?@"allow-native":@"allow-none";}@catch(NSException *e){result=e.reason;}printf("%s:%s\\n",[c[@"name"]UTF8String],result.UTF8String);}NSDictionary *first=[parse(@(argv[2]))firstObject];printf("KEY:%s\\n",FNIdentityKey(first[@"identity"]).UTF8String);return 0;}
 NSString *directory=@(argv[2]),*file=[directory stringByAppendingPathComponent:@"model.json"],*lock=[directory stringByAppendingPathComponent:@"state.lock"];
 int fd=open(lock.fileSystemRepresentation,O_CREAT|O_RDWR|O_NOFOLLOW,0600);FNCheck(fd>=0&&flock(fd,LOCK_EX)==0,@"E_SESSION_UNAVAILABLE");
 @try{if([operation isEqual:@"init"]){save(file,parse(@(argv[3])));puts("initialized");return 0;}
 NSMutableDictionary *v=parse(file);FNCheck(FNInteger(v[@"storageRevision"])&&[v[@"retired"]isKindOfClass:NSArray.class],@"E_SESSION_UNAVAILABLE");for(id k in v[@"retired"])FNCheck([k isKindOfClass:NSString.class]&&[k length]==64,@"E_SESSION_UNAVAILABLE");
 NSMutableDictionary *state=v[@"state"];NSDictionary *old=v[@"oldState"],*oldIdentity=v[@"oldIdentity"];NSSet *retired=[NSSet setWithArray:v[@"retired"]];NSString *result=nil;
 if([operation isEqual:@"transition"]){v[@"previous"]=[parse(file)[@"state"]mutableCopy];NSMutableDictionary *f=state[@"fence"];f[@"generation"]=@8;f[@"revision"]=@10;state[@"accountId"]=NSNull.null;state[@"phase"]=@"transitioning";state[@"cleanupPending"]=@YES;state[@"expiresAt"]=NSNull.null;v[@"credentials"]=NSNull.null;result=@"transitioned";}
 else if([operation isEqual:@"retire"]||[operation isEqual:@"retire-current"]){NSDictionary *target=oldIdentity;if([operation isEqual:@"retire-current"])target=@{@"installation":state[@"fence"][@"installation"],@"appId":@"com.boilerplate",@"environment":@"development",@"accountId":state[@"accountId"],@"generation":state[@"fence"][@"generation"]};if(FNRetirementIsNew(target,state,v[@"previous"]==NSNull.null?nil:v[@"previous"],retired,@"com.boilerplate")){[v[@"retired"]addObject:FNIdentityKey(target)];result=@"retired-new";}else {puts("retired-replay");return 0;}}
 else if([operation hasPrefix:@"commit-"]){FNCheck([v[@"storageRevision"]unsignedLongLongValue]==strtoull(argv[3],NULL,10),@"E_CAS_CONFLICT");state[@"accountId"]=[operation substringFromIndex:7];state[@"phase"]=@"authenticated";state[@"cleanupPending"]=@NO;state[@"expiresAt"]=@200000;state[@"fence"][@"revision"]=@11;v[@"credentials"]=@{@"accessToken":@"synthetic-native-only-new",@"expiresAt":@200000};v[@"previous"]=NSNull.null;result=@"committed";}
 else if([operation isEqual:@"publish-old"]){FNAuthorize(oldIdentity,old[@"fence"],@"native-session",state,v[@"credentials"]==NSNull.null?nil:v[@"credentials"],retired,@"com.boilerplate",100000);puts("published-old");return 0;}
 else if([operation isEqual:@"dispatch-current"]){NSDictionary *i=@{@"installation":state[@"fence"][@"installation"],@"appId":@"com.boilerplate",@"environment":@"development",@"accountId":state[@"accountId"],@"generation":state[@"fence"][@"generation"]};FNAuthorize(i,state[@"fence"],@"native-session",state,v[@"credentials"]==NSNull.null?nil:v[@"credentials"],retired,@"com.boilerplate",100000);puts("native-authorized");return 0;}
 else FNCheck(NO,@"E_INVALID_REQUEST");
 v[@"storageRevision"]=@([v[@"storageRevision"]unsignedLongLongValue]+1);save(file,v);printf("%s\\n",result.UTF8String);
 }@finally{flock(fd,LOCK_UN);close(fd);}return 0;
 }@catch(NSException *e){printf("%s\\n",e.reason.UTF8String);return 0;}}}
`,
  );
  command("xcrun", [
    "clang++",
    "-std=c++20",
    "-fobjc-arc",
    "-framework",
    "Foundation",
    "-I",
    path.join(ROOT, "packages/foundation-native-http/ios"),
    objc,
    "-o",
    binary,
  ]);
  prepared = { directory, rows, corpus, java, jars, classes, binary };
  return prepared;
}
function model(binary, args) {
  return command(binary, args);
}
function asyncModel(binary, args) {
  return new Promise((resolve, reject) => {
    const child = spawn(binary, args, { cwd: ROOT });
    let text = "";
    child.stdout.on("data", (c) => (text += c));
    child.once("error", reject);
    child.once("exit", (code) =>
      code === 0
        ? resolve(text.trim())
        : reject(Error("native host model exited " + code)),
    );
  });
}
test(
  "actual Kotlin/Objective-C guards agree on all six fence fields, identity/account generations, native credentials, anonymous and retirement mapping",
  { skip: !enabled },
  () => {
    const f = prepare(),
      kotlin = command(f.java, [
        "-cp",
        f.classes + ":" + f.jars[1],
        "com.boilerplate.RunnerKt",
      ]).split("\n"),
      objc = command(f.binary, ["corpus", f.corpus]).split("\n");
    assert.ok(kotlin.includes("FLOOR:pass"));
    assert.deepEqual(
      kotlin.filter((line) => !line.startsWith("FLOOR:")),
      objc,
    );
    for (const row of f.rows)
      assert.ok(
        kotlin.includes(row.name + ":" + row.expected),
        row.name + ": " + kotlin.join("\n"),
      );
    assert.ok(kotlin.some((line) => /^KEY:[a-f0-9]{64}$/.test(line)));
  },
);
test(
  "actual Objective-C guard with real FS/flock host model preserves exact retirement across process restart and conflicting CAS; this is not iOS Keychain/device evidence",
  { skip: !enabled },
  async () => {
    const f = prepare(),
      directory = path.join(f.directory, "fs");
    command("/bin/mkdir", [directory]);
    const seed = path.join(f.directory, "seed.json");
    writeFileSync(
      seed,
      JSON.stringify({
        storageRevision: 0,
        state,
        credentials,
        oldState: state,
        oldIdentity: identity,
        previous: null,
        retired: [],
      }),
    );
    assert.equal(model(f.binary, ["init", directory, seed]), "initialized");
    assert.equal(
      model(f.binary, ["dispatch-current", directory]),
      "native-authorized",
    );
    assert.equal(model(f.binary, ["transition", directory]), "transitioned");
    const retired = await Promise.all([
      asyncModel(f.binary, ["retire", directory]),
      asyncModel(f.binary, ["retire", directory]),
    ]);
    assert.deepEqual(retired.sort(), ["retired-new", "retired-replay"]);
    const before = JSON.parse(
      readFileSync(path.join(directory, "model.json"), "utf8"),
    );
    assert.equal(before.retired.length, 1);
    assert.equal(before.state.fence.revision, 10);
    assert.equal(before.state.fence.generation, 8);
    assert.equal(
      model(f.binary, ["publish-old", directory]),
      "E_IDENTITY_RETIRED",
    );
    const commits = await Promise.all([
      asyncModel(f.binary, [
        "commit-account-b",
        directory,
        String(before.storageRevision),
      ]),
      asyncModel(f.binary, [
        "commit-account-c",
        directory,
        String(before.storageRevision),
      ]),
    ]);
    assert.deepEqual(commits.sort(), ["E_CAS_CONFLICT", "committed"]);
    const newer = readFileSync(path.join(directory, "model.json"), "utf8");
    assert.equal(model(f.binary, ["retire", directory]), "retired-replay");
    assert.equal(
      readFileSync(path.join(directory, "model.json"), "utf8"),
      newer,
    );
    assert.equal(
      model(f.binary, ["retire-current", directory]),
      "E_STALE_FENCE",
    );
    assert.equal(
      model(f.binary, ["dispatch-current", directory]),
      "native-authorized",
    );
    assert.equal(
      model(f.binary, ["publish-old", directory]),
      "E_IDENTITY_RETIRED",
    );
    writeFileSync(path.join(directory, "model.json"), "broken");
    assert.equal(
      model(f.binary, ["dispatch-current", directory]),
      "E_SESSION_UNAVAILABLE",
    );
    rmSync(path.join(directory, "model.json"));
    assert.equal(
      model(f.binary, ["dispatch-current", directory]),
      "E_SESSION_UNAVAILABLE",
    );
    assert.equal(existsSync(path.join(directory, "model.json")), false);
  },
);
