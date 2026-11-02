import fs from "@ohos.file.fs";
import util from "@ohos.util";
import process from "@ohos.process";
import { BusinessError } from "@kit.BasicServicesKit";
import { DiagnosticPersistence } from "./DiagnosticsModel";

/** Native host supplies UIAbilityContext.filesDir. This private sandbox blocks
 * traversal by other application UIDs; this API does not provide chmod. */
export class DiagnosticsFileStore implements DiagnosticPersistence {
  private root: string;
  private path: string;
  private filesDir: string;
  constructor(filesDir: string) {
    if (
      !filesDir.startsWith("/") ||
      filesDir.includes("/../") ||
      filesDir.endsWith("/..")
    )
      throw new Error("E_DIAGNOSTICS_STORAGE");
    this.filesDir = filesDir;
    this.checkDirectory(filesDir);
    this.root = filesDir + "/foundation-native-diagnostics";
    if (!this.exists(this.root)) fs.mkdirSync(this.root);
    this.checkDirectory(this.root);
    this.path = this.root + "/queue.json";
    this.cleanTemporaryFiles();
  }
  private ownedPermissions(info: fs.Stat): boolean {
    // Harmony's OS-managed filesDir is 0770 and its private app group is the
    // app UID (verified on API23). Other application UIDs cannot join that group.
    // Do not accept a writable shared/system group or any other-user write bit.
    return (
      info.uid === process.uid &&
      (info.mode & 0o002) === 0 &&
      ((info.mode & 0o020) === 0 || info.gid === process.uid)
    );
  }
  private checkDirectory(path: string): void {
    const info = fs.lstatSync(path);
    if (
      info.isSymbolicLink() ||
      !info.isDirectory() ||
      !this.ownedPermissions(info)
    )
      throw new Error("E_DIAGNOSTICS_STORAGE");
  }
  private checkRoot(): void {
    this.checkDirectory(this.filesDir);
    this.checkDirectory(this.root);
  }
  private exists(path: string): boolean {
    try {
      fs.lstatSync(path);
      return true;
    } catch (error) {
      if ((error as BusinessError).code === 13900002) return false;
      throw new Error("E_DIAGNOSTICS_STORAGE");
    }
  }
  private checkFile(info: fs.Stat): void {
    if (
      !info.isFile() ||
      info.isSymbolicLink() ||
      !this.ownedPermissions(info) ||
      info.size > 524288
    )
      throw new Error("E_DIAGNOSTICS_STORAGE");
  }
  private cleanTemporaryFiles(): void {
    this.checkRoot();
    // Only this SDK's interrupted atomic writes; never inspect/delete OS logs.
    for (const name of fs.listFileSync(this.root)) {
      if (/^queue-[a-fA-F0-9-]{32,36}\.part$/.test(name)) {
        const path = this.root + "/" + name;
        this.checkFile(fs.lstatSync(path));
        fs.unlinkSync(path);
      }
    }
  }
  read(): string | null {
    this.checkRoot();
    if (!this.exists(this.path)) return null;
    const info = fs.lstatSync(this.path);
    this.checkFile(info);
    const file = fs.openSync(
      this.path,
      fs.OpenMode.READ_ONLY | fs.OpenMode.NOFOLLOW,
    );
    try {
      const opened = fs.statSync(file.fd);
      this.checkFile(opened);
      if (opened.ino !== info.ino || opened.size !== info.size)
        throw new Error("E_DIAGNOSTICS_STORAGE");
      const data = new Uint8Array(opened.size);
      let offset = 0;
      while (offset < data.length) {
        const chunk = new ArrayBuffer(data.length - offset);
        const count = fs.readSync(file.fd, chunk);
        if (count <= 0) throw new Error("E_DIAGNOSTICS_STORAGE");
        data.set(new Uint8Array(chunk, 0, count), offset);
        offset += count;
      }
      return new util.TextDecoder("utf-8", { fatal: true }).decodeToString(
        data,
      );
    } finally {
      fs.closeSync(file);
    }
  }
  commit(value: string): void {
    this.cleanTemporaryFiles();
    const bytes = new util.TextEncoder().encodeInto(value);
    // Old queue plus one atomic temporary write is at most 1 MiB.
    if (bytes.length > 524288) throw new Error("E_DIAGNOSTICS_CAPACITY");
    const temp =
      this.root + "/queue-" + util.generateRandomUUID(false) + ".part";
    if (this.exists(temp)) throw new Error("E_DIAGNOSTICS_STORAGE");
    let renamed = false;
    try {
      // SDK OpenMode has no EXCL. Unpredictable names, trusted private directory,
      // owner checks and NOFOLLOW form the boundary; same-UID compromise is out of scope.
      const file = fs.openSync(
        temp,
        fs.OpenMode.CREATE | fs.OpenMode.WRITE_ONLY | fs.OpenMode.NOFOLLOW,
      );
      try {
        this.checkFile(fs.statSync(file.fd));
        let offset = 0;
        while (offset < bytes.length) {
          const count = fs.writeSync(file.fd, bytes.slice(offset).buffer);
          if (count <= 0) throw new Error("E_DIAGNOSTICS_STORAGE");
          offset += count;
        }
        fs.fsyncSync(file.fd);
      } finally {
        fs.closeSync(file);
      }
      this.checkRoot();
      if (this.exists(this.path)) this.checkFile(fs.lstatSync(this.path));
      fs.renameSync(temp, this.path);
      renamed = true;
      const dir = fs.openSync(
        this.root,
        fs.OpenMode.READ_ONLY | fs.OpenMode.DIR | fs.OpenMode.NOFOLLOW,
      );
      try {
        fs.fsyncSync(dir.fd);
      } finally {
        fs.closeSync(dir);
      }
    } finally {
      if (!renamed && this.exists(temp)) fs.unlinkSync(temp);
    }
  }
}
