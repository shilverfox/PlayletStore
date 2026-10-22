import { UITurboModule } from '@rnoh/react-native-openharmony';
import http from '@ohos.net.http';
import fs from '@ohos.file.fs';
import image from '@ohos.multimedia.image';
import crypto from '@ohos.security.cryptoFramework';
import util from '@ohos.util';
import deviceInfo from '@ohos.deviceInfo';
import BuildProfile from 'BuildProfile';
import { FOUNDATION_INTERNAL_HOST } from './InternalBuild';
import { FoundationError } from './FoundationNetwork';
import { CacheEntry, planCache, cacheBudget, cacheTtl } from './ImageCachePolicy';
interface Owner { moduleId: string; sessionId: string; }
interface Token extends Owner { requestId: string; }
interface Input extends Token { url: string; policy: string; accountScope?: string; headers?: Record<string,string>; maxBytes?: number; }
interface Output { uri: string; width: number; height: number; cached: boolean; }
class ImageTask {
  input: Input; client: http.HttpRequest; reject: (e: FoundationError) => void; settled: boolean = false; path: string = ''; temp: string = '';
  constructor(input: Input, reject: (e: FoundationError) => void) { this.input = input; this.reject = reject; this.client = http.createHttp(); }
}
export class FoundationImage extends UITurboModule {
  private static instances: Set<FoundationImage> = new Set();
  private tasks: Map<string,ImageTask> = new Map();
  private recent: Set<string> = new Set();
  private disposed: boolean = false;
  private valid(owner: Owner): boolean { return [owner.moduleId,owner.sessionId].every((v: string) => typeof v === 'string' && v.length > 0 && v.length <= 256 && !/[\x00-\x1f]/.test(v)); }
  private scope(input: Input): string { return input.policy === 'public' ? 'public' : 'private-' + input.accountScope!; }
  private directory(scope: string): string {
    const root = this.ctx.uiAbilityContext.cacheDir + '/foundation-images';
    if (!fs.accessSync(root)) fs.mkdirSync(root);
    if (fs.lstatSync(root).isSymbolicLink()) throw new FoundationError('E_FILE','Symlink forbidden');
    const path = root + '/' + scope;
    if (!fs.accessSync(path)) fs.mkdirSync(path);
    if (!fs.lstatSync(path).isDirectory() || fs.lstatSync(path).isSymbolicLink()) throw new FoundationError('E_FILE','Invalid cache directory');
    return path;
  }
  private metadata(path: string): CacheEntry | undefined {
    const meta = path + '.meta';
    if (!fs.accessSync(meta)) return undefined;
    const st = fs.lstatSync(meta);
    if (!st.isFile() || st.isSymbolicLink() || st.size > 1024) throw new FoundationError('E_FILE','Invalid cache metadata');
    try { const entry = JSON.parse(fs.readTextSync(meta)) as CacheEntry; if (!entry || !Number.isFinite(entry.createdAt) || !Number.isFinite(entry.accessedAt) || entry.createdAt < 0 || entry.accessedAt < 0 || entry.createdAt > Date.now() || entry.accessedAt > Date.now()) return undefined; return entry; } catch (_) { return undefined; }
  }
  private saveMetadata(path: string, entry: CacheEntry): void {
    const temp = path + '.meta.tmp'; const file = fs.openSync(temp,fs.OpenMode.CREATE | fs.OpenMode.TRUNC | fs.OpenMode.WRITE_ONLY | fs.OpenMode.NOFOLLOW);
    try { const data = new util.TextEncoder().encodeInto(JSON.stringify(entry)); let offset = 0; while (offset < data.length) { const n = fs.writeSync(file.fd,data.slice(offset).buffer); if (n <= 0) throw new FoundationError('E_FILE','Metadata write failed'); offset += n; } fs.fsyncSync(file.fd); } finally { fs.closeSync(file); }
    fs.renameSync(temp,path + '.meta');
  }
  private prune(scope: string, incoming: number, exclude: string = ''): void {
    const dir = this.directory(scope); const entries: CacheEntry[] = []; const protectedNames: string[] = []; const activeTemps: string[] = [];
    for (const instance of FoundationImage.instances) for (const task of instance.tasks.values()) { if (task.path.startsWith(dir + '/')) protectedNames.push(task.path.slice(dir.length + 1)); if (task.temp) activeTemps.push(task.temp); }
    for (const name of fs.listFileSync(dir)) {
      const path = dir + '/' + name; const st = fs.lstatSync(path);
      if (!st.isFile() || st.isSymbolicLink()) throw new FoundationError('E_FILE','Invalid cache entry');
      if (name.endsWith('.partial')) { if (!activeTemps.includes(path)) fs.unlinkSync(path); continue; }
      if (name.endsWith('.meta.tmp')) { fs.unlinkSync(path); continue; }
      if (name.endsWith('.meta')) { if (!fs.accessSync(path.slice(0,-5))) fs.unlinkSync(path); continue; }
      if (!/^[a-f0-9]{64}$/.test(name)) throw new FoundationError('E_FILE','Unexpected cache file');
      if (name === exclude) continue;
      const meta = this.metadata(path);
      entries.push({name,bytes:st.size,createdAt:meta?.createdAt ?? -1,accessedAt:meta?.accessedAt ?? -1});
    }
    const plan = planCache(entries,protectedNames,Date.now(),cacheBudget(scope !== 'public'),cacheTtl(scope !== 'public'),incoming);
    for (const name of plan.remove) { const path = dir + '/' + name; fs.unlinkSync(path); if (fs.accessSync(path + '.meta')) fs.unlinkSync(path + '.meta'); }
    if (!plan.admitted) throw new FoundationError('E_BUSY','Cache budget pinned by active readers');
  }
  private finish(task: ImageTask): boolean { if (task.settled) return false; task.settled = true; this.tasks.delete(task.input.requestId); task.client.destroy(); return true; }
  private async describe(path: string, cached: boolean): Promise<Output> {
    if (!fs.lstatSync(path).isFile() || fs.lstatSync(path).isSymbolicLink()) throw new FoundationError('E_FILE','Invalid image cache');
    const source = image.createImageSource(path);
    try {
      const info = await source.getImageInfo(); const w = info.size.width; const h = info.size.height;
      if (w < 1 || h < 1 || w > 16384 || h > 16384 || w * h > 32000000) throw new FoundationError('E_IMAGE_TOO_LARGE','Image dimensions exceed limit');
      return { uri: 'file://' + path, width: w, height: h, cached };
    } finally { await source.release(); }
  }
  async resolve(input: Input): Promise<Output> {
    if (this.disposed) throw new FoundationError('E_DISPOSED','Disposed');
    FoundationImage.instances.add(this);
    const limit = input.maxBytes ?? 10485760;
    const local = BuildProfile.DEBUG && FOUNDATION_INTERNAL_HOST && /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?\//.test(input.url);
    if (deviceInfo.sdkApiVersion < 23 || !this.valid(input) || typeof input.requestId !== 'string' || !/^[A-Za-z0-9._:-]{1,256}$/.test(input.requestId) || (!/^https:\/\/[^\s/@]+(?:[/?#]|$)/.test(input.url) && !local) || !['public','private'].includes(input.policy) || !Number.isInteger(limit) || limit < 1 || limit > 33554432) throw new FoundationError('E_INVALID_REQUEST','Invalid image request');
    if (input.policy === 'private' && (typeof input.accountScope !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(input.accountScope))) throw new FoundationError('E_INVALID_REQUEST','Private account required');
    const headers = input.headers ?? {};
    for (const key of Object.keys(headers)) if (!/^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/.test(key) || typeof headers[key] !== 'string' || /[\r\n]/.test(headers[key]) || (input.policy === 'public' && ['authorization','cookie','proxy-authorization'].includes(key.toLowerCase()))) throw new FoundationError('E_INVALID_REQUEST','Invalid public/auth header');
    if (this.tasks.has(input.requestId) || this.recent.has(input.requestId)) throw new FoundationError('E_DUPLICATE','Request reused');
    if (this.tasks.size >= 16 || this.recent.size >= 10000) throw new FoundationError('E_BUSY','Image capacity reached');
    this.recent.add(input.requestId);
    return new Promise<Output>((resolve,reject) => {
      const task = new ImageTask(input,reject); this.tasks.set(input.requestId,task);
      this.load(task,limit,headers).then((output: Output) => { if (this.finish(task)) resolve(output); }).catch(() => { if (this.finish(task)) reject(new FoundationError('E_IMAGE','Image fetch or decode failed')); });
    });
  }
  private async load(task: ImageTask, limit: number, headers: Record<string,string>): Promise<Output> {
    const input = task.input; const md = crypto.createMd('SHA256');
    const pairs = Object.keys(headers).sort().map((k: string) => k.toLowerCase() + ':' + headers[k]);
    await md.update({data: new util.TextEncoder().encodeInto(JSON.stringify([input.url,pairs]))});
    const hash = Array.from((await md.digest()).data).map((v: number) => v.toString(16).padStart(2,'0')).join('');
    if (task.settled) throw new FoundationError('E_CANCELLED','Cancelled');
    const scope = this.scope(input); this.prune(scope,0);
    const dir = this.directory(scope); const path = dir + '/' + hash; task.path = path;
    const meta = this.metadata(path);
    if (fs.accessSync(path) && fs.lstatSync(path).size <= limit && meta && meta.createdAt >= 0 && meta.createdAt <= Date.now() && Date.now() - meta.createdAt < cacheTtl(scope !== 'public')) {
      const output = await this.describe(path,true);
      if (task.settled) throw new FoundationError('E_CANCELLED','Cancelled');
      this.saveMetadata(path,{name:hash,bytes:fs.lstatSync(path).size,createdAt:meta.createdAt,accessedAt:Date.now()});
      return output;
    }
    const result = await task.client.request(input.url,{method:http.RequestMethod.GET,header:headers,expectDataType:http.HttpDataType.ARRAY_BUFFER,maxLimit:limit,maxRedirects:0,usingCache:false,connectTimeout:15000,readTimeout:30000});
    if (task.settled) throw new FoundationError('E_CANCELLED','Cancelled');
    if (result.responseCode < 200 || result.responseCode >= 300 || !(result.result instanceof ArrayBuffer) || result.result.byteLength > limit) throw new FoundationError('E_IMAGE','Invalid response');
    const temp = dir + '/' + util.generateRandomUUID(false) + '.partial'; task.temp = temp;
    try {
    const file = fs.openSync(temp,fs.OpenMode.CREATE | fs.OpenMode.WRITE_ONLY | fs.OpenMode.NOFOLLOW);
    try { const bytes = new Uint8Array(result.result); let offset = 0; while (offset < bytes.length) { const n = fs.writeSync(file.fd,bytes.slice(offset).buffer); if (n <= 0) throw new FoundationError('E_FILE','Short write'); offset += n; } fs.fsyncSync(file.fd); } finally { fs.closeSync(file); }
      const value = await this.describe(temp,false);
      if (task.settled) throw new FoundationError('E_CANCELLED','Cancelled');
      this.prune(scope,result.result.byteLength,hash);
      fs.renameSync(temp,path); this.saveMetadata(path,{name:hash,bytes:result.result.byteLength,createdAt:Date.now(),accessedAt:Date.now()}); return {uri:'file://' + path,width:value.width,height:value.height,cached:false};
    } finally { if (fs.accessSync(temp)) fs.unlinkSync(temp); }
  }
  async cancel(input: Token): Promise<boolean> {
    const task = this.tasks.get(input.requestId); if (!task) return false;
    if (task.input.moduleId !== input.moduleId || task.input.sessionId !== input.sessionId) throw new FoundationError('E_OWNER','Owner mismatch');
    if (!this.finish(task)) return false; task.reject(new FoundationError('E_CANCELLED','Cancelled')); return true;
  }
  async cancelScope(owner: Owner): Promise<number> { let n = 0; for (const task of Array.from(this.tasks.values())) if (task.input.moduleId === owner.moduleId && task.input.sessionId === owner.sessionId) { if (await this.cancel(task.input)) n++; } return n; }
  private clear(scope: string): void {
    for (const instance of FoundationImage.instances) for (const task of Array.from(instance.tasks.values())) if (instance.scope(task.input) === scope && instance.finish(task)) task.reject(new FoundationError('E_CANCELLED','Cache cleared'));
    const dir = this.directory(scope);
    for (const name of fs.listFileSync(dir)) { const path = dir + '/' + name; if (!fs.lstatSync(path).isFile() || fs.lstatSync(path).isSymbolicLink()) throw new FoundationError('E_FILE','Invalid cache entry'); fs.unlinkSync(path); }
  }
  async clearPrivate(accountScope: string): Promise<void> { if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(accountScope)) throw new FoundationError('E_INVALID_REQUEST','Invalid account'); this.clear('private-' + accountScope); }
  async clearPublic(): Promise<void> { this.clear('public'); }
  override __onDestroy__(): void { this.disposed = true; FoundationImage.instances.delete(this); for (const task of Array.from(this.tasks.values())) if (this.finish(task)) task.reject(new FoundationError('E_DISPOSED','Disposed')); }
}
