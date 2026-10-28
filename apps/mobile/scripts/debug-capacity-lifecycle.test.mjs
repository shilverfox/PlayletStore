import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from '../../../packages/foundation-native-session/tests/native-port-process.mjs';
import { androidNativeSource } from '../../../packages/tooling/tests/android-native-sources.mjs';
import { createInterface } from 'node:readline';
import { once } from 'node:events';
import { createHash } from 'node:crypto';
import {
  mkdtemp,
  mkdir,
  readFile,
  writeFile,
  rename,
  rm,
  readdir,
} from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import path from 'node:path';
import { createNativeHostSession } from '../src/foundation/host-session-platform.ts';
import { hostSessionIdentityKey } from '../src/foundation/host-session.ts';
import { createNodeStorageBinding } from '../../../packages/foundation-storage/src/node.ts';
import { createImageIdentityLedger } from '../../../packages/foundation-image/src/identity-ledger.ts';

const ROOT = path.resolve(import.meta.dirname, '../../..');
const enabled = process.env.FOUNDATION_NATIVE_DEBUG_IDENTITY_TESTS === '1';
const java =
  process.env.FOUNDATION_NATIVE_TEST_JAVA ??
  (process.env.JAVA_HOME
    ? path.join(process.env.JAVA_HOME, 'bin/java')
    : '/Applications/Android Studio.app/Contents/jbr/Contents/Home/bin/java');
