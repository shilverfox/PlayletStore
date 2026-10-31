// Native lifecycle/signature/draw/resource/Boot/outbox implementations exist.
// Qualified implementation capability; trusted native Host policy still controls enablement.
// Never derive this gate from JS options, shared seals, or remote config.
export const HARMONY_RELEASE_EXECUTION_READY: boolean = true;
export interface ReleaseTicket {
  id: string;
  releaseId: string;
  generation: number;
  revision: number;
  realmId: string;
  moduleIds: string[];
}
export interface ReleaseFile {
  path: string;
  size: number;
  sha256: string;
}
export interface ReleaseManifest {
  moduleId: string;
  moduleVersion: string;
  artifactId: string;
  entry: string;
  bundleFormat: string;
  runtimeId: string;
  basePackageFingerprint: string;
  files: ReleaseFile[];
}
export interface ReleaseArtifact {
  manifest: ReleaseManifest;
  signature: Object;
}
export interface ReleaseCombo {
  appId: string;
  environment: string;
  channel: string;
  releaseId: string;
  generation: number;
  platform: string;
  runtimeId: string;
  artifacts: ReleaseArtifact[];
}
export interface ReleaseHealthEvent {
  outcome?: string;
  launchId: string;
  releaseId: string;
  generation: number;
  platform: string;
  bootId: string;
  status: string;
}
export interface ReleaseHealthOutbox {
  scope: ReleaseScope;
  scopeKey: string;
  installationId: string;
  events: ReleaseHealthEvent[];
}
export interface ReleaseState {
  failureCommit?: Object | null;
  healthCommit?: Object | null;
  healthOutbox?: ReleaseHealthOutbox;
  policyCancellation?: Object | null;
  revision: number;
  launching: ReleaseTicket | null;
  current: string | null;
  previous: string | null;
  records: Record<string, ReleaseCombo>;
}
export interface ReleaseEnvelope {
  state: ReleaseState;
  seal: string;
}
export interface ReleaseScope {
  appId: string;
  environment: string;
  channel: string;
}
export interface ReleaseHost {
  runtimeId: string;
  basePackageFingerprint: string;
}
export interface ReleaseConfig {
  enabled: boolean;
  scope: ReleaseScope;
  host: ReleaseHost;
  releasePublicKeys: Record<string, string>;
  artifactPublicKeys: Record<string, string>;
}
export interface ReleaseDelta {
  moduleId: string;
  entry: string;
  dependsOn: string[];
  imagePath: string;
  fontPath: string;
}
export interface ReleaseLayout {
  schemaVersion: number;
  base: string;
  modules: ReleaseDelta[];
}
export interface ExecuteInput {
  ticket: ReleaseTicket;
  scopeKey: string;
}
export interface ReleaseResourceInput {
  ticketId: string;
  releaseId: string;
  generation: number;
  moduleId: string;
  artifactId: string;
  path: string;
  kind: string;
}
export interface ReleaseResourceReceipt {
  healthToken?: string;
  realmId: string;
  bootId: string;
  moduleId: string;
  artifactId: string;
  path: string;
  uri: string;
  sha256: string;
  size: number;
  fontFamily: string | null;
}
/** Same JSON canonicalization as the shared contract; only authenticated bounded
 * parsed JSON reaches this function, not native class instances. */
