import {
  mkdir,
  readFile,
  writeFile,
  lstat,
  readdir,
  realpath,
  unlink,
  rename,
  statfs,
} from "node:fs/promises";
import path from "node:path";
import { validateFilePath } from "./src/index.ts";
export async function createNodeFileAdapter(directory) {
  await mkdir(directory, { recursive: true });
  const root = await realpath(directory);
  async function resolve(file) {
    validateFilePath(file);
    const parts = file.split("/");
    let current = root;
    for (let i = 0; i < parts.length; i++) {
      current = path.join(current, parts[i]);
      try {
        const stat = await lstat(current);
        if (
          stat.isSymbolicLink() ||
          (i < parts.length - 1 && !stat.isDirectory())
        )
          throw new Error("Unsafe file boundary");
      } catch (error) {
        if (error.code !== "ENOENT") throw error;
      }
    }
    return current;
  }
  return {
    async write(file, bytes) {
      const target = await resolve(file);
      await mkdir(path.dirname(target), { recursive: true });
      await resolve(file);
      await writeFile(target, bytes, { flag: "wx" });
    },
    async read(file) {
      return new Uint8Array(await readFile(await resolve(file)));
    },
    async remove(file) {
      try {
        await unlink(await resolve(file));
      } catch (error) {
        if (error.code !== "ENOENT") throw error;
      }
    },
    async commit(temp, target) {
      const dest = await resolve(target);
      await mkdir(path.dirname(dest), { recursive: true });
      await resolve(target);
      await rename(await resolve(temp), dest);
    },
    async freeBytes() {
      const stat = await statfs(root);
      return stat.bavail * stat.bsize;
    },
    async list(prefix) {
      const start = await resolve(prefix);
      const records = [];
      async function walk(dir) {
        let items;
        try {
          items = await readdir(dir, { withFileTypes: true });
        } catch (error) {
          if (error.code === "ENOENT") return;
          throw error;
        }
        for (const item of items) {
          const target = path.join(dir, item.name);
          if (item.isSymbolicLink()) throw new Error("Unsafe file boundary");
          if (item.isDirectory()) await walk(target);
          else if (item.isFile()) {
            const stat = await lstat(target);
            records.push({
              path: path.relative(root, target).split(path.sep).join("/"),
              size: stat.size,
            });
          } else throw new Error("Unsupported file");
        }
      }
      await walk(start);
      return records;
    },
  };
}
