import { UITurboModule } from '@rnoh/react-native-openharmony';
import nativeUpload from 'libfoundation_upload.so';
import BuildProfile from 'BuildProfile';
import { FOUNDATION_INTERNAL_HOST } from './InternalBuild';
import { UploadSpec, TransferProgressGate, TransferProgress, validateUpload } from './TransferPolicy';
import { Snapshot, createUploadSnapshot } from './UploadSnapshot';
import http from '@ohos.net.http';
import util from '@ohos.util';
import fs from '@ohos.file.fs';
import crypto from '@ohos.security.cryptoFramework';
import { FoundationFiles } from './FoundationFiles';
import deviceInfo from '@ohos.deviceInfo';
import { BusinessError } from '@kit.BasicServicesKit';

export class FoundationError extends Error {
  code: string;
  constructor(code: string, message: string) { super(message); this.code = code; }
}
interface Owner { moduleId: string; sessionId: string; }
interface CancelInput extends Owner { requestId: string; }
interface RequestInput extends CancelInput {
  protocolVersion: number; taskId: string; url: string; method: string;
  headers: Record<string, string>; body?: string; maxResponseBytes: number;
}
interface DownloadInput extends CancelInput { protocolVersion: number; taskId: string; url: string; destinationHandle: string; expectedSize: number; maxBytes: number; headers?: Record<string, string>; }
interface DownloadResponse { requestId: string; handle: string; size: number; sha256: string; }
interface UploadResponse extends Response { size: number; sha256: string; }
interface Response { requestId: string; status: number; headers: Record<string, string>; bodyText: string; }
class Task {
  input: RequestInput;
  client: http.HttpRequest;
  reject: (error: FoundationError) => void;
  settled: boolean = false;
  progress: TransferProgressGate = new TransferProgressGate();
  cleanup: () => void = () => {};
  constructor(input: RequestInput, client: http.HttpRequest, reject: (error: FoundationError) => void) {
    this.input = input; this.client = client; this.reject = reject;
  }
}
export class FoundationNetwork extends UITurboModule {
  private active: Map<string, Task> = new Map();
  private retired: Set<string> = new Set();
  private history: string[] = [];
  private disposed: boolean = false;
  private ownerValid(owner: Owner): boolean {
    return [owner.moduleId, owner.sessionId].every((v: string) => typeof v === 'string' && v.length > 0 && v.length <= 256 && !/[\x00-\x1f]/.test(v));
  }
  private finish(task: Task): boolean {
    if (task.settled) return false;
    task.settled = true; this.active.delete(task.input.requestId);
    this.retired.add(task.input.requestId); this.history.push(task.input.requestId);
    if (this.history.length > 10000) this.retired.delete(this.history.shift()!);
    task.client.destroy(); task.cleanup(); return true;
  }
  private progress(task: Task, direction: string, bytes: number, total: number): void {
    if (!task.progress.accept(bytes,total,Date.now(),task.settled)) return;
    const event: TransferProgress = { requestId: task.input.requestId, moduleId: task.input.moduleId, sessionId: task.input.sessionId, direction, transferredBytes: bytes, totalBytes: total };
    this.ctx.rnInstance.emitDeviceEvent('FoundationNetworkProgress',event);
  }
  async upload(input: UploadSpec): Promise<UploadResponse> {
    if (this.disposed) throw new FoundationError('E_DISPOSED','Module disposed');
    try { validateUpload(input); if (input.body.kind === 'multipart') { let bytes = 0; for (const key of Object.keys(input.body.fields!)) bytes += new util.TextEncoder().encodeInto(input.body.fields![key]).length; if (bytes > 65536) throw new Error('Multipart fields limit'); } } catch (error) { throw new FoundationError('E_INVALID_REQUEST','Invalid upload'); }
    if (this.active.has(input.requestId) || this.retired.has(input.requestId)) throw new FoundationError('E_DUPLICATE','Request ID reused');
    if (this.active.size >= 64) throw new FoundationError('E_BUSY','Too many requests');
    const files = new FoundationFiles(this.ctx); const source = files.target(input.sourceHandle);
    return new Promise<UploadResponse>((resolve,reject) => {
      const ownerInput: RequestInput = {protocolVersion:1,taskId:input.taskId,requestId:input.requestId,moduleId:input.moduleId,sessionId:input.sessionId,url:input.url,method:input.method,headers:input.headers,maxResponseBytes:input.maxResponseBytes};
      const task = new Task(ownerInput,http.createHttp(),reject); this.active.set(input.requestId,task);
      let snapshot: Snapshot | undefined = undefined; let timer: number = -1; const token = util.generateRandomUUID(false);
      task.cleanup = () => { nativeUpload.cancel(token); if (timer !== -1) clearInterval(timer); if (snapshot) { try { fs.closeSync(snapshot.file); } catch (error) {} try { fs.unlinkSync(snapshot.path); } catch (error) {} snapshot = undefined; } };
      const work = async (): Promise<void> => {
        try {
          const prepared = await createUploadSnapshot(input,source,this.ctx.uiAbilityContext.filesDir + '/foundation-upload',() => task.settled,(value: Snapshot) => { snapshot = value; });
          if (task.settled) return;
          const headers: string[] = Object.keys(input.headers).map((key: string) => key + ': ' + input.headers[key]); headers.push('Content-Type: '+prepared.contentType);
          const promise = nativeUpload.start(token,input.url,input.method,headers,prepared.file.fd,prepared.size,input.maxResponseBytes,BuildProfile.DEBUG && FOUNDATION_INTERNAL_HOST);
          timer = setInterval(() => { if (task.settled) return; const p = nativeUpload.poll(token); if (p.sent !== undefined && p.total !== undefined && p.total === prepared.size) this.progress(task,'upload',p.sent,p.total); },100);
          const response = await promise; if (task.settled) return;
          if (response.bytes.byteLength > input.maxResponseBytes) throw new FoundationError('E_RESPONSE_TOO_LARGE','Upload response too large');
          let bodyText: string; try { bodyText = new util.TextDecoder('utf-8',{fatal:true}).decodeWithStream(new Uint8Array(response.bytes)); } catch (error) { throw new FoundationError('E_DECODE','Upload response invalid UTF-8'); }
          this.progress(task,'upload',response.sent,prepared.size);
          if (this.finish(task)) resolve({requestId:input.requestId,status:response.status,headers:response.headers,bodyText,size:input.expectedSize,sha256:prepared.sha256});
        } catch (error) { const nativeError = error as BusinessError; if (this.finish(task)) reject(error instanceof FoundationError ? error : new FoundationError(typeof nativeError.code === 'string' ? String(nativeError.code) : 'E_FILE','Upload failed')); }
      }; void work();
    });
  }
  async request(input: RequestInput): Promise<Response> {
    if (this.disposed) throw new FoundationError('E_DISPOSED', 'Module disposed');
    // Redirect suppression is a required transport policy and needs API23.
    if (deviceInfo.sdkApiVersion < 23) throw new FoundationError('E_INVALID_REQUEST', 'Network provider requires API23 redirect control');
    if (input.protocolVersion !== 1 || !this.ownerValid(input) || typeof input.requestId !== 'string' || input.requestId.length < 1 || input.requestId.length > 512 || typeof input.taskId !== 'string' || input.taskId.length < 1 || !/^https?:\/\/[^\s/@]+(?::\d+)?(?:[/?#]|$)/.test(input.url) || !['GET','HEAD','POST','PUT','PATCH','DELETE','OPTIONS'].includes(input.method) || !Number.isInteger(input.maxResponseBytes) || input.maxResponseBytes < 1 || input.maxResponseBytes > 8388608) throw new FoundationError('E_INVALID_REQUEST', 'Invalid request');
    if (input.body !== undefined && new util.TextEncoder().encodeInto(input.body).length > 8388608) throw new FoundationError('E_INVALID_REQUEST', 'Body too large');
    for (const key of Object.keys(input.headers)) if (!/^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/.test(key) || /[\r\n]/.test(input.headers[key])) throw new FoundationError('E_INVALID_REQUEST', 'Invalid header');
    if (this.active.has(input.requestId) || this.retired.has(input.requestId)) throw new FoundationError('E_DUPLICATE', 'Request ID reused');
    if (this.active.size >= 64) throw new FoundationError('E_BUSY', 'Too many requests');
    return new Promise<Response>((resolve, reject) => {
      const task = new Task(input, http.createHttp(), reject); this.active.set(input.requestId, task);
      const options: http.HttpRequestOptions = { method: input.method as http.RequestMethod, header: input.headers, extraData: input.body, expectDataType: http.HttpDataType.ARRAY_BUFFER, maxLimit: input.maxResponseBytes, maxRedirects: 0, usingCache: false, connectTimeout: 15000, readTimeout: 30000 };
      try { task.client.request(input.url, options).then((result: http.HttpResponse) => {
        if (task.settled) return;
        try {
          if (!(result.result instanceof ArrayBuffer)) throw new FoundationError('E_DECODE', 'Expected bytes');
          const bytes = new Uint8Array(result.result);
          if (bytes.length > input.maxResponseBytes) throw new FoundationError('E_RESPONSE_TOO_LARGE', 'Response too large');
          const text = new util.TextDecoder('utf-8', { fatal: true }).decodeWithStream(bytes);
          const headers: Record<string, string> = {};
          const nativeHeaders = result.header as Record<string, Object>;
          for (const key of Object.keys(nativeHeaders)) headers[key.toLowerCase()] = String(nativeHeaders[key]);
          if (this.finish(task)) resolve({ requestId: input.requestId, status: result.responseCode, headers: headers, bodyText: text });
        } catch (error) { if (this.finish(task)) reject(error instanceof FoundationError ? error : new FoundationError('E_DECODE', 'Response decode failed')); }
      }).catch((error: BusinessError) => {
        if (this.finish(task)) reject(new FoundationError(error.code === 2300028 ? 'E_TIMEOUT' : error.code === 2300063 ? 'E_RESPONSE_TOO_LARGE' : 'E_CONNECTION', 'Native request failed'));
      }); } catch (error) { if (this.finish(task)) reject(new FoundationError('E_CONNECTION', 'Request setup failed')); }
    });
  }
  async download(input: DownloadInput): Promise<DownloadResponse> {
    if (this.disposed) throw new FoundationError('E_DISPOSED', 'Module disposed');
    if (deviceInfo.sdkApiVersion < 23 || input.protocolVersion !== 1 || !this.ownerValid(input) || typeof input.requestId !== 'string' || input.requestId.length < 1 || input.requestId.length > 512 || !/^https?:\/\/[^\s/@]+(?::\d+)?(?:[/?#]|$)/.test(input.url) || !input.destinationHandle.startsWith('staging/') || !Number.isSafeInteger(input.expectedSize) || !Number.isSafeInteger(input.maxBytes) || input.expectedSize < 0 || input.maxBytes < input.expectedSize || input.maxBytes > 536870912) throw new FoundationError('E_INVALID_REQUEST', 'Invalid download');
    if (this.active.has(input.requestId) || this.retired.has(input.requestId)) throw new FoundationError('E_DUPLICATE', 'Request ID reused');
    if (this.active.size >= 64) throw new FoundationError('E_BUSY', 'Too many requests');
    const files = new FoundationFiles(this.ctx); const destination = files.target(input.destinationHandle, true);
    if (fs.accessSync(destination)) throw new FoundationError('E_INVALID_REQUEST', 'Destination exists');
    const temporary = files.target(input.destinationHandle + '.' + util.generateRandomUUID(true) + '.partial');
    const headers: Record<string, string> = input.headers ?? {};
    for (const key of Object.keys(headers)) if (!/^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/.test(key) || /[\r\n]/.test(headers[key])) throw new FoundationError('E_INVALID_REQUEST', 'Invalid header');
    return new Promise<DownloadResponse>((resolve, reject) => {
      const ownerInput: RequestInput = { protocolVersion: 1, taskId: input.taskId, requestId: input.requestId, moduleId: input.moduleId, sessionId: input.sessionId, url: input.url, method: 'GET', headers: headers, maxResponseBytes: input.maxBytes };
      const task = new Task(ownerInput, http.createHttp(), reject); this.active.set(input.requestId, task);
      let file: fs.File | undefined = undefined; let size = 0; let status: number | undefined = undefined; let ended = false;
      const md = crypto.createMd('SHA256');
      task.cleanup = () => {
        if (file) { try { fs.closeSync(file); } catch (error) {} file = undefined; }
        try { if (fs.accessSync(temporary)) fs.unlinkSync(temporary); } catch (error) {}
      };
      const fail = (code: string, message: string): void => { if (this.finish(task)) reject(new FoundationError(code, message)); };
      const complete = (): void => {
        if (task.settled || !ended || status === undefined) return;
        if (status < 200 || status >= 300) { fail('E_CONNECTION', 'Download HTTP status rejected'); return; }
        if (size !== input.expectedSize) { fail('E_DECODE', 'Download size mismatch'); return; }
        try {
          if (!file) throw new Error('Download file closed');
          fs.fsyncSync(file.fd); fs.closeSync(file); file = undefined;
          if (fs.accessSync(files.target(input.destinationHandle))) throw new Error('Destination appeared');
          const digest = Array.from(md.digestSync().data).map((b: number) => b.toString(16).padStart(2, '0')).join('');
          fs.renameSync(temporary, destination); files.syncParent(destination);
          this.progress(task,'download',size,input.expectedSize);
          if (this.finish(task)) resolve({ requestId: input.requestId, handle: input.destinationHandle, size: size, sha256: digest });
        } catch (error) { fail('E_FILE', 'Download commit failed'); }
      };
      try {
        file = fs.openSync(temporary, fs.OpenMode.CREATE | fs.OpenMode.WRITE_ONLY | fs.OpenMode.NOFOLLOW);
        task.client.on('dataReceive', (chunk: ArrayBuffer) => {
          if (task.settled) return;
          if (size + chunk.byteLength > input.maxBytes || size + chunk.byteLength > input.expectedSize) { fail('E_RESPONSE_TOO_LARGE', 'Download limit exceeded'); return; }
          try {
            if (!file) throw new Error('Download file closed');
            const bytes = new Uint8Array(chunk); let position = 0;
            while (position < bytes.length) { const written = fs.writeSync(file.fd, bytes.slice(position).buffer); if (written <= 0) throw new Error('Short write'); position += written; }
            md.updateSync({ data: bytes }); size += bytes.length; this.progress(task,'download',size,input.expectedSize);
          } catch (error) { fail('E_FILE', 'Download write failed'); }
        });
        task.client.on('dataEnd', () => { ended = true; complete(); });
        task.client.requestInStream(input.url, { method: http.RequestMethod.GET, header: headers, usingCache: false, maxRedirects: 0, connectTimeout: 15000, readTimeout: 30000 }).then((code: number) => { status = code; complete(); }).catch((error: BusinessError) => { fail(error.code === 2300028 ? 'E_TIMEOUT' : 'E_CONNECTION', 'Download transport failed'); });
      } catch (error) { fail('E_FILE', 'Download setup failed'); }
    });
  }
  async cancel(input: CancelInput): Promise<boolean> {
    if (!this.ownerValid(input)) throw new FoundationError('E_OWNER', 'Invalid owner');
    const task = this.active.get(input.requestId); if (!task) return false;
    if (task.input.moduleId !== input.moduleId || task.input.sessionId !== input.sessionId) throw new FoundationError('E_OWNER', 'Owner mismatch');
    if (!this.finish(task)) return false;
    task.reject(new FoundationError('E_CANCELLED', 'Cancelled')); return true;
  }
  async cancelScope(owner: Owner): Promise<number> {
    if (!this.ownerValid(owner)) throw new FoundationError('E_OWNER', 'Invalid owner');
    let count = 0;
    for (const task of Array.from(this.active.values())) if (task.input.moduleId === owner.moduleId && task.input.sessionId === owner.sessionId) { if (await this.cancel(task.input)) count++; }
    return count;
  }
  override __onDestroy__(): void {
    this.disposed = true;
    for (const task of Array.from(this.active.values())) if (this.finish(task)) task.reject(new FoundationError('E_DISPOSED', 'Module disposed'));
  }
}
