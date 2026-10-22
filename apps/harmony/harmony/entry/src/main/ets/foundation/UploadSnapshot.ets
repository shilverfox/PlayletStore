import fs from '@ohos.file.fs';
import util from '@ohos.util';
import crypto from '@ohos.security.cryptoFramework';
import { UploadSpec } from './TransferPolicy';
export interface Snapshot { file: fs.File; path: string; size: number; contentType: string; sha256: string; }
export async function createUploadSnapshot(input: UploadSpec, source: string, root: string, cancelled: () => boolean, own: (snapshot: Snapshot) => void): Promise<Snapshot> {
  if (!fs.accessSync(root)) fs.mkdirSync(root);
  if (fs.lstatSync(root).isSymbolicLink() || !fs.lstatSync(root).isDirectory()) throw new Error('Invalid upload private root');
  const from = fs.openSync(source, fs.OpenMode.READ_ONLY | fs.OpenMode.NOFOLLOW);
  let snapshot: Snapshot | undefined = undefined;
  try {
    const st = fs.statSync(from.fd); if (!st.isFile() || st.size !== input.expectedSize) throw new Error('Upload source size mismatch');
    const temporary = root + '/' + util.generateRandomUUID(false) + '.body';
    if (fs.accessSync(temporary)) throw new Error('Snapshot collision');
    const target = fs.openSync(temporary, fs.OpenMode.CREATE | fs.OpenMode.READ_WRITE | fs.OpenMode.NOFOLLOW);
    snapshot = {file: target,path: temporary,size: 0,contentType: input.body.contentType,sha256: ''}; own(snapshot);
    const write = (data: Uint8Array): void => { let offset = 0; while (offset < data.length) { const count = fs.writeSync(target.fd,data.slice(offset).buffer); if (count <= 0) throw new Error('Short snapshot write'); offset += count; } snapshot!.size += data.length; };
    const encode = (text: string): Uint8Array => new util.TextEncoder().encodeInto(text);
    const boundary = 'foundation-' + util.generateRandomUUID(false);
    if (input.body.kind === 'multipart') {
      let fieldBytes = 0;
      for (const key of Object.keys(input.body.fields!)) { const data = encode(input.body.fields![key]); fieldBytes += data.length; if (fieldBytes > 65536) throw new Error('Multipart fields too large'); write(encode('--'+boundary+'\r\nContent-Disposition: form-data; name="'+key+'"\r\n\r\n')); write(data); write(encode('\r\n')); }
      write(encode('--'+boundary+'\r\nContent-Disposition: form-data; name="'+input.body.fieldName+'"; filename="'+input.body.fileName+'"\r\nContent-Type: '+input.body.contentType+'\r\n\r\n'));
      snapshot.contentType = 'multipart/form-data; boundary=' + boundary;
    }
    const md = crypto.createMd('SHA256'); let read = 0;
    while (read < input.expectedSize) {
      if (cancelled()) throw new Error('Cancelled');
      const bytes = new ArrayBuffer(Math.min(65536,input.expectedSize-read)); const count = fs.readSync(from.fd,bytes);
      if (count <= 0) throw new Error('Short source read'); const data = new Uint8Array(bytes,0,count); md.updateSync({data}); write(data); read += count;
      // Yield between bounded chunks, allowing cancellation during snapshot generation.
      await new Promise<void>((resolve) => setTimeout(resolve,0));
    }
    if (fs.readSync(from.fd,new ArrayBuffer(1)) !== 0 || fs.statSync(from.fd).size !== input.expectedSize) throw new Error('Source changed');
    snapshot.sha256 = Array.from(md.digestSync().data).map((b: number) => b.toString(16).padStart(2,'0')).join('');
    if (snapshot.sha256 !== input.expectedSha256) throw new Error('Source digest mismatch');
    if (input.body.kind === 'multipart') write(encode('\r\n--'+boundary+'--\r\n'));
    fs.fsyncSync(target.fd); if (cancelled()) throw new Error('Cancelled'); return snapshot;
  } finally { fs.closeSync(from); }
}
