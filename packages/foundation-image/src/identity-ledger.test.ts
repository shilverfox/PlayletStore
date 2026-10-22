import test from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { createHash } from "node:crypto";
import { NodeModuleStorage } from "../../foundation-module-runtime/src/node.ts";
import {
  createImageIdentityLedger,
  type ImageIdentityLedgerIO,
} from "./identity-ledger.ts";
import {
  createImageIdentityCleanup,
  imageIdentityKey,
  type ImageSessionIdentity,
} from "./identity-cleanup.ts";
const identity: ImageSessionIdentity = {
  installation: "install-a",
  appId: "app.example",
  environment: "production",
  accountId: "account-a",
  generation: 7,
};
const input = (id = identity) => ({
  protocolVersion: 2 as const,
  identity: id,
});
async function fixture() {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "image-identity-"));
  const files = new NodeModuleStorage(root);
  const disk = (id: ImageSessionIdentity) =>
    path.join(
      root,
      createHash("sha256").update(imageIdentityKey(id)).digest("hex"),
    );
  const ledger = path.join(root, "ledger.json"),
    anchor = path.join(root, "anchor");
  const retired: string[] = [];
  const io: ImageIdentityLedgerIO = {
    exclusive: (work) => files.withExclusiveLock(work),
    async read() {
      try {
        return await fs.readFile(ledger, "utf8");
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
        try {
          await fs.stat(anchor);
          throw Error("missing-ledger");
        } catch (a) {
          if ((a as NodeJS.ErrnoException).code !== "ENOENT") throw a;
        }
        return null;
      }
    },
    async writeAtomic(text) {
      await fs.writeFile(anchor, "1");
      await fs.writeFile(ledger + ".tmp", text);
      await fs.rename(ledger + ".tmp", ledger);
    },
    async retireOwned(id) {
      retired.push(imageIdentityKey(id));
    },
    async removeNamespace(id) {
      await fs.rm(disk(id), { recursive: true, force: true });
    },
  };
  return {
    root,
    io,
    disk,
    ledger,
    retired,
    close: () => fs.rm(root, { recursive: true, force: true }),
  };
}
test("real FS cold reconstruction retries pending old generation and preserves new/account B", async () => {
  const f = await fixture();
  try {
    const newer = { ...identity, generation: 8 },
      other = { ...identity, accountId: "account-b", generation: 9 };
    const first = createImageIdentityLedger(f.io);
    for (const id of [identity, newer, other]) {
      await first.prepareIdentity(input(id));
      await first.selectIdentity(input(id));
      await first.publish(id, async () => {
        await fs.mkdir(f.disk(id));
        await fs.writeFile(path.join(f.disk(id), "image"), "bytes");
      });
    }
    const failing = createImageIdentityLedger({
      ...f.io,
      removeNamespace: async () => {
        throw Error("disk-failure");
      },
    });
    await assert.rejects(failing.cleanupIdentity(input()), /disk-failure/);
    assert.equal(
      JSON.parse(await fs.readFile(f.ledger, "utf8")).records[0].status,
      "pending",
    );
    const cold = createImageIdentityLedger(f.io);
    await assert.rejects(
      cold.publish(identity, async () => {}),
      /RETIRED/,
    );
    await cold.cleanupIdentity(input());
    await cold.cleanupIdentity(input());
    await assert.rejects(fs.stat(f.disk(identity)), { code: "ENOENT" });
    for (const id of [newer, other])
      assert.equal(
        await fs.readFile(path.join(f.disk(id), "image"), "utf8"),
        "bytes",
      );
    await assert.rejects(cold.prepareIdentity(input()), /RETIRED/);
  } finally {
    await f.close();
  }
});
test("missing old mapping or lost ledger never captures current identity", async () => {
  const f = await fixture();
  try {
    const service = createImageIdentityLedger(f.io);
    await assert.rejects(
      service.cleanupIdentity(input()),
      /MIGRATION_REQUIRED/,
    );
    await service.prepareIdentity(input());
    await fs.unlink(f.ledger);
    await assert.rejects(
      service.prepareIdentity(input({ ...identity, generation: 8 })),
      /missing-ledger/,
    );
  } finally {
    await f.close();
  }
});
test("publication and retirement are serialized by actual filesystem OS lock", async () => {
  const f = await fixture();
  try {
    const one = createImageIdentityLedger(f.io),
      two = createImageIdentityLedger({
        ...f.io,
        exclusive: (work) =>
          new NodeModuleStorage(f.root).withExclusiveLock(work),
      });
    await one.prepareIdentity(input());
    await one.selectIdentity(input());
    let entered!: () => void, release!: () => void;
    const ready = new Promise<void>((r) => (entered = r)),
      wait = new Promise<void>((r) => (release = r));
    const publish = one.publish(identity, async () => {
      entered();
      await wait;
      await fs.mkdir(f.disk(identity));
    });
    await ready;
    const cleanup = two.cleanupIdentity(input());
    release();
    await Promise.all([publish, cleanup]);
    await assert.rejects(fs.stat(f.disk(identity)), { code: "ENOENT" });
    await assert.rejects(
      one.publish(identity, async () => {}),
      /RETIRED/,
    );
  } finally {
    await f.close();
  }
});
test("completion persistence failure resumes destructive operation without fresh target", async () => {
  const f = await fixture();
  try {
    await createImageIdentityLedger(f.io).prepareIdentity(input());
    let writes = 0;
    const failed = createImageIdentityLedger({
      ...f.io,
      async writeAtomic(raw) {
        if (++writes === 2) throw Error("write-failed");
        await f.io.writeAtomic(raw);
      },
    });
    await assert.rejects(failed.cleanupIdentity(input()), /write-failed/);
    assert.equal(
      JSON.parse(await fs.readFile(f.ledger, "utf8")).records[0].status,
      "pending",
    );
    assert.equal(
      (await createImageIdentityLedger(f.io).cleanupIdentity(input())).status,
      "completed",
    );
  } finally {
    await f.close();
  }
});
test("native bridge fails closed without capability and rejects wrong identity receipt/cancelled ACK", async () => {
  assert.throws(
    () => createImageIdentityCleanup({ capabilities: {} }),
    /UNSUPPORTED/,
  );
  const binding = {
    capabilities: { durableIdentityCleanup: 2 },
    prepareIdentity: async () => ({
      protocolVersion: 2,
      identity,
      status: "prepared",
    }),
    cleanupIdentity: async () => ({
      protocolVersion: 2,
      identity: { ...identity, generation: 8 },
      status: "completed",
    }),
  };
  await assert.rejects(
    createImageIdentityCleanup(binding).cleanupIdentity(identity),
    /PROTOCOL/,
  );
  const controller = new AbortController();
  binding.cleanupIdentity = async () => {
    controller.abort();
    return { protocolVersion: 2, identity, status: "completed" };
  };
  await assert.rejects(
    createImageIdentityCleanup(binding).cleanupIdentity(
      identity,
      controller.signal,
    ),
    /CANCELLED/,
  );
});