async function firstJar(dir) {
  for (const item of await readdir(dir, { withFileTypes: true })) {
    const f = path.join(dir, item.name);
    if (item.isFile() && item.name.endsWith('.jar')) return f;
    if (item.isDirectory()) {
      const found = await firstJar(f);
      if (found) return found;
    }
  }
}
async function policyRPC(root) {
  const cache =
    process.env.FOUNDATION_KOTLIN_MAVEN_CACHE ??
    path.join(homedir(), '.gradle/caches/modules-2/files-2.1');
  const jars = await Promise.all(
    [
      'org.jetbrains.kotlin/kotlin-compiler-embeddable/2.1.20',
      'org.jetbrains.kotlin/kotlin-stdlib/2.1.20',
      'org.jetbrains.kotlin/kotlin-script-runtime/2.1.20',
      'org.jetbrains.kotlin/kotlin-reflect/1.6.10',
      'org.jetbrains.intellij.deps/trove4j/1.0.20181211',
      'org.jetbrains.kotlinx/kotlinx-coroutines-core-jvm/1.8.0',
      'org.jetbrains/annotations/13.0',
    ].map((v) => firstJar(path.join(cache, v))),
  );
  const json = await firstJar(path.join(cache, 'org.json/json/20180813'));
  assert.ok(jars.every(Boolean) && json);
  const classpath = [jars[1], jars.at(-1), json].join(':'),
    source = path.join(root, 'Lifecycle.kt'),
    classes = path.join(root, 'classes');
  await writeFile(
    source,
    String.raw`package com.boilerplate
import org.foundation.session.FoundationDebugIdentityRegistry
import org.foundation.session.DebugIdentityException
import org.foundation.http.NetworkFenceException
import org.json.JSONObject
import java.io.File
import java.io.FileOutputStream
import java.nio.channels.FileChannel
import java.nio.file.StandardOpenOption
fun main(args:Array<String>){
 val root=File(args[0]);val file=File(root,"debug-registry-model.json");val fs=FoundationDebugIdentityFilePolicy(File(root,"foundation"),File(root,"secure"),{java.nio.file.Files.isSymbolicLink(it.toPath())}){dir->FileChannel.open(dir.toPath(),StandardOpenOption.READ).use{it.force(true)}}
 fun save(r:JSONObject){val tmp=File(root,"registry.tmp");FileOutputStream(tmp).use{it.write(r.toString().toByteArray());it.fd.sync()};check(tmp.renameTo(file))}
 while(true){val line=readlnOrNull()?:break;val request=JSONObject(line);val out=JSONObject().put("id",request.get("id"))
  try{
   val method=request.getString("method")
   if(method=="summary"){
    val registry=JSONObject(file.readText());val rows=FoundationDebugIdentityRegistry.records(registry)
    out.put("result",JSONObject().put("records",rows.size).put("completed",rows.count{it.getString("status")=="completed"}).put("sessions",rows.sumOf{FoundationDebugIdentityRegistry.sessions(it).size}).put("generations",org.json.JSONArray(rows.map{it.getJSONObject("identity").getLong("generation")})))
   }else{
    val raw=request.getJSONObject("input");val input=FoundationDebugIdentityRegistry.request(method,raw);val state=request.getJSONObject("state");val pending=request.optJSONObject("pending")
    val registry=if(file.exists())JSONObject(file.readText()) else {fs.legacyEmpty();FoundationDebugIdentityRegistry.newRegistry()}
    val target=input.getJSONObject("identity");var status="prepared"
    when(method){
     "prepare"->FoundationDebugIdentityRegistry.prepare(registry,target,input.getJSONObject("fence"),state,pending,"com.boilerplate",System.currentTimeMillis())
     "begin"->{FoundationDebugIdentityRegistry.begin(registry,target,state,pending?.optJSONObject("cleanupPrevious"),"com.boilerplate");status="pending"}
     "complete"->{val record=FoundationDebugIdentityRegistry.plan(registry,target);fs.assertOwned(registry);fs.cleanup(record);status=FoundationDebugIdentityRegistry.complete(registry,target,state.getJSONObject("fence").getString("realmId"))}
     else->throw DebugIdentityException("E_INVALID_REQUEST")
    }
    FoundationDebugIdentityRegistry.validate(registry);save(registry)
    out.put("result",JSONObject().put("protocolVersion",2).put("identity",target).put("status",status))
   }
  }catch(e:DebugIdentityException){out.put("error",e.code)}catch(e:NetworkFenceException){out.put("error",e.code)}catch(e:Exception){out.put("error","E_TEST_ADAPTER")}
  println(out.toString());System.out.flush()
 }
}`,
  );
  const native = path.join(
    ROOT,
    'apps/mobile/android/app/src/main/java/com/boilerplate',
  );
  const built = spawnSync(
    java,
    [
      '-cp',
      jars.join(':'),
      'org.jetbrains.kotlin.cli.jvm.K2JVMCompiler',
      '-no-stdlib',
      '-no-reflect',
      '-classpath',
      classpath,
      '-d',
      classes,
      ...[
        'FoundationNetworkFenceGuard.kt',
        'FoundationDebugIdentityRegistry.kt',
        'FoundationDebugIdentityFilePolicy.kt',
      ].map((v) => androidNativeSource(native, v)),
      source,
    ],
    { encoding: 'utf8', timeout: 60000 },
  );
  assert.equal(built.status, 0, built.stderr);
  const child = spawn(
    java,
    ['-cp', `${classes}:${classpath}`, 'com.boilerplate.LifecycleKt', root],
    { stdio: ['pipe', 'pipe', 'pipe'] },
  );
  let id = 0,
    errors = '';
  const pending = new Map();
  child.stderr.on('data', (chunk) => {
    errors += chunk.toString();
  });
  createInterface({ input: child.stdout }).on('line', (line) => {
    const value = JSON.parse(line),
      task = pending.get(value.id);
    if (!task) return;
    pending.delete(value.id);
    clearTimeout(task.timer);
    if (value.error)
      task.reject(Object.assign(new Error(value.error), { code: value.error }));
    else task.resolve(value.result);
  });
  child.on('exit', (code) => {
    for (const item of pending.values()) {
      clearTimeout(item.timer);
      item.reject(new Error(`policy process exit ${code}: ${errors}`));
    }
  });
  return {
    call(method, input, state, sessionPending) {
      return new Promise((resolve, reject) => {
        const serial = ++id,
          timer = setTimeout(() => {
            pending.delete(serial);
            reject(new Error('policy-rpc-timeout'));
          }, 10000);
        pending.set(serial, { resolve, reject, timer });
        child.stdin.write(
          JSON.stringify({
            id: serial,
            method,
            input,
            state,
            pending: sessionPending,
          }) + '\n',
        );
      });
    },
    async close() {
      child.stdin.end();
      await once(child, 'exit');
    },
  };
}

