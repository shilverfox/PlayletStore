import { randomUUID } from "node:crypto";
import { NodeModuleStorage } from "../../foundation-module-runtime/src/node.ts";
import type { NativeStorageBinding } from "./index.ts";
/** Real Node filesystem plus Python fcntl process-owned lock, Linux/macOS only. */
export function createNodeStorageBinding(root: string): NativeStorageBinding {
  const files = new NodeModuleStorage(root);
  const held = new Map<string, { release: () => void; done: Promise<void> }>();
  return {
    async acquireModuleLock(name, timeoutMs) {
      if (
        name !== "foundation-storage" ||
        !Number.isSafeInteger(timeoutMs) ||
        timeoutMs < 1
      )
        throw Error("Invalid storage lock");
      const token = randomUUID();
      let acquire!: () => void, release!: () => void;
      const ready = new Promise<void>((r) => (acquire = r)),
        wait = new Promise<void>((r) => (release = r));
      let expired = false;
      const done = files.withExclusiveLock(async () => {
        if (expired) return;
        acquire();
        await wait;
      });
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        await Promise.race([
          ready,
          done.then(() => {
            throw Error("Lock ended");
          }),
          new Promise<void>((_, reject) => {
            timer = setTimeout(() => {
              expired = true;
              release();
              reject(Error("Lock timeout"));
            }, timeoutMs);
          }),
        ]);
        held.set(token, { release, done });
        return token;
      } finally {
        clearTimeout(timer);
      }
    },
    async releaseModuleLock(token) {
      const lock = held.get(token);
      if (!lock) throw Error("Invalid lock token");
      held.delete(token);
      lock.release();
      await lock.done;
    },
    readText: (path) => files.readText(path),
    writeTextAtomic: (path, text) => files.writeTextAtomic(path, text),
    listChildren: (path) => files.listChildren(path),
  };
}
