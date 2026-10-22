import type { LocalPlan } from './HarmonyAdapters.ts';

export type ModuleResourceRequest = Readonly<{
  protocolVersion: 1; namespace: string; artifactId: string;
  launchGeneration: number; path: string; kind: 'image' | 'font';
}>;
export type ModuleResourceReceipt = Readonly<{
  schemaVersion: 1; namespace: string; artifactId: string;
  launchGeneration: number; path: string; kind: 'image' | 'font';
  uri: string; size: number; sha256: string; fontFamily: string | null;
}>;
export interface HarmonyModuleResourceBinding {
  getResourceCapabilities(): Promise<unknown>;
  resolveResource(request: ModuleResourceRequest): Promise<unknown>;
}
function fail(code: string): never { throw new Error(code); }
/** First-party host captures this service before loading module code. The native
 * provider still owns active-plan/pointer/hash checks; this is not a JS sandbox. */
export function createHarmonyModuleResources(native: HarmonyModuleResourceBinding, plan: LocalPlan, owner: {signal: AbortSignal}, timeoutMs = 10000) {
  if (typeof native?.getResourceCapabilities !== 'function' || typeof native?.resolveResource !== 'function') fail('E_RESOURCE_UNSUPPORTED');
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 30000 || !Array.isArray(plan.files) || plan.files.length > 2048) fail('E_INVALID_REQUEST');
  const captured = JSON.parse(JSON.stringify(plan)) as LocalPlan;
  const capabilities = native.getResourceCapabilities.bind(native), resolve = native.resolveResource.bind(native);
  let closed = owner.signal.aborted, physicalFlights = 0;
  const aborter = new AbortController();
  const dispose = () => { if (closed) return; closed = true; owner.signal.removeEventListener('abort',dispose); aborter.abort(); };
  owner.signal.addEventListener('abort',dispose,{once:true});
  if (closed) owner.signal.removeEventListener('abort',dispose);
  const current = () => { if (closed || owner.signal.aborted) fail('E_RESOURCE_DISPOSED'); if (captured.expiresAt <= Date.now()) fail('E_RESOURCE_EXPIRED'); };
  const bounded = <T>(work: (check: () => void) => Promise<T>): Promise<T> => {
    current();
    if (physicalFlights >= 8) return Promise.reject(new Error('E_RESOURCE_BUSY'));
    physicalFlights++;
    return new Promise<T>((accept,reject) => {
      let done = false;
      const finish = (error: unknown, value?: T) => { if (done) return; done = true; clearTimeout(timer); aborter.signal.removeEventListener('abort',cancel); if (error) reject(error); else accept(value!); };
      const cancel = () => finish(new Error('E_RESOURCE_DISPOSED'));
      const timer = setTimeout(()=>finish(new Error('E_RESOURCE_TIMEOUT')),timeoutMs);
      aborter.signal.addEventListener('abort',cancel,{once:true});
      const check = () => {current();if(done)fail('E_RESOURCE_CANCELLED');};
      Promise.resolve().then(()=>{check();return work(check);}).then(value=>{
        try { current();finish(null,value); } catch { finish(new Error('E_RESOURCE_DISPOSED')); }
      },()=>finish(new Error('E_RESOURCE_REJECTED'))).finally(()=>{physicalFlights--;});
    });
  };
  const load = (path: string, kind: 'image' | 'font'): Promise<ModuleResourceReceipt> => bounded(async(check)=>{
    const file = captured.files.find(item=>item.path === path);
    if (!file || captured.scripts.some(script=>script.path === path) || (kind === 'image' ? !/\.(png|jpg|jpeg|webp|gif)$/.test(path) : !/\.(ttf|otf)$/.test(path))) fail('E_RESOURCE_REJECTED');
    const caps = await capabilities() as Record<string,unknown>;
    check();
    if (!caps || caps.schemaVersion !== 1 || caps.completeInventory !== true || caps.images !== true || caps.fonts !== true || caps.verifiedInstallerRequired !== true || caps.internalOnly !== true) fail('E_RESOURCE_UNSUPPORTED');
    const request: ModuleResourceRequest = {protocolVersion:1,namespace:captured.namespace,artifactId:captured.artifactId,launchGeneration:captured.launchGeneration,path,kind};
    const value = await resolve(request) as ModuleResourceReceipt;
    check();
    const family = 'FoundationModule_' + captured.artifactId.slice(7) + '_' + file.sha256;
    if (!value || Object.keys(value).sort().join(',') !== 'artifactId,fontFamily,kind,launchGeneration,namespace,path,schemaVersion,sha256,size,uri' || value.schemaVersion !== 1 || value.namespace !== request.namespace || value.artifactId !== request.artifactId || value.launchGeneration !== request.launchGeneration || value.path !== path || value.kind !== kind || value.size !== file.size || value.sha256 !== file.sha256 || typeof value.uri !== 'string' || !value.uri.startsWith('file:///') || /[?#\x00-\x20]/.test(value.uri) || value.fontFamily !== (kind === 'font' ? family : null)) fail('E_RESOURCE_PROTOCOL');
    return Object.freeze({...value});
  });
  return Object.freeze({resolveImage:(path: string)=>Promise.resolve().then(()=>load(path,'image')),registerFont:(path: string)=>Promise.resolve().then(()=>load(path,'font')),dispose});
}
