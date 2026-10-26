import { UITurboModule, UITurboModuleContext } from '@rnoh/react-native-openharmony';
import fs from '@ohos.file.fs';
import statvfs from '@ohos.file.statvfs';
import util from '@ohos.util';
import crypto from '@ohos.security.cryptoFramework';
import { BusinessError } from '@kit.BasicServicesKit';
import { FoundationFileError as FoundationError } from './FoundationFileError';
import { FilesBuildPolicy, allowDebugCleanup } from './FilesBuildPolicy';
interface ChildRecord { name: string; isDirectory: boolean; }
interface FileInfo { size: number; sha256: string; }
interface FileRecord { path: string; size: number; }
export class FoundationFiles extends UITurboModule {
  private readonly debugCleanup: boolean;
  constructor(ctx: UITurboModuleContext, policy: FilesBuildPolicy = {production:true,debug:false,internal:false}) {
    super(ctx); this.debugCleanup = allowDebugCleanup(policy);
  }
  private heldLocks: Map<string, fs.File> = new Map();
  private disposed: boolean = false;
  async acquireModuleLock(name: string, timeoutMs: number): Promise<string> {
    if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(name) || !Number.isInteger(timeoutMs) || timeoutMs < 0 || timeoutMs > 60000) throw new FoundationError('E_INVALID_REQUEST', 'Invalid lock');
    const dir = this.ctx.uiAbilityContext.filesDir + '/foundation-locks';
    if (!this.exists(dir)) fs.mkdirSync(dir);
    if (fs.lstatSync(dir).isSymbolicLink()) throw new FoundationError('E_FILE', 'Invalid lock root');
    const file = fs.openSync(dir + '/' + name, fs.OpenMode.CREATE | fs.OpenMode.READ_WRITE | fs.OpenMode.NOFOLLOW);
    const deadline = Date.now() + timeoutMs;
    try {
      while (!this.disposed) {
        try { file.tryLock(true); const token = util.generateRandomUUID(false); this.heldLocks.set(token, file); return token; }
        catch (error) { const code = (error as BusinessError).code; if (code !== 13900010 && code !== 13900034) throw new FoundationError('E_FILE', 'OS lock failed'); }
        if (Date.now() >= deadline) throw new FoundationError('E_TIMEOUT', 'Module lock timeout');
        await new Promise<void>((resolve) => setTimeout(resolve, Math.min(50, deadline - Date.now())));
      }
      throw new FoundationError('E_DISPOSED', 'File provider disposed');
    } catch (error) { fs.closeSync(file); throw error as Error; }
  }
  async releaseModuleLock(token: string): Promise<void> {
    const file = this.heldLocks.get(token);
    if (!file) throw new FoundationError('E_OWNER', 'Unknown lock token');
    this.heldLocks.delete(token);
    try { file.unlock(); } finally { fs.closeSync(file); }
  }
  override __onDestroy__(): void {
    this.disposed = true;
    const files = Array.from(this.heldLocks.values());
    this.heldLocks.clear();
    let firstError: Error | undefined = undefined;
    let failed = false;
    for (const file of files) {
      try { file.unlock(); }
      catch (error) { if (!failed) { failed = true; firstError = error as Error; } }
      finally {
        try { fs.closeSync(file); }
        catch (error) { if (!failed) { failed = true; firstError = error as Error; } }
      }
    }
    if (failed) throw firstError as Error;
  }
  async clearDebugNamespace(namespace: string): Promise<void> {
    if (!this.debugCleanup) throw new FoundationError('E_NOT_INTERNAL', 'Internal host required');
    if (!/^debug\/[A-Za-z0-9][A-Za-z0-9._-]{0,127}\/[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(namespace)) throw new FoundationError('E_INVALID_REQUEST', 'Invalid debug namespace');
    const remove = (handle: string, depth: number): void => {
      if (depth > 32) throw new FoundationError('E_FILE', 'Depth limit');
      const path = this.target(handle); if (!this.exists(path)) return;
      const stat = fs.lstatSync(path);
      if (stat.isDirectory()) { for (const child of fs.listFileSync(path)) remove(handle + '/' + child, depth + 1); fs.rmdirSync(path); }
      else if (stat.isFile()) fs.unlinkSync(path);
      else throw new FoundationError('E_FILE', 'Unsupported debug entry');
    };
    for (const prefix of ['installed','pointers']) { const handle = prefix + '/' + namespace; const path = this.target(handle); if (this.exists(path)) { remove(handle,0); this.syncParent(path); } }
  }
  async listChildren(path: string): Promise<ChildRecord[]> {
    const full = this.target(path); if (!this.exists(full)) return [];
    if (!fs.lstatSync(full).isDirectory()) throw new FoundationError('E_FILE', 'Not directory');
    const names = fs.listFileSync(full); if (names.length > 10000) throw new FoundationError('E_FILE', 'Inventory limit');
    return names.map((name: string): ChildRecord => { const info = fs.lstatSync(this.target(path + '/' + name)); if (!info.isFile() && !info.isDirectory()) throw new FoundationError('E_FILE', 'Unsupported entry'); return {name, isDirectory: info.isDirectory()}; });
  }
  private exists(path: string): boolean {
    try { fs.lstatSync(path); return true; } catch (error) {
      if ((error as BusinessError).code === 13900002) return false;
      throw new FoundationError('E_FILE', 'File inspection failed');
    }
  }
  root(): string {
    const value = this.ctx.uiAbilityContext.filesDir + '/foundation';
    if (!this.exists(value)) fs.mkdirSync(value);
    if (fs.lstatSync(value).isSymbolicLink()) throw new FoundationError('E_FILE', 'Symlink root forbidden');
    return value;
  }
  target(path: string, makeParent: boolean = false): string {
    if (typeof path !== 'string' || path.length < 1 || path.length > 1024 || !path.split('/').every((part: string) => /^[A-Za-z0-9_][A-Za-z0-9._-]*$/.test(part) && part !== '.' && part !== '..')) throw new FoundationError('E_FILE', 'Invalid relative path');
    let node = this.root(); const parts = path.split('/');
    for (let i = 0; i < parts.length; i++) {
      node += '/' + parts[i];
      if (this.exists(node)) {
        const info = fs.lstatSync(node);
        if (info.isSymbolicLink()) throw new FoundationError('E_FILE', 'Symlink forbidden');
        if (i < parts.length - 1 && !info.isDirectory()) throw new FoundationError('E_FILE', 'Parent is not directory');
      } else if (makeParent && i < parts.length - 1) fs.mkdirSync(node);
    }
    return node;
  }
  async writeBase64(path: string, value: string): Promise<void> {
    if (value.length > 1398104 || !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(value)) throw new FoundationError('E_FILE', 'Invalid or oversized base64');
    const data = new util.Base64Helper().decodeSync(value);
    if (data.length > 1048576) throw new FoundationError('E_FILE', 'Small file limit');
    const name = this.target(path, true);
    if (this.exists(name)) throw new FoundationError('E_FILE', 'File exists');
    const file = fs.openSync(name, fs.OpenMode.CREATE | fs.OpenMode.WRITE_ONLY | fs.OpenMode.NOFOLLOW);
    try {
      let offset = 0;
      while (offset < data.length) {
        const count = fs.writeSync(file.fd, data.slice(offset).buffer, { });
        if (count <= 0) throw new FoundationError('E_FILE', 'Short write');
        offset += count;
      }
      fs.fsyncSync(file.fd);
    } catch (error) { fs.closeSync(file); fs.unlinkSync(name); throw new FoundationError('E_FILE', 'Write failed'); }
    fs.closeSync(file);
  }
  async readBase64(path: string): Promise<string> {
    const name = this.target(path); const info = fs.lstatSync(name);
    if (!info.isFile() || info.size > 1048576) throw new FoundationError('E_FILE', 'Missing or oversized file');
    const data = new Uint8Array(info.size); const file = fs.openSync(name, fs.OpenMode.READ_ONLY | fs.OpenMode.NOFOLLOW);
    try {
      let offset = 0;
      while (offset < data.length) {
        const part = new ArrayBuffer(data.length - offset); const count = fs.readSync(file.fd, part, { });
        if (count <= 0) throw new FoundationError('E_FILE', 'Short read');
        data.set(new Uint8Array(part, 0, count), offset); offset += count;
      }
    } finally { fs.closeSync(file); }
    return new util.Base64Helper().encodeToStringSync(data);
  }
  async remove(path: string): Promise<void> {
    const name = this.target(path); if (!this.exists(name)) return;
    if (!fs.lstatSync(name).isFile()) throw new FoundationError('E_FILE', 'Only files can be removed');
    fs.unlinkSync(name);
  }
  async commit(temp: string, destination: string): Promise<void> {
    const from = this.target(temp); const to = this.target(destination, true);
    if (!fs.lstatSync(from).isFile()) throw new FoundationError('E_FILE', 'Source not file');
    if (this.exists(to) && !fs.lstatSync(to).isFile()) throw new FoundationError('E_FILE', 'Destination not file');
    fs.renameSync(from, to);
  }

  async mkdir(path: string): Promise<void> {
    if (!path.startsWith('staging/')) throw new FoundationError('E_FILE', 'Only new staging directories allowed');
    const target = this.target(path, true);
    if (this.exists(target)) throw new FoundationError('E_FILE', 'Stage already exists');
    fs.mkdirSync(target);
  }
  async removeTree(path: string): Promise<void> {
    if (!path.startsWith('staging/') && !/^journals\/[A-Za-z0-9_][A-Za-z0-9._-]*\.json$/.test(path)) throw new FoundationError('E_FILE', 'Only staging or journal cleanup allowed');
    const start = this.target(path);
    if (!this.exists(start)) return;
    if (path.startsWith('journals/')) { if (!fs.lstatSync(start).isFile()) throw new FoundationError('E_FILE', 'Invalid journal'); fs.unlinkSync(start); this.syncParent(start); return; }
    if (!fs.lstatSync(start).isDirectory()) throw new FoundationError('E_FILE', 'Not a directory');
    const remove = (relative: string, depth: number): void => {
      if (depth > 32) throw new FoundationError('E_FILE', 'Directory depth limit');
      for (const child of fs.listFileSync(this.target(relative))) {
        const handle = relative + '/' + child; const full = this.target(handle); const info = fs.lstatSync(full);
        if (info.isDirectory()) remove(handle, depth + 1);
        else if (info.isFile()) fs.unlinkSync(full);
        else throw new FoundationError('E_FILE', 'Unsupported file type');
      }
      fs.rmdirSync(this.target(relative));
    };
    remove(path, 0);
  }
  async moveDirectory(source: string, destination: string): Promise<void> {
    if (!((source.startsWith('staging/') && destination.startsWith('installed/')) || (source.startsWith('installed/') && destination.startsWith('quarantine/')) || (source.startsWith('quarantine/') && destination.startsWith('installed/')))) throw new FoundationError('E_FILE', 'Invalid installation paths');
    const from = this.target(source); const to = this.target(destination, true);
    if (!fs.lstatSync(from).isDirectory() || this.exists(to)) throw new FoundationError('E_FILE', 'Missing stage or immutable destination exists');
    fs.renameSync(from, to);
    this.syncParent(to); this.syncParent(from);
  }
  syncParent(path: string): void {
    const parent = path.slice(0, path.lastIndexOf('/'));
    const file = fs.openSync(parent, fs.OpenMode.READ_ONLY | fs.OpenMode.DIR | fs.OpenMode.NOFOLLOW);
    try { fs.fsyncSync(file.fd); } finally { fs.closeSync(file); }
  }
  async readText(path: string): Promise<string | null> {
    const name = this.target(path); if (!this.exists(name)) return null;
    const encoded = await this.readBase64(path);
    return new util.TextDecoder('utf-8', { fatal: true }).decodeWithStream(new util.Base64Helper().decodeSync(encoded));
  }
  async writeTextAtomic(path: string, text: string): Promise<void> {
    if (!path.startsWith('pointers/') && !path.startsWith('staging/') && !/^journals\/[A-Za-z0-9_][A-Za-z0-9._-]*\.json$/.test(path) && !/^installed\/(release\/[A-Za-z0-9][A-Za-z0-9._-]*|debug\/[A-Za-z0-9][A-Za-z0-9._-]*\/[A-Za-z0-9][A-Za-z0-9._-]*)\/[a-f0-9]{64}\/signed-artifact\.json$/.test(path)) throw new FoundationError('E_FILE', 'Text write outside metadata');
    const bytes = new util.TextEncoder().encodeInto(text);
    if (bytes.length > 1048576) throw new FoundationError('E_FILE', 'Metadata size limit');
    const temp = path + '.' + util.generateRandomUUID(true) + '.tmp';
    try {
      await this.writeBase64(temp, new util.Base64Helper().encodeToStringSync(bytes));
      await this.commit(temp, path); this.syncParent(this.target(path));
    } finally { await this.remove(temp); }
  }
  async fileUrl(handle: string): Promise<string> {
    const name = this.target(handle);
    if (!fs.lstatSync(name).isFile()) throw new FoundationError('E_FILE', 'Not a file');
    return 'file://' + name.split('/').map((part: string) => encodeURIComponent(part)).join('/');
  }

  async inspectFile(handle: string): Promise<FileInfo> {
    const name = this.target(handle);
    const info = fs.lstatSync(name);
    if (!info.isFile() || info.size > 536870912) throw new FoundationError('E_FILE', 'Not a file');
    const file = fs.openSync(name, fs.OpenMode.READ_ONLY | fs.OpenMode.NOFOLLOW);
    const md = crypto.createMd('SHA256'); let size = 0;
    try {
      while (size < info.size) {
        const chunk = new ArrayBuffer(Math.min(65536, info.size - size));
        const count = fs.readSync(file.fd, chunk, { });
        if (count <= 0) throw new FoundationError('E_FILE', 'Short read');
        await md.update({ data: new Uint8Array(chunk, 0, count) }); size += count;
      }
    } finally { fs.closeSync(file); }
    const digest = md.digestSync().data;
    return { size: size, sha256: Array.from(digest).map((b: number) => b.toString(16).padStart(2, '0')).join('') };
  }
  async freeBytes(): Promise<number> { return statvfs.getFreeSize(this.root()); }
  async list(prefix: string): Promise<FileRecord[]> {
    const start = this.target(prefix); const records: FileRecord[] = [];
    if (!this.exists(start)) return records;
    if (!fs.lstatSync(start).isDirectory()) throw new FoundationError('E_FILE', 'Not a directory');
    const visit = (relative: string, depth: number): void => {
      if (depth > 16 || records.length > 10000) throw new FoundationError('E_FILE', 'Inventory bound exceeded');
      for (const name of fs.listFileSync(this.target(relative))) {
        const child = relative + '/' + name; const info = fs.lstatSync(this.target(child));
        if (info.isFile()) records.push({ path: child, size: info.size });
        else if (info.isDirectory()) visit(child, depth + 1);
        else throw new FoundationError('E_FILE', 'Unsupported file type');
      }
    };
    visit(prefix, 0); return records;
  }
}
