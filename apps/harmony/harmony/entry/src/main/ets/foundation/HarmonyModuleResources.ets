import { LocalPlan, LocalScript } from './HarmonyBundlePlan';

export interface ModuleResourceRequest {
  protocolVersion: number; namespace: string; artifactId: string;
  launchGeneration: number; path: string; kind: string;
}
export interface ModuleResourceReceipt {
  schemaVersion: number; namespace: string; artifactId: string;
  launchGeneration: number; path: string; kind: string;
  uri: string; size: number; sha256: string; fontFamily: string | null;
}
export interface ModuleResourcePointer {
  generation: number; launching: string | null; current: string | null;
}
// These resources are public signed-module assets, not private account images.
// The shared verified installer remains the native plan's required trust source.
export function selectedModuleResource(plan: LocalPlan, input: ModuleResourceRequest): LocalScript {
  if (!input || Object.keys(input).sort().join(',') !== 'artifactId,kind,launchGeneration,namespace,path,protocolVersion' || input.protocolVersion !== 1 || !Number.isSafeInteger(input.launchGeneration)) throw new Error('E_INVALID_REQUEST');
  if (input.namespace !== plan.namespace || input.artifactId !== plan.artifactId || input.launchGeneration !== plan.launchGeneration) throw new Error('E_OWNER');
  if (plan.expiresAt <= Date.now()) throw new Error('E_EXPIRED');
  if (typeof input.path !== 'string' || !['image','font'].includes(input.kind)) throw new Error('E_INVALID_REQUEST');
  const file = plan.files.find((record: LocalScript) => record.path === input.path);
  if (!file || plan.scripts.some((script: LocalScript) => script.path === input.path)) throw new Error('E_RESOURCE_REJECTED');
  const validType = input.kind === 'image' ? /\.(png|jpg|jpeg|webp|gif)$/.test(input.path) : /\.(ttf|otf)$/.test(input.path);
  const limit = input.kind === 'image' ? 33554432 : 16777216;
  if (!validType || file.size < 1 || file.size > limit) throw new Error('E_RESOURCE_REJECTED');
  return file;
}
export function assertModuleResourcePointer(plan: LocalPlan, pointer: ModuleResourcePointer): void {
  if (!pointer || !Number.isSafeInteger(pointer.generation)) throw new Error('E_STALE_RESOURCE');
  const launching = pointer.generation === plan.launchGeneration && pointer.launching === plan.artifactId;
  const healthy = pointer.generation === plan.launchGeneration + 1 && pointer.current === plan.artifactId && pointer.launching === null;
  if (!launching && !healthy) throw new Error('E_STALE_RESOURCE');
}
export function moduleFontFamily(plan: LocalPlan, file: LocalScript): string {
  // Entire hashes: no collision-prone short alias and no overriding built-ins.
  return 'FoundationModule_' + plan.artifactId.slice(7) + '_' + file.sha256;
}