export function releaseCanonical(value: Object | null): string {
  if (value === null) return 'null';
  if (Array.isArray(value))
    return '[' + (value as Object[]).map((v: Object) => releaseCanonical(v)).join(',') + ']';
  if (typeof value === 'object') {
    const record = value as Record<string, Object>;
    return (
      '{' +
      Object.keys(record)
        .sort()
        .map((k: string) => JSON.stringify(k) + ':' + releaseCanonical(record[k]))
        .join(',') +
      '}'
    );
  }
  return JSON.stringify(value);
}
export function releasePath(path: string): void {
  if (
    typeof path !== 'string' ||
    path.length < 1 ||
    path.length > 512 ||
    path.split('/').length > 32 ||
    !path
      .split('/')
      .every((p: string) => /^[A-Za-z0-9_][A-Za-z0-9._-]*$/.test(p) && p !== '.' && p !== '..')
  )
    throw new Error('E_RELEASE_PATH');
}
export function validateReleaseTicket(ticket: ReleaseTicket): void {
  if (
    !ticket ||
    Object.keys(ticket).sort().join(',') !== 'generation,id,moduleIds,realmId,releaseId,revision' ||
    !/^r-[a-f0-9]{64}$/.test(ticket.releaseId) ||
    ![ticket.id, ticket.realmId].every(
      (v: string) => typeof v === 'string' && /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(v)
    ) ||
    !Number.isSafeInteger(ticket.generation) ||
    ticket.generation < 1 ||
    !Number.isSafeInteger(ticket.revision) ||
    ticket.revision < 1 ||
    !Array.isArray(ticket.moduleIds) ||
    ticket.moduleIds.length !== 2 ||
    new Set(ticket.moduleIds).size !== 2
  )
    throw new Error('E_RELEASE_TICKET');
}
export function validateReleaseLayout(layout: ReleaseLayout): void {
  if (
    !layout ||
    layout.schemaVersion !== 1 ||
    layout.base !== 'release/base.bundle.js' ||
    !Array.isArray(layout.modules) ||
    layout.modules.length !== 2
  )
    throw new Error('E_RELEASE_LAYOUT');
  const seen: string[] = [];
  for (const module of layout.modules) {
    if (
      !module ||
      !/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(module.moduleId) ||
      seen.includes(module.moduleId) ||
      !Array.isArray(module.dependsOn) ||
      module.dependsOn.some((id: string) => !seen.includes(id))
    )
      throw new Error('E_RELEASE_LAYOUT');
    releasePath(module.entry);
    releasePath(module.imagePath);
    releasePath(module.fontPath);
    if (
      !module.entry.endsWith('.js') ||
      !/\.png$/.test(module.imagePath) ||
      !/\.ttf$/.test(module.fontPath)
    )
      throw new Error('E_RELEASE_LAYOUT');
    seen.push(module.moduleId);
  }
}
export function selectReleaseCombo(
  envelope: ReleaseEnvelope,
  input: ExecuteInput,
  config: ReleaseConfig,
  layout: ReleaseLayout,
  healthy: boolean = false
): ReleaseCombo {
  validateReleaseTicket(input.ticket);
  validateReleaseLayout(layout);
  const state = envelope.state;
  const combo = state.records[input.ticket.releaseId];
  const launching =
    state.launching &&
    releaseCanonical(state.launching) === releaseCanonical(input.ticket) &&
    state.revision === input.ticket.revision;
  const committed = healthy && state.launching === null && state.current === input.ticket.releaseId;
  if (!launching && !committed) throw new Error('E_RELEASE_POINTER');
  if (
    !combo ||
    combo.appId !== config.scope.appId ||
    combo.environment !== config.scope.environment ||
    combo.channel !== config.scope.channel ||
    combo.platform !== 'harmony' ||
    combo.releaseId !== input.ticket.releaseId ||
    combo.generation !== input.ticket.generation ||
    combo.runtimeId !== config.host.runtimeId ||
    !Array.isArray(combo.artifacts) ||
    combo.artifacts.length !== layout.modules.length
  )
    throw new Error('E_RELEASE_SCOPE');
  const ids = combo.artifacts.map((a: ReleaseArtifact) => a.manifest.moduleId).sort();
  if (
    releaseCanonical(ids) !== releaseCanonical(input.ticket.moduleIds.slice().sort()) ||
    releaseCanonical(ids) !==
      releaseCanonical(layout.modules.map((m: ReleaseDelta) => m.moduleId).sort())
  )
    throw new Error('E_RELEASE_MODULES');
  for (const module of layout.modules) {
    const matches = combo.artifacts.filter(
      (a: ReleaseArtifact) => a.manifest.moduleId === module.moduleId
    );
    if (matches.length !== 1) throw new Error('E_RELEASE_MODULES');
    const manifest = matches[0].manifest;
    if (
      !/^sha256:[a-f0-9]{64}$/.test(manifest.artifactId) ||
      manifest.runtimeId !== config.host.runtimeId ||
      manifest.basePackageFingerprint !== config.host.basePackageFingerprint ||
      manifest.bundleFormat !== 'metro-js' ||
      manifest.entry !== module.entry ||
      !Array.isArray(manifest.files) ||
      manifest.files.length < 3 ||
      manifest.files.length > 2048
    )
      throw new Error('E_RELEASE_MANIFEST');
    const paths: string[] = [];
    let total = 0;
    for (const file of manifest.files) {
      releasePath(file.path);
      if (
        paths.includes(file.path) ||
        paths.some((p: string) => p.startsWith(file.path + '/') || file.path.startsWith(p + '/')) ||
        !Number.isSafeInteger(file.size) ||
        file.size < 0 ||
        file.size > 536870912 ||
        !/^[a-f0-9]{64}$/.test(file.sha256)
      )
        throw new Error('E_RELEASE_INVENTORY');
      paths.push(file.path);
      total += file.size;
    }
    if (
      total > 536870912 ||
      ![module.entry, module.imagePath, module.fontPath].every((p: string) => paths.includes(p)) ||
      paths.some((p: string) => p.endsWith('.js') && p !== module.entry)
    )
      throw new Error('E_RELEASE_INVENTORY');
  }
  return combo;
}
