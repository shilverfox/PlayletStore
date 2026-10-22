// Host-only crash fixture. Never receives or exports mobile sealing keys.
import { createHash, createHmac } from "node:crypto";
import { NodeModuleStorage } from "../../foundation-module-runtime/src/node.ts";
import { NativeComboStorage } from "../src/native-storage.ts";
import { ReleaseRuntime, createHttpHealthReporter } from "../src/index.ts";
let input = "";
for await (const chunk of process.stdin) input += chunk;
const { directory, origin, credential, scope, scopeKey, installationId } =
  JSON.parse(input);
const files = new NodeModuleStorage(directory);
const digest = async (text) => createHash("sha256").update(text).digest("hex");
const integrity = {
  seal: async (text) =>
    createHmac("sha256", "test-secret").update(text).digest("hex"),
  verify: async (text, tag) => tag === (await integrity.seal(text)),
};
let release, done;
const binding = {
  acquireModuleLock: async () => {
    let acquired;
    const ready = new Promise((resolve) => (acquired = resolve)),
      wait = new Promise((resolve) => (release = resolve));
    done = files.withExclusiveLock(async () => {
      acquired();
      await wait;
    });
    await ready;
    return "fixture-os-lock";
  },
  releaseModuleLock: async () => {
    release();
    await done;
  },
  readText: (p) => files.readText(p),
  writeTextAtomic: (p, text) => files.writeTextAtomic(p, text),
};
const forbidden = async () => {
  throw Error("unexpected-fixture-capability");
};
const send = createHttpHealthReporter({
  origin,
  allowLoopbackHttp: true,
  credentialProvider: async () => credential,
});
const runtime = new ReleaseRuntime({
  storage: await NativeComboStorage.create(binding, {
    scope,
    digest,
    integrity,
  }),
  integrity,
  validator: {
    validate: forbidden,
    verifyCached: forbidden,
    downloadRequest: forbidden,
  },
  id: forbidden,
  claimFreshRealm: forbidden,
  installArtifact: forbidden,
  verifyInstalled: forbidden,
  healthCommit: {
    scopeKey,
    prepare: forbidden,
    read: forbidden,
    ack: forbidden,
  },
  healthReporting: {
    scope,
    installationId,
    send: async (report) => {
      await send(report);
      // Kill the actual JS process after HTTP/SQLite acceptance and before local
      // outbox removal. Its next process must resend the same durable event.
      await new Promise(() =>
        process.stdout.write("server-ack-received\n", () =>
          process.kill(process.pid, "SIGKILL"),
        ),
      );
    },
  },
});
await runtime.flushHealthReports();
throw Error("crash-cut-not-reached");
