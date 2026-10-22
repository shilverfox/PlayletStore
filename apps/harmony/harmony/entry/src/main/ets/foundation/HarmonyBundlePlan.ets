export interface LocalScript { path: string; size: number; sha256: string; }
export interface LocalPlan { namespace: string; artifactId: string; directory: string; bundleFormat: string; scripts: LocalScript[]; files: LocalScript[]; expiresAt: number; launchGeneration: number; runtimeId: string; basePackageFingerprint: string; }
export function validateLocalPlan(plan: LocalPlan): void {
  if (!plan || typeof plan !== 'object' || Object.keys(plan).sort().join(',') !== 'artifactId,basePackageFingerprint,bundleFormat,directory,expiresAt,files,launchGeneration,namespace,runtimeId,scripts' || JSON.stringify(plan).length > 60000) throw new Error('Invalid or oversized plan');
  if (!/^debug\/[A-Za-z0-9][A-Za-z0-9._-]{0,127}\/[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(plan.namespace)) throw new Error('Invalid debug namespace');
  if (!/^sha256:[a-f0-9]{64}$/.test(plan.artifactId) || plan.directory !== 'installed/' + plan.namespace + '/' + plan.artifactId.slice(7)) throw new Error('Artifact identity mismatch');
  if (plan.bundleFormat !== 'metro-js' || !Array.isArray(plan.scripts) || plan.scripts.length < 1 || plan.scripts.length > 16) throw new Error('Unsupported local plan');
  if (!Number.isSafeInteger(plan.expiresAt) || plan.expiresAt <= Date.now() || !Number.isSafeInteger(plan.launchGeneration) || plan.launchGeneration < 1) throw new Error('Expired or invalid launch generation');
  if (!Array.isArray(plan.files) || plan.files.length < 1 || plan.files.length > 2048) throw new Error('Missing complete resource inventory');
  const files: string[] = []; let total = 0;
  for (const file of plan.files) {
    if (typeof file.path !== 'string' || file.path.length > 512 || file.path.split('/').length > 32 || !file.path.split('/').every((p: string) => /^[A-Za-z0-9_][A-Za-z0-9._-]*$/.test(p) && p !== '.' && p !== '..') || files.includes(file.path) || files.some((p: string) => p.startsWith(file.path + '/') || file.path.startsWith(p + '/')) || !Number.isSafeInteger(file.size) || file.size < 0 || file.size > 536870912 || !/^[a-f0-9]{64}$/.test(file.sha256)) throw new Error('Invalid complete file inventory');
    files.push(file.path); total += file.size;
    if (!Number.isSafeInteger(total) || total > 536870912) throw new Error('Complete inventory exceeds limit');
  }
  const seen: string[] = [];
  for (const script of plan.scripts) {
    if (typeof script.path !== 'string' || script.path.length > 512 || !script.path.split('/').every((p: string) => /^[A-Za-z0-9_][A-Za-z0-9._-]*$/.test(p) && p !== '.' && p !== '..') || !script.path.endsWith('.js') || seen.includes(script.path) || !Number.isSafeInteger(script.size) || script.size < 1 || script.size > 33554432 || !/^[a-f0-9]{64}$/.test(script.sha256)) throw new Error('Invalid script inventory');
    if (!plan.files.some((file: LocalScript) => file.path === script.path && file.size === script.size && file.sha256 === script.sha256)) throw new Error('Script outside complete inventory');
    seen.push(script.path);
  }
}
