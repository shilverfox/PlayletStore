import { spawn } from "node:child_process";
import {
  commitRepair,
  recoverRepairs,
  matchesInventory,
} from "./repair-transactions.ts";
import * as fs from "node:fs/promises";
import path from "node:path";
import { createReadStream, createWriteStream } from "node:fs";
import { createHash, verify, createPublicKey, randomUUID } from "node:crypto";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import {
  assertHostCompatibility,
  validateArtifactManifest,
  validateArtifactDirectory,
} from "../../module-contracts/artifact-manifest.mjs";
import { safePath, validatePointer } from "./index.ts";
import type {
  ModuleStorage,
  Downloader,
  SignatureVerifier,
  SignedArtifact,
  Pointer,
  ManifestValidator,
} from "./index.ts";
export const nodeManifestValidator: ManifestValidator = (manifest, host) => {
  const validated = validateArtifactManifest(manifest);
  assertHostCompatibility(validated, host);
  return validated;
};
export class NodeModuleStorage implements ModuleStorage {
  readonly root: string;
  constructor(root: string) {
    this.root = path.resolve(root);
  }
  async resolve(handle: string): Promise<string> {
    safePath(handle);
    await fs.mkdir(this.root, { recursive: true });
    const root = await fs.realpath(this.root);
    let current = root;
    for (const piece of handle.split("/")) {
      current = path.join(current, piece);
      try {
        if ((await fs.lstat(current)).isSymbolicLink())
          throw Error("Symlink prohibited");
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      }
    }
    return current;
  }
  private installed(namespace: string, id: string) {
    if (!/^sha256:[a-f0-9]{64}$/.test(id))
      throw Error("Invalid artifact identity");
    return `installed/${safePath(namespace)}/${id.slice(7)}`;
  }
  async createStage(namespace: string, _id: string) {
    safePath(namespace);
    const handle = `staging/modules-${randomUUID()}`;
    await fs.mkdir(await this.resolve(handle), { recursive: true });
    return handle;
  }
  async fileHandle(stage: string, file: string) {
    safePath(stage);
    safePath(file);
    return `${stage}/${file}`;
  }
  async inspectFile(handle: string) {
    const target = await this.resolve(handle);
    const stat = await fs.stat(target);
    if (!stat.isFile()) throw Error("Expected file");
    const hash = createHash("sha256");
    for await (const bytes of createReadStream(target)) hash.update(bytes);
    return { size: stat.size, sha256: hash.digest("hex") };
  }
  async verifyInventory(
    handle: string,
    artifact: SignedArtifact,
  ): Promise<void> {
    if (!(await matchesInventory(this, handle, artifact)))
      throw Error("Local artifact inventory corrupted");
  }
  async writeManifest(stage: string, artifact: SignedArtifact) {
    const target = await this.resolve(stage);
    validateArtifactDirectory(target, artifact.manifest);
    await fs.writeFile(
      path.join(target, "signed-artifact.json"),
      JSON.stringify(artifact),
      { flag: "wx" },
    );
  }
  async commitStage(stage: string, namespace: string, id: string) {
    const destination = this.installed(namespace, id);
    await commitRepair(this, stage, destination, randomUUID);
    return destination;
  }
  async listChildren(
    handle: string,
  ): Promise<{ name: string; isDirectory: boolean }[]> {
    try {
      const entries = await fs.readdir(await this.resolve(handle), {
        withFileTypes: true,
      });
      return entries.map((entry) => {
        if (entry.isSymbolicLink()) throw Error("Symlink prohibited");
        return { name: entry.name, isDirectory: entry.isDirectory() };
      });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
      throw error;
    }
  }
  async readText(handle: string): Promise<string | null> {
    try {
      const file = await this.resolve(handle);
      const stat = await fs.stat(file);
      if (stat.size > 1048576) throw Error("Text limit");
      return await fs.readFile(file, "utf8");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
      throw error;
    }
  }
  async writeTextAtomic(handle: string, text: string) {
    const destination = await this.resolve(handle);
    await fs.mkdir(path.dirname(destination), { recursive: true });
    const temp = destination + "." + randomUUID() + ".tmp";
    const file = await fs.open(temp, "wx");
    try {
      await file.writeFile(text);
      await file.sync();
    } finally {
      await file.close();
    }
    try {
      await fs.rename(temp, destination);
      const dir = await fs.open(path.dirname(destination), "r");
      try {
        await dir.sync();
      } finally {
        await dir.close();
      }
    } finally {
      await fs.rm(temp, { force: true });
    }
  }
  async moveDirectory(source: string, target: string) {
    const destination = await this.resolve(target);
    await fs.mkdir(path.dirname(destination), { recursive: true });
    try {
      await fs.lstat(destination);
      throw Error("Destination exists");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
    await fs.rename(await this.resolve(source), destination);
  }
  async removeTree(handle: string) {
    await fs.rm(await this.resolve(handle), { recursive: true, force: true });
  }
  async recoverTransactions() {
    await recoverRepairs(this);
  }
  async withExclusiveLock<T>(work: () => Promise<T>): Promise<T> {
    const lock = await this.resolve("locks/modules.lock");
    await fs.mkdir(path.dirname(lock), { recursive: true });
    const script =
      "import fcntl,sys\nf=open(sys.argv[1],'a+')\nfcntl.flock(f,fcntl.LOCK_EX)\nprint('LOCKED',flush=True)\nsys.stdin.buffer.read()\n";
    const child = spawn("python3", ["-u", "-c", script, lock], {
      stdio: ["pipe", "pipe", "pipe"],
    });
    const exited = new Promise<void>((resolve) =>
      child.once("close", () => resolve()),
    );
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        child.kill();
        reject(Error("Module lock timeout"));
      }, 30000);
      child.once("error", (error) => {
        clearTimeout(timer);
        reject(error);
      });
      child.once("exit", () => {
        clearTimeout(timer);
        reject(Error("Module lock helper exited"));
      });
      child.stdout.on("data", (chunk) => {
        if (String(chunk).includes("LOCKED")) {
          clearTimeout(timer);
          resolve();
        }
      });
    });
    try {
      return await work();
    } finally {
      child.stdin.end();
      await exited;
    }
  }
  async removeStage(stage: string) {
    if (!stage.startsWith("staging/"))
      throw Error("Only staging can be removed");
    await fs.rm(await this.resolve(stage), { recursive: true, force: true });
  }
  async readManifest(installed: string): Promise<SignedArtifact> {
    return JSON.parse(
      await fs.readFile(
        await this.resolve(`${installed}/signed-artifact.json`),
        "utf8",
      ),
    );
  }
  async installedHandle(namespace: string, id: string) {
    return this.installed(namespace, id);
  }
  async readPointer(namespace: string): Promise<Pointer | null> {
    try {
      const pointer: Pointer = JSON.parse(
        await fs.readFile(
          await this.resolve(`pointers/${safePath(namespace)}/active.json`),
          "utf8",
        ),
      );
      if (
        !Number.isSafeInteger(pointer.generation) ||
        pointer.generation < 0 ||
        ["current", "previous", "candidate", "launching"].some((key) => {
          const value = pointer[key as keyof Pointer];
          return (
            value !== null &&
            (typeof value !== "string" || !/^sha256:[a-f0-9]{64}$/.test(value))
          );
        })
      )
        throw Error("Corrupt pointer");
      return validatePointer(pointer);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
      throw error;
    }
  }
  async writePointerAtomic(namespace: string, pointer: Pointer) {
    const destination = await this.resolve(
      `pointers/${safePath(namespace)}/active.json`,
    );
    await fs.mkdir(path.dirname(destination), { recursive: true });
    const temporary = destination + "." + randomUUID() + ".tmp";
    const file = await fs.open(temporary, "wx");
    try {
      await file.writeFile(JSON.stringify(pointer));
      await file.sync();
    } finally {
      await file.close();
    }
    try {
      await fs.rename(temporary, destination);
      const dir = await fs.open(path.dirname(destination), "r");
      try {
        await dir.sync();
      } finally {
        await dir.close();
      }
    } finally {
      await fs.rm(temporary, { force: true });
    }
  }
}
export class NodeDownloader implements Downloader {
  private storage: NodeModuleStorage;
  constructor(storage: NodeModuleStorage) {
    this.storage = storage;
  }
  async download({
    url,
    destinationHandle,
    expectedSize,
    signal,
  }: Parameters<Downloader["download"]>[0]) {
    const target = await this.storage.resolve(destinationHandle);
    if (!destinationHandle.startsWith("staging/"))
      throw Error("Downloads require staging");
    await fs.mkdir(path.dirname(target), { recursive: true });
    const response = await fetch(url, { signal, redirect: "error" });
    if (!response.ok || !response.body) throw Error(`HTTP ${response.status}`);
    let size = 0;
    const bounded = new Transform({
      transform(chunk, _encoding, callback) {
        size += chunk.length;
        if (size > expectedSize)
          callback(Error("Download exceeds declared size"));
        else callback(null, chunk);
      },
    });
    try {
      await pipeline(
        Readable.fromWeb(response.body as never),
        bounded,
        createWriteStream(target, { flags: "wx" }),
        { signal },
      );
      if (size !== expectedSize) throw Error("Download size mismatch");
    } catch (error) {
      await fs.rm(target, { force: true });
      throw error;
    }
  }
}
export function nodeSignatureVerifier(
  keys: Readonly<Record<string, string>>,
): SignatureVerifier {
  return {
    async verify({ payload, signature }) {
      if (
        signature.algorithm !== "ecdsa-p256-sha256" ||
        !Object.hasOwn(keys, signature.keyId)
      )
        return false;
      try {
        const key = createPublicKey(keys[signature.keyId]);
        if (
          key.asymmetricKeyType !== "ec" ||
          key.asymmetricKeyDetails?.namedCurve !== "prime256v1"
        )
          return false;
        return verify(
          "sha256",
          Buffer.from(payload),
          key,
          Buffer.from(signature.value, "base64"),
        );
      } catch {
        return false;
      }
    },
  };
}
