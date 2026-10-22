export interface UploadBody { kind: string; contentType: string; fieldName?: string; fileName?: string; fields?: Record<string, string>; }
export interface UploadSpec { protocolVersion: number; requestId: string; taskId: string; moduleId: string; sessionId: string; url: string; method: string; sourceHandle: string; expectedSize: number; expectedSha256: string; maxBytes: number; maxResponseBytes: number; headers: Record<string, string>; body: UploadBody; }
export interface TransferProgress { requestId: string; moduleId: string; sessionId: string; direction: string; transferredBytes: number; totalBytes: number; }
export function validateUpload(input: UploadSpec): void {
  if (input.protocolVersion !== 1 || ![input.requestId,input.taskId,input.moduleId,input.sessionId].every((v: string) => typeof v === 'string' && v.length > 0 && v.length <= 256 && !/[\x00-\x1f]/.test(v))) throw new Error('Invalid upload identity');
  if (!/^https?:\/\/[^\s/@]+(?::\d+)?(?:[/?#]|$)/.test(input.url) || !['POST','PUT','PATCH'].includes(input.method) || !input.sourceHandle.startsWith('staging/') || !input.sourceHandle.split('/').every((p: string) => /^[A-Za-z0-9_][A-Za-z0-9._-]*$/.test(p) && p !== '.' && p !== '..')) throw new Error('Invalid upload source/URL');
  if (![input.expectedSize,input.maxBytes,input.maxResponseBytes].every((n: number) => Number.isSafeInteger(n)) || input.expectedSize < 0 || input.maxBytes < input.expectedSize || input.maxBytes > 536870912 || input.maxResponseBytes < 1 || input.maxResponseBytes > 8388608 || !/^[a-f0-9]{64}$/.test(input.expectedSha256)) throw new Error('Invalid upload limits');
  if (!input.body || !['raw','multipart'].includes(input.body.kind) || typeof input.body.contentType !== 'string' || input.body.contentType.length > 128 || !/^[A-Za-z0-9!#$&^_.+-]+\/[A-Za-z0-9!#$&^_.+-]+$/.test(input.body.contentType)) throw new Error('Invalid content type');
  if (!input.headers) throw new Error('Headers required');
  for (const k of Object.keys(input.headers)) if (!/^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/.test(k) || typeof input.headers[k] !== 'string' || /[\r\n]/.test(input.headers[k]) || ['content-type','content-length','transfer-encoding'].includes(k.toLowerCase())) throw new Error('Invalid upload header');
  if (input.body.kind === 'multipart') {
    if (![input.body.fieldName,input.body.fileName].every((v: string | undefined) => typeof v === 'string' && /^[A-Za-z0-9_.-]{1,128}$/.test(v)) || !input.body.fields || Object.keys(input.body.fields).length > 32) throw new Error('Invalid multipart');
    for (const k of Object.keys(input.body.fields)) if (!/^[A-Za-z0-9_.-]{1,128}$/.test(k) || typeof input.body.fields[k] !== 'string') throw new Error('Invalid multipart field');
  }
}
// Same-source tested; callers invoke before terminal settlement, never after it.
export class TransferProgressGate {
  private time: number = -Infinity;
  private sent: number = -1;
  accept(bytes: number, total: number, now: number, settled: boolean): boolean {
    if (settled || !Number.isSafeInteger(bytes) || !Number.isSafeInteger(total) || bytes < 0 || total < bytes || bytes < this.sent || bytes === this.sent) return false;
    if (now - this.time < 100 && bytes !== total) return false;
    this.time = now; this.sent = bytes; return true;
  }
}
