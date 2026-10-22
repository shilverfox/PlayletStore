// Import react-native-url-polyfill/auto in the RN entry BEFORE importing this module.
// Host configuration and trusted public keys must come from the app, never the QR.
import { ModuleScope } from '../../../../../../../packages/foundation-core/src/index.ts';
import { NativeModuleStorage, type NativeModuleFileBinding } from '../../../../../../../packages/foundation-module-runtime/src/native-storage.ts';
import { ModuleInstaller, type HostCompatibility, type ArtifactManifest } from '../../../../../../../packages/foundation-module-runtime/src/index.ts';
import { createPortableManifestValidator } from '../../../../../../../packages/foundation-module-runtime/src/portable-validator.ts';
import { createNativeDigest, createNativeSignatureVerifier, type NativeSecurityBinding } from '../../../../../../../packages/foundation-security/src/index.ts';
import { createNativeDownloader, type NativeDownloadBinding } from '../../../../../../../packages/foundation-native-network/src/index.ts';
import { createNativeDebug, type NativeDebugBinding } from '../../../../../../../packages/foundation-native-debug/src/index.ts';
import { DebugSessionController, type DebugControllerOptions } from '../../../../../../../packages/foundation-debug/src/debug-controller.ts';

export interface HarmonyFiles extends NativeModuleFileBinding { clearDebugNamespace(namespace: string): Promise<void>; }
export interface LocalPlan {
  namespace: string; artifactId: string; directory: string; bundleFormat: 'metro-js'; expiresAt: number; launchGeneration: number; runtimeId: string; basePackageFingerprint: string;
  scripts: {path: string; size: number; sha256: string}[];
  files: {path: string; size: number; sha256: string}[];
}
export interface HarmonyLocalRuntime {
  prepare(plan: LocalPlan): Promise<{accepted: boolean}>;
  getStatus(): Promise<{namespace: string|null; artifactId: string|null; loaded: boolean; launchGeneration: number|null}>;
  confirmHealthy(input: {namespace:string;artifactId:string;launchGeneration:number}): Promise<{accepted:boolean}>;
  exit(namespace: string): Promise<{accepted: boolean}>;
}
export function createHarmonyInstaller(input: {
  files: HarmonyFiles; security: NativeSecurityBinding; network: NativeDownloadBinding;
  owner: ModuleScope; host: HostCompatibility; publicKeys: Record<string,string>; createId: () => string;
}) {
  if(input.host.platform !== 'harmony' || input.host.bundleFormat !== 'metro-js') throw Error('Harmony Metro host required');
  const storage = new NativeModuleStorage(input.files,input.createId);
  const installer = new ModuleInstaller({storage,host:input.host,
    downloader:createNativeDownloader(input.network,{owner:()=>input.owner.identity}),
    verifier:createNativeSignatureVerifier(input.security,input.publicKeys),
    validate:createPortableManifestValidator(createNativeDigest(input.security))});
  return {storage,installer};
}
/** orderedPaths is the actual Metro build inventory order, base first. Not MF entry/chunk order. */
export function selectionToLocalPlan(namespace: string, manifest: ArtifactManifest, orderedPaths: readonly string[], expiresAt: number, launchGeneration: number): LocalPlan {
  if(!/^debug\/[A-Za-z0-9][A-Za-z0-9._-]*\/[A-Za-z0-9][A-Za-z0-9._-]*$/.test(namespace) || namespace.split('/')[2] !== manifest.moduleId || manifest.platform !== 'harmony' || manifest.bundleFormat !== 'metro-js' || !/^sha256:[a-f0-9]{64}$/.test(manifest.artifactId)) throw Error('Invalid Harmony namespace/artifact');
  if(!orderedPaths.length || orderedPaths.length > 16 || new Set(orderedPaths).size !== orderedPaths.length) throw Error('Invalid script order');
  const scripts = orderedPaths.map(path=>{
    const file=manifest.files.find(item=>item.path===path);
    if(!file || !path.endsWith('.js') || !path.split('/').every(part=>/^[A-Za-z0-9_][A-Za-z0-9._-]*$/.test(part) && part!=='.' && part!=='..')) throw Error('Script outside signed inventory');
    return {...file};
  });
  return {namespace,artifactId:manifest.artifactId,directory:`installed/${namespace}/${manifest.artifactId.slice(7)}`,bundleFormat:'metro-js',scripts,files:manifest.files.map(file=>({...file})),expiresAt,launchGeneration,runtimeId:manifest.runtimeId,basePackageFingerprint:manifest.basePackageFingerprint};
}
/** Shared controller owns URL parsing, TTL, origins, install and cancellation.
 * execute is host-owned: it must persist beginLaunch generation before native prepare,
 * then confirm the real module health identity after the new realm resumes.
 */
export function connectHarmonyDebug(input: {
  options: Omit<DebugControllerOptions,'cleanup'|'reload'>;
  files: HarmonyFiles; storage: NativeModuleStorage; nativeDebug: NativeDebugBinding; runtime: HarmonyLocalRuntime;
}) {
  const debug=createNativeDebug(input.nativeDebug,input.options.owner);
  const controller=new DebugSessionController({...input.options,
    cleanup:namespace=>input.storage.withExclusiveLock(()=>input.files.clearDebugNamespace(namespace)),
    reload:async()=>{
      const status=await input.runtime.getStatus();
      if(status.namespace) await input.runtime.exit(status.namespace);
      else await debug.reload();
    }});
  return {
    controller,
    scan:async()=>controller.open(await debug.scan()),
    open:(raw:string)=>controller.open(raw),
    close:()=>controller.close(),
  };
}