test(
  'actual production Debug policy plus formal Host orchestration permanently exhausts 256 records after 255 cold anonymous restores without any Debug producer',
  { skip: !enabled, timeout: 120000 },
  async (t) => {
    const root = await mkdtemp(
      path.join(tmpdir(), 'debug-capacity-lifecycle-'),
    );
    const rpc = await policyRPC(root);
    t.after(async () => {
      await rpc.close();
      await rm(root, { recursive: true, force: true });
    });
    const storageRoot = path.join(root, 'storage');
    await mkdir(storageRoot);
    const files = createNodeStorageBinding(storageRoot);
    const sessionFile = path.join(root, 'session-native-producer-model.json');
    let state = {
        fence: {
          installation: 'installation-capacity',
          bootId: 'boot-0',
          realmId: 'realm-0',
          environment: 'development',
          generation: 0,
          revision: 0,
        },
        accountId: null,
        expiresAt: null,
        cleanupPending: false,
        phase: 'anonymous',
      },
      pending = null,
      sequence = 0,
      currentCycle = 0,
      commits = 0,
      acks = 0,
      fails = 0,
      prepares = 0,
      authCalls = 0,
      imageCalls = 0;
    const receipts = new Map(),
      retired = new Set(),
      queries = new Set(),
      errors = [];
    const persist = async () => {
      const temp = sessionFile + '.tmp';
      await writeFile(temp, JSON.stringify({ state, pending }));
      await rename(temp, sessionFile);
    };
    await persist();
    const identity = (s) => ({
      installation: s.fence.installation,
      appId: 'com.boilerplate',
      environment: s.fence.environment,
      accountId: s.accountId,
      generation: s.fence.generation,
    });
    const debugCall = async (method, input) => {
      try {
        return await rpc.call(method, input, state, pending);
      } catch (error) {
        errors.push({
          cycle: currentCycle,
          method,
          code: error.code,
          generation: state.fence.generation,
        });
        throw error;
      }
    };
    const unused = async () => {
      throw Error('no-debug-producer-was-created');
    };
    const debug = {
      getIdentityCapabilities: async () => ({
        protocolVersion: 2,
        durableIdentityCleanup: true,
        sessionFence: true,
        legacyInventory: true,
      }),
      prepareIdentity: (input) => {
        prepares++;
        return debugCall('prepare', input);
      },
      beginIdentityCleanup: (input) => debugCall('begin', input),
      completeIdentityCleanup: (input) => debugCall('complete', input),
      registerIdentitySession: unused,
      registerIdentityStage: unused,
      registerIdentityRepair: unused,
      markIdentityExecuting: unused,
      registerIdentityHandoff: unused,
      consumeIdentityHandoff: unused,
      clearIdentityHandoff: unused,
    };
    const native = {
      getCapabilities: async () => ({
        protocolVersion: 2,
        atomicFence: true,
        secureTombstone: true,
        operationReceipts: true,
      }),
      attach: async () => {
        const saved = JSON.parse(await readFile(sessionFile, 'utf8'));
        state = {
          ...saved.state,
          fence: {
            ...saved.state.fence,
            bootId: `boot-${currentCycle}`,
            realmId: `realm-${currentCycle}`,
            revision: saved.state.fence.revision + 1,
          },
        };
        pending = saved.pending;
        await persist();
        return structuredClone(state);
      },
      inspect: async (input) => receipts.get(input.operationId),
      execute: async (input) => {
        assert.deepEqual(input.fence, state.fence);
        let previous;
        if (input.kind === 'begin') {
          previous = pending?.cleanupPrevious ?? structuredClone(state);
          state = {
            ...state,
            fence: { ...state.fence, generation: state.fence.generation + 1 },
            accountId: null,
            expiresAt: null,
            phase: 'transitioning',
            cleanupPending: true,
          };
          pending = {
            kind: 'transition',
            intent: input.intent,
            ticket: `ticket-${currentCycle}`,
            cleanupPrevious: previous,
            acknowledged: false,
          };
        } else if (input.kind === 'acknowledgeCleanup') {
          assert.deepEqual([...input.completed].sort(), [
            'debug',
            'images',
            'network',
            'query',
            'storage',
          ]);
          acks++;
          state = { ...state, cleanupPending: false };
          pending.acknowledged = true;
        } else if (input.kind === 'commit') {
          assert.equal(pending.acknowledged, true);
          assert.equal(input.accountId, null);
          commits++;
          state = {
            ...state,
            phase: 'anonymous',
            accountId: null,
            expiresAt: null,
            cleanupPending: false,
          };
          pending = null;
        } else if (input.kind === 'fail') {
          fails++;
          state = {
            ...state,
            fence: { ...state.fence, generation: state.fence.generation + 1 },
            phase: 'blocked',
            accountId: null,
            expiresAt: null,
            cleanupPending: true,
          };
          pending = { ...pending, intent: 'revoke', acknowledged: false };
        } else throw Error('unexpected-native-operation');
        state = {
          ...state,
          fence: { ...state.fence, revision: state.fence.revision + 1 },
        };
        const receipt = {
          operationId: input.operationId,
          status: 'committed',
          code: 'OK',
          state: structuredClone(state),
          ticket: pending?.ticket ?? null,
        };
        receipts.set(input.operationId, receipt);
        if (receipts.size > 256) receipts.delete(receipts.keys().next().value);
        await persist();
        return { receipt, ...(previous ? { cleanupPrevious: previous } : {}) };
      },
    };
    const image = createImageIdentityLedger({
      exclusive: async (work) => {
        const token = await files.acquireModuleLock('foundation-storage', 5000);
        try {
          return await work();
        } finally {
          await files.releaseModuleLock(token);
        }
      },
      read: () => files.readText('staging/image-capacity-model.json'),
      writeAtomic: (value) =>
        files.writeTextAtomic('staging/image-capacity-model.json', value),
      retireOwned: async () => {
        imageCalls++;
        throw Error('anonymous-image-owner-must-not-exist');
      },
      removeNamespace: async () => {
        imageCalls++;
        throw Error('anonymous-image-namespace-must-not-exist');
      },
    });
    const network = {
      getCapabilities: async () => ({
        protocolVersion: 2,
        nativeRequestFence: true,
        durableIdentityRetirement: true,
        credentialInjection: 'native',
      }),
      requestFenced: async () => {
        throw Error('no-business-network-request-used');
      },
      retireIdentity: async (input) => {
        const key = hostSessionIdentityKey(input.identity);
        if (!retired.has(key)) {
          assert.deepEqual(input.identity, identity(pending.cleanupPrevious));
          retired.add(key);
          await files.writeTextAtomic(
            'staging/network-retirement-model.json',
            JSON.stringify([...retired]),
          );
        }
        return { ...input, status: 'retired' };
      },
      cancel: async () => false,
      cancelScope: async () => 0,
    };
    const create = () =>
      createNativeHostSession({
        appId: 'com.boilerplate',
        authProvider: {
          validate: async () => {
            authCalls++;
            throw Error('anonymous-does-not-authenticate');
          },
          refresh: async () => {
            authCalls++;
            throw Error('anonymous-does-not-refresh');
          },
        },
        baseUrl: 'https://api.capacity.test/',
        bootId: `boot-${currentCycle}`,
        environment: 'development',
        internalHost: true,
        native: {
          debug,
          files,
          images: { capabilities: { durableIdentityCleanup: 2 }, ...image },
          network,
          security: {
            sha256: async (value) =>
              createHash('sha256').update(value).digest('hex'),
          },
          session: native,
        },
        operationId: () => `capacity-${++sequence}`,
        signal: new AbortController().signal,
      });
    for (currentCycle = 1; currentCycle <= 255; currentCycle++) {
      const service = await create();
      assert.equal(service.snapshot().status, 'ready');
      assert.equal(service.snapshot().session.fence.generation, currentCycle);
      queries.add(service.resources().query);
      await service.dispose();
    }
    const atBoundary = await rpc.call('summary');
    assert.equal(atBoundary.records, 256);
    assert.equal(atBoundary.completed, 255);
    assert.equal(atBoundary.sessions, 0);
    assert.deepEqual(
      atBoundary.generations,
      Array.from({ length: 256 }, (_, i) => i),
    );
    assert.equal(commits, 255);
    assert.equal(authCalls, 0);
    assert.equal(imageCalls, 0);
    assert.equal(queries.size, 255);
    currentCycle = 256;
    await assert.rejects(create(), /authentication-failed/);
    assert.deepEqual(errors.at(-1), {
      cycle: 256,
      method: 'prepare',
      code: 'E_DEBUG_CAPACITY',
      generation: 256,
    });
    assert.equal(state.phase, 'blocked');
    assert.equal(state.cleanupPending, true);
    assert.equal(commits, 255);
    assert.equal(acks, 256);
    assert.equal(fails, 1);
    assert.equal((await rpc.call('summary')).completed, 256);
    currentCycle = 257;
    await assert.rejects(create(), /authentication-failed/);
    assert.equal(errors.at(-1).code, 'E_DEBUG_CAPACITY');
    assert.equal(commits, 255);
    assert.equal((await rpc.call('summary')).records, 256);
    const result = {
      successfulColdRestores: 255,
      firstBlockedAttempt: 256,
      debugRecords: 256,
      debugSessionsEverCreated: 0,
      queryClientInstances: queries.size,
      prepareAttempts: prepares,
      nativeCommits: commits,
      nativeCleanupAcks: acks,
      nativeFails: fails,
      lastPublicState: state,
      retryStillBlocked: true,
      errors,
      scope:
        'actual production Kotlin DebugRegistry/FilePolicy plus actual native-platform Host/Debug/Network provider/coordinator/Query/ScopedStorage code; Session/Network native OS gate and encrypted storage are explicit persisted producer models; no device, private key, Keystore or physical-process claim',
    };
    if (process.env.FOUNDATION_CAPACITY_RESULT)
      await writeFile(
        process.env.FOUNDATION_CAPACITY_RESULT,
        JSON.stringify(result, null, 2) + '\n',
      );
    console.log(
      JSON.stringify({
        successfulColdRestores: 255,
        firstBlockedAttempt: 256,
        debugRecords: 256,
        debugSessions: 0,
        retryStillBlocked: true,
      }),
    );
  },
);
