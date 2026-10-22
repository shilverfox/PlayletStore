// Test adapter only: real POSIX flock/atomic host FS, never mobile persistent evidence.
import { mkdir, readFile, rename, writeFile, rm } from "node:fs/promises";
import { spawn } from "node:child_process";
import { randomUUID, createHmac } from "node:crypto";
import path from "node:path";
export class TestFiles {
  constructor(root) {
    this.root = root;
  }
  resolve(handle) {
    if (
      !/^[a-z0-9./-]+$/.test(handle) ||
      handle.startsWith("/") ||
      handle.split("/").some((v) => v === "." || v === "..")
    )
      throw Error("Invalid test handle");
    return path.join(this.root, handle);
  }
  async readText(handle) {
    try {
      return await readFile(this.resolve(handle), "utf8");
    } catch (e) {
      if (e.code === "ENOENT") return null;
      throw e;
    }
  }
  async writeTextAtomic(handle, text) {
    const file = this.resolve(handle);
    await mkdir(path.dirname(file), { recursive: true });
    const temporary = file + "." + randomUUID();
    try {
      await writeFile(temporary, text, { flag: "wx", mode: 0o600 });
      await rename(temporary, file);
    } finally {
      await rm(temporary, { force: true });
    }
  }
  async isEnrolled(key, installationId) {
    return (
      (await this.readText(
        `secure-test/enrollment/${installationId}-${key}.json`,
      )) === "enrolled"
    );
  }
  async enroll(key, installationId) {
    await this.writeTextAtomic(
      `secure-test/enrollment/${installationId}-${key}.json`,
      "enrolled",
    );
  }
  get watermark() {
    const read = async (key, installationId) => {
      const text = await this.readText(
        `secure-test/floors/${installationId}-${key}.json`,
      );
      if (text === null) return null;
      const r = JSON.parse(text);
      if (
        Object.keys(r).sort().join(",") !== "seal,value" ||
        r.seal !==
          createHmac("sha256", "test-only-independent-floor-key")
            .update(
              installationId + "\n" + key + "\n" + JSON.stringify(r.value),
            )
            .digest("base64")
      )
        throw Error("Test secure floor integrity rejected");
      if (
        Object.keys(r.value).sort().join(",") !== "revision,version" ||
        !Number.isSafeInteger(r.value.version) ||
        r.value.version < 1 ||
        !Number.isSafeInteger(r.value.revision) ||
        r.value.revision < 1
      )
        throw Error("Test secure floor schema rejected");
      return r.value;
    };
    return {
      read,
      advance: async (key, installationId, expected, next) => {
        const old = await read(key, installationId);
        if (JSON.stringify(old) !== JSON.stringify(expected)) return false;
        if (
          next.version !== (old?.version ?? 0) + 1 ||
          next.revision < (old?.revision ?? 0)
        )
          throw Error("Test secure floor cannot decrease");
        const seal = createHmac("sha256", "test-only-independent-floor-key")
          .update(installationId + "\n" + key + "\n" + JSON.stringify(next))
          .digest("base64");
        await this.writeTextAtomic(
          `secure-test/floors/${installationId}-${key}.json`,
          JSON.stringify({ value: next, seal }),
        );
        return true;
      },
    };
  }
  async withExclusiveLock(work) {
    await mkdir(this.root, { recursive: true });
    const script =
      "import fcntl,sys\nf=open(sys.argv[1],'a+')\nfcntl.flock(f,fcntl.LOCK_EX)\nprint('LOCKED',flush=True)\nsys.stdin.buffer.read()\n";
    const child = spawn(
      "python3",
      ["-u", "-c", script, path.join(this.root, "test.lock")],
      { stdio: ["pipe", "pipe", "pipe"] },
    );
    const done = new Promise((resolve) => child.once("close", resolve));
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        child.kill();
        reject(Error("lock timeout"));
      }, 10000);
      child.once("error", (e) => {
        clearTimeout(timer);
        reject(e);
      });
      child.once("exit", () => {
        clearTimeout(timer);
        reject(Error("lock exited"));
      });
      child.stdout.on("data", (b) => {
        if (String(b).includes("LOCKED")) {
          clearTimeout(timer);
          resolve();
        }
      });
    });
    try {
      return await work();
    } finally {
      child.stdin.end();
      await done;
    }
  }
}
