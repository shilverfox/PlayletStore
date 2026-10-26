export interface UploadResult { status: number; sent: number; headers: Record<string,string>; bytes: ArrayBuffer; }
export const start: (token: string, url: string, method: string, headers: string[], fd: number, size: number, maxResponse: number, allowLoopback: boolean) => Promise<UploadResult>;
export const poll: (token: string) => {sent?: number; total?: number};
export const cancel: (token: string) => boolean;

declare const nativeUpload: { start: typeof start; poll: typeof poll; cancel: typeof cancel };
export default nativeUpload;