test("new OS process resumes persisted pending identity without parent memory", async () => {
  const f = await fixture();
  try {
    await createImageIdentityLedger(f.io).prepareIdentity(input());
    const failing = createImageIdentityLedger({
      ...f.io,
      removeNamespace: async () => {
        throw Error("interrupted");
      },
    });
    await assert.rejects(failing.cleanupIdentity(input()), /interrupted/);
    await fs.mkdir(f.disk(identity));
    await fs.writeFile(path.join(f.disk(identity), "cache"), "old");
    const { spawn } = await import("node:child_process");
    const source = `
      import fs from 'node:fs/promises';
      import {NodeModuleStorage} from ${JSON.stringify(new URL("../../foundation-module-runtime/src/node.ts", import.meta.url).href)};
      import {createImageIdentityLedger} from ${JSON.stringify(new URL("./identity-ledger.ts", import.meta.url).href)};
      const [root,file,disk,identityJSON]=process.argv.slice(1);
      const files=new NodeModuleStorage(root);
      const ledger=createImageIdentityLedger({exclusive:work=>files.withExclusiveLock(work),read:()=>fs.readFile(file,'utf8'),writeAtomic:async text=>{await fs.writeFile(file+'.child',text);await fs.rename(file+'.child',file);},retireOwned:async()=>{},removeNamespace:()=>fs.rm(disk,{recursive:true,force:true})});
      const receipt=await ledger.cleanupIdentity({protocolVersion:2,identity:JSON.parse(identityJSON)});
      if(receipt.status!=='completed')process.exitCode=1;
    `;
    await new Promise<void>((resolve, reject) => {
      const child = spawn(
        process.execPath,
        [
          "--input-type=module",
          "-e",
          source,
          f.root,
          f.ledger,
          f.disk(identity),
          JSON.stringify(identity),
        ],
        { stdio: ["ignore", "ignore", "pipe"] },
      );
      let error = "";
      child.stderr.on("data", (data: Buffer) => {
        error += data.toString();
      });
      child.on("error", reject);
      child.on("exit", (code) =>
        code === 0 ? resolve() : reject(Error(error)),
      );
    });
    await assert.rejects(fs.stat(f.disk(identity)), { code: "ENOENT" });
    assert.equal(
      JSON.parse(await fs.readFile(f.ledger, "utf8")).records[0].status,
      "completed",
    );
  } finally {
    await f.close();
  }
});

test("persistent selection rejects late lower generation and same-generation different identity after cold reopen", async () => {
  const f = await fixture();
  try {
    const one = createImageIdentityLedger(f.io),
      newer = { ...identity, generation: 8, accountId: "account-b" },
      conflict = { ...identity, generation: 8, accountId: "account-c" };
    for (const id of [identity, newer, conflict])
      await one.prepareIdentity(input(id));
    await one.selectIdentity(input());
    await one.selectIdentity(input(newer));
    const cold = createImageIdentityLedger(f.io);
    await assert.rejects(cold.selectIdentity(input()), /STALE/);
    await assert.rejects(cold.selectIdentity(input(conflict)), /STALE/);
    await cold.selectIdentity(input(newer));
    await assert.rejects(
      one.publish(identity, async () => {
        throw Error("must-not-run");
      }),
      /RETIRED/,
    );
    assert.equal(await cold.publish(newer, async () => true), true);
  } finally {
    await f.close();
  }
});
