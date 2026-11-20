import fs from '@ohos.file.fs';
import util from '@ohos.util';
import crypto from '@ohos.security.cryptoFramework';
import { BusinessError } from '@kit.BasicServicesKit';

export type LiteEnvironment = 'development' | 'staging' | 'production';
export type LiteStatus = 'loading' | 'cleaning' | 'ready' | 'blocked';

export type LiteErrorCode =
  | 'E_LITE_STALE'
  | 'E_LITE_UNAVAILABLE'
  | 'E_LITE_CORRUPT'
  | 'E_LITE_PROTOCOL'
  | 'E_LITE_REGISTRATION_CLOSED'
  | 'E_AUTHENTICATION_REQUIRED'
  | 'E_AUTHENTICATION_REJECTED'
  | 'E_AUTHENTICATION_EXPIRED';

export class LiteError extends Error {
  readonly code: LiteErrorCode;
  readonly renamed: boolean;

  constructor(code: LiteErrorCode, message: string, renamed: boolean = false) {
    super(message);
    this.name = 'LiteError';
    this.code = code;
    this.renamed = renamed;
  }
}

export interface LiteIdentity {
  readonly installation: string;
  readonly environment: LiteEnvironment;
  readonly generation: number;
}

export interface LiteRealm {
  readonly processNonce: string;
  readonly realmId: string;
}

export interface LiteCapture {
  readonly identity: LiteIdentity;
  readonly realm: LiteRealm;
}

export interface LiteCredentials {
  readonly accessToken: string;
  readonly refreshToken: string;
}

export interface LiteSnapshot {
  readonly status: LiteStatus;
  readonly installation: string | null;
  readonly environment: LiteEnvironment | null;
  readonly generation: number | null;
  readonly accountId: string | null;
  readonly expiresAt: number | null;
}

export interface LiteState {
  readonly schema: number;
  readonly identity: LiteIdentity;
  readonly accountId: string | null;
  readonly credentials: LiteCredentials | null;
  readonly expiresAt: number | null;
  readonly pendingCleanup: number | null;
}

export interface LiteCleanupDomain {
  readonly name: string;
  cleanup(targetIdentity: LiteIdentity): Promise<void>;
}

export interface LiteAuthenticationRequest {
  readonly intent: 'login' | 'refresh';
  readonly identity: LiteIdentity;
  readonly accountIdHint: string | null;
  readonly credentials: LiteCredentials | null;
}

export interface LiteAuthenticationResult {
  readonly accountId: string;
  readonly credentials: LiteCredentials;
  readonly expiresAt: number;
}

export interface LiteAuthenticationProvider {
  authenticate(request: LiteAuthenticationRequest): Promise<LiteAuthenticationResult | null>;
}

export interface LiteScopedDocument {
  readonly version: number;
  readonly data: string | null;
}

export interface LiteStoragePort {
  loadState(): Promise<LiteState | null>;
  saveState(state: LiteState): Promise<void>;
  removeTemps(): Promise<void>;
  confirmDurability(): Promise<void>;
  readNamespaceFile(namespace: string, fileName: string): Promise<string | null>;
  writeNamespaceFile(namespace: string, fileName: string, content: string): Promise<void>;
  deleteNamespaceFile(namespace: string, fileName: string): Promise<void>;
  listNamespaces(): Promise<string[]>;
  removeNamespace(namespace: string): Promise<void>;
}

export interface LiteNetworkResult {
  readonly status: number;
  readonly body: string | null;
  readonly handle: string | null;
  readonly bytes: number;
  readonly headers?: Record<string, string>;
  readonly sha256?: string;
}

export interface LiteNetworkRequest {
  readonly namespace: string;
  readonly url: string;
  readonly method: string;
  readonly body: string | null;
  readonly headers: Record<string, string>;
  readonly download: boolean;
  readonly requestId: string | null;
}

export interface LiteNetworkHandle {
  readonly response: Promise<LiteNetworkResult>;
  readonly drained: Promise<void>;
  cancel(): void;
}

export interface LiteNetworkPort {
  execute(request: LiteNetworkRequest): LiteNetworkHandle;
  cleanup?(targetNamespace: string): Promise<void>;
}

export interface LiteNetworkCallInput {
  readonly realm: LiteRealm;
  readonly url: string;
  readonly method: string;
  readonly body: string | null;
  readonly headers?: Record<string, string>;
  readonly authenticated: boolean;
  readonly download: boolean;
  readonly requestId?: string;
}

export interface LiteLease {
  close(): void;
}

export interface HarmonyLiteHostConfig {
  readonly storage: LiteStoragePort;
  readonly provider: LiteAuthenticationProvider | null;
  readonly network: LiteNetworkPort | null;
  readonly extraDomains?: LiteCleanupDomain[];
  readonly now?: () => number;
}

interface PersistedStateObject {
  schema: number;
  installation: string;
  environment: LiteEnvironment;
  generation: number;
  accountId: string | null;
  credentials: LiteCredentials | null;
  expiresAt: number | null;
  pendingCleanup: number | null;
}

interface InFlightRequest {
  readonly handle: LiteNetworkHandle;
  readonly drained: Promise<void>;
}

const MAX_STATE_BYTES = 262144;
const MAX_VALUE_BYTES = 1048576;
const UUID_PATTERN = /^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const NAMESPACE_PATTERN = /^[a-f0-9]{64}$/;
const FILE_NAME_PATTERN = /^[A-Za-z0-9._-]{1,128}$/;
const MODULE_ID_PATTERN = /^[A-Za-z0-9._-]{1,128}$/;
const REQUEST_ID_PATTERN = /^[A-Za-z0-9-]{1,128}$/;
const STATE_TMP_PATTERN = /^state\.json\.[a-f0-9-]{36}\.tmp$/;

export function generateLiteUuid(): string {
  return util.generateRandomUUID(true).toLowerCase();
}

export function sha256Hex(text: string): string {
  const md = crypto.createMd('SHA256');
  md.updateSync({ data: new util.TextEncoder().encodeInto(text) });
  const bytes = md.digestSync().data;
  let hex = '';
  for (let i = 0; i < bytes.length; i++) {
    hex += bytes[i].toString(16).padStart(2, '0');
  }
  return hex;
}

export function identityNamespace(identity: LiteIdentity): string {
  const payload = `${identity.installation}\n${identity.environment}\n${identity.generation}`;
  return sha256Hex(payload);
}

export function isLiteEnvironment(value: Object | null | undefined): boolean {
  return value === 'development' || value === 'staging' || value === 'production';
}

export function assertLiteEnvironment(value: Object | null | undefined): LiteEnvironment {
  if (value === 'development' || value === 'staging' || value === 'production') {
    return value;
  }
  throw new LiteError('E_LITE_PROTOCOL', 'Invalid Lite environment');
}

export function assertExactKeys(value: Object | null | undefined, expected: string[]): void {
  if (value === null || value === undefined || typeof value !== 'object' || Array.isArray(value)) {
    throw new LiteError('E_LITE_PROTOCOL', 'Expected plain object');
  }
  const actual = Object.keys(value).sort().join(',');
  const want = expected.slice().sort().join(',');
  if (actual !== want) {
    throw new LiteError('E_LITE_PROTOCOL', 'Unexpected object fields');
  }
}

function hasInvalidChars(text: string): boolean {
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code < 32) {
      return true;
    }
    if (code >= 0xd800 && code <= 0xdbff) {
      if (i + 1 >= text.length) {
        return true;
      }
      const next = text.charCodeAt(i + 1);
      if (next < 0xdc00 || next > 0xdfff) {
        return true;
      }
      i++;
    } else if (code >= 0xdc00 && code <= 0xdfff) {
      return true;
    }
  }
  return false;
}

function validateBoundedText(
  value: Object | null | undefined,
  maxLength: number,
  code: LiteErrorCode
): string {
  if (typeof value !== 'string' || value.length === 0 || value.length > maxLength) {
    throw new LiteError(code, 'Invalid text value');
  }
  if (hasInvalidChars(value)) {
    throw new LiteError(code, 'Invalid control or surrogate characters');
  }
  return value;
}

function identitiesEqual(a: LiteIdentity, b: LiteIdentity): boolean {
  return (
    a.installation === b.installation &&
    a.environment === b.environment &&
    a.generation === b.generation
  );
}

export function validateLiteState(
  state: LiteState,
  errorCode: LiteErrorCode = 'E_LITE_CORRUPT'
): void {
  if (state.schema !== 4) {
    throw new LiteError(errorCode, 'Unsupported Lite schema');
  }
  const installation = validateBoundedText(state.identity.installation, 36, errorCode);
  if (!UUID_PATTERN.test(installation)) {
    throw new LiteError(errorCode, 'Invalid installation UUID');
  }
  if (!isLiteEnvironment(state.identity.environment)) {
    throw new LiteError(errorCode, 'Invalid environment');
  }
  if (!Number.isSafeInteger(state.identity.generation) || state.identity.generation < 0) {
    throw new LiteError(errorCode, 'Invalid generation');
  }
  const hasAccount = state.accountId !== null;
  const hasCreds = state.credentials !== null;
  const hasExpiry = state.expiresAt !== null;
  if (hasAccount !== hasCreds || hasAccount !== hasExpiry) {
    throw new LiteError(errorCode, 'Inconsistent authentication fields');
  }
  if (state.accountId !== null) {
    validateBoundedText(state.accountId, 512, errorCode);
  }
  if (state.credentials !== null) {
    validateBoundedText(state.credentials.accessToken, 16384, errorCode);
    validateBoundedText(state.credentials.refreshToken, 16384, errorCode);
  }
  if (state.expiresAt !== null) {
    if (!Number.isSafeInteger(state.expiresAt) || state.expiresAt <= 0) {
      throw new LiteError(errorCode, 'Invalid expiresAt');
    }
  }
  if (state.pendingCleanup !== null) {
    if (
      !Number.isSafeInteger(state.pendingCleanup) ||
      state.pendingCleanup !== state.identity.generation
    ) {
      throw new LiteError(errorCode, 'Invalid pendingCleanup generation');
    }
  }
}

export function encodeLiteState(state: LiteState): string {
  validateLiteState(state, 'E_LITE_CORRUPT');
  const wire: PersistedStateObject = {
    schema: state.schema,
    installation: state.identity.installation,
    environment: state.identity.environment,
    generation: state.identity.generation,
    accountId: state.accountId,
    credentials:
      state.credentials !== null
        ? {
            accessToken: state.credentials.accessToken,
            refreshToken: state.credentials.refreshToken
          }
        : null,
    expiresAt: state.expiresAt,
    pendingCleanup: state.pendingCleanup
  };
  const encoded = JSON.stringify(wire);
  if (encoded.length > MAX_STATE_BYTES) {
    throw new LiteError('E_LITE_CORRUPT', 'Encoded Lite state exceeds size limit');
  }
  return encoded;
}

export function decodeLiteState(rawText: string): LiteState {
  if (rawText.length === 0 || rawText.length > MAX_STATE_BYTES) {
    throw new LiteError('E_LITE_CORRUPT', 'Lite state size invalid');
  }
  let parsed: Object | null = null;
  try {
    parsed = JSON.parse(rawText) as Object | null;
  } catch {
    throw new LiteError('E_LITE_CORRUPT', 'Lite state JSON is malformed');
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new LiteError('E_LITE_CORRUPT', 'Lite state root must be an object');
  }
  const obj = parsed as Record<string, Object | null>;
  const expectedKeys = [
    'schema',
    'installation',
    'environment',
    'generation',
    'accountId',
    'credentials',
    'expiresAt',
    'pendingCleanup'
  ];
  if (Object.keys(obj).sort().join(',') !== expectedKeys.slice().sort().join(',')) {
    throw new LiteError('E_LITE_CORRUPT', 'Lite state keys mismatch');
  }
  const schema = obj['schema'];
  const installation = obj['installation'];
  const env = obj['environment'];
  const generation = obj['generation'];
  const accountId = obj['accountId'];
  const rawCreds = obj['credentials'];
  const expiresAt = obj['expiresAt'];
  const pendingCleanup = obj['pendingCleanup'];

  if (typeof schema !== 'number' || typeof generation !== 'number') {
    throw new LiteError('E_LITE_CORRUPT', 'Lite state numeric field invalid');
  }
  if (typeof installation !== 'string' || !isLiteEnvironment(env)) {
    throw new LiteError('E_LITE_CORRUPT', 'Lite state identity field invalid');
  }
  let credentials: LiteCredentials | null = null;
  if (rawCreds !== null) {
    if (typeof rawCreds !== 'object' || Array.isArray(rawCreds)) {
      throw new LiteError('E_LITE_CORRUPT', 'Lite credentials must be an object');
    }
    const credsObj = rawCreds as Record<string, Object | null>;
    if (Object.keys(credsObj).sort().join(',') !== 'accessToken,refreshToken') {
      throw new LiteError('E_LITE_CORRUPT', 'Lite credentials keys mismatch');
    }
    const accessToken = credsObj['accessToken'];
    const refreshToken = credsObj['refreshToken'];
    if (typeof accessToken !== 'string' || typeof refreshToken !== 'string') {
      throw new LiteError('E_LITE_CORRUPT', 'Lite credentials tokens must be strings');
    }
    credentials = { accessToken, refreshToken };
  }
  if (accountId !== null && typeof accountId !== 'string') {
    throw new LiteError('E_LITE_CORRUPT', 'Lite accountId must be string or null');
  }
  if (expiresAt !== null && typeof expiresAt !== 'number') {
    throw new LiteError('E_LITE_CORRUPT', 'Lite expiresAt must be number or null');
  }
  if (pendingCleanup !== null && typeof pendingCleanup !== 'number') {
    throw new LiteError('E_LITE_CORRUPT', 'Lite pendingCleanup must be number or null');
  }

  const state: LiteState = {
    schema,
    identity: {
      installation,
      environment: env as LiteEnvironment,
      generation
    },
    accountId: accountId as string | null,
    credentials,
    expiresAt: expiresAt as number | null,
    pendingCleanup: pendingCleanup as number | null
  };
  validateLiteState(state, 'E_LITE_CORRUPT');
  return state;
}

export class FileLiteStoragePort implements LiteStoragePort {
  private readonly rootDir: string;
  private readonly namespacesDir: string;
  private readonly statePath: string;

  constructor(rootDir: string) {
    this.rootDir = rootDir;
    this.namespacesDir = rootDir + '/namespaces';
    this.statePath = rootDir + '/state.json';
  }

  private exists(targetPath: string): boolean {
    try {
      const stat = fs.lstatSync(targetPath);
      if (stat.isSymbolicLink()) {
        throw new LiteError('E_LITE_CORRUPT', 'Symlink path rejected');
      }
      return true;
    } catch (err) {
      if (err instanceof LiteError) {
        throw err;
      }
      const code = (err as BusinessError).code;
      if (code === 13900002) {
        return false;
      }
      throw new LiteError('E_LITE_UNAVAILABLE', 'Filesystem stat failed');
    }
  }

  private ensureDir(dirPath: string): void {
    if (this.exists(dirPath)) {
      const stat = fs.lstatSync(dirPath);
      if (!stat.isDirectory()) {
        throw new LiteError('E_LITE_CORRUPT', 'Expected directory path');
      }
      return;
    }
    try {
      fs.mkdirSync(dirPath);
    } catch (err) {
      if (this.exists(dirPath) && fs.lstatSync(dirPath).isDirectory()) {
        return;
      }
      throw new LiteError('E_LITE_UNAVAILABLE', 'Failed to create directory');
    }
  }

  private syncDir(dirPath: string): void {
    const dirFile = fs.openSync(
      dirPath,
      fs.OpenMode.READ_ONLY | fs.OpenMode.DIR | fs.OpenMode.NOFOLLOW
    );
    try {
      fs.fsyncSync(dirFile.fd);
    } finally {
      fs.closeSync(dirFile);
    }
  }

  private readUtf8(filePath: string, maxBytes: number): string | null {
    if (!this.exists(filePath)) {
      return null;
    }
    const stat = fs.lstatSync(filePath);
    if (!stat.isFile() || stat.size < 0 || stat.size > maxBytes) {
      throw new LiteError('E_LITE_CORRUPT', 'Invalid file metadata');
    }
    const file = fs.openSync(
      filePath,
      fs.OpenMode.READ_ONLY | fs.OpenMode.NOFOLLOW | fs.OpenMode.NONBLOCK
    );
    try {
      const data = new Uint8Array(stat.size);
      let offset = 0;
      while (offset < data.length) {
        const part = new ArrayBuffer(data.length - offset);
        const n = fs.readSync(file.fd, part);
        if (n <= 0) {
          throw new LiteError('E_LITE_CORRUPT', 'Unexpected short file read');
        }
        data.set(new Uint8Array(part, 0, n), offset);
        offset += n;
      }
      try {
        return new util.TextDecoder('utf-8', { fatal: true }).decodeToString(data);
      } catch {
        throw new LiteError('E_LITE_CORRUPT', 'Invalid UTF-8 file content');
      }
    } finally {
      fs.closeSync(file);
    }
  }

  private writeAtomic(dirPath: string, fileName: string, content: string): void {
    this.ensureDir(dirPath);
    const encoded = new util.TextEncoder().encodeInto(content);
    const tempPath = `${dirPath}/${fileName}.${generateLiteUuid()}.tmp`;
    const targetPath = `${dirPath}/${fileName}`;
    let renamed = false;
    let tempCreated = false;
    try {
      const file = fs.openSync(
        tempPath,
        fs.OpenMode.CREATE | fs.OpenMode.WRITE_ONLY | fs.OpenMode.NOFOLLOW
      );
      tempCreated = true;
      try {
        let written = 0;
        while (written < encoded.byteLength) {
          const slice = encoded.buffer.slice(
            encoded.byteOffset + written,
            encoded.byteOffset + encoded.byteLength
          );
          const n = fs.writeSync(file.fd, slice);
          if (n <= 0) {
            throw new LiteError('E_LITE_UNAVAILABLE', 'Short file write');
          }
          written += n;
        }
        fs.fsyncSync(file.fd);
      } finally {
        fs.closeSync(file);
      }
      fs.renameSync(tempPath, targetPath);
      renamed = true;
      this.syncDir(dirPath);
    } catch (err) {
      if (!renamed && tempCreated) {
        try {
          fs.unlinkSync(tempPath);
        } catch {
          // Best-effort cleanup of temp file before rethrowing.
        }
      }
      if (err instanceof LiteError) {
        throw new LiteError(err.code, err.message, renamed || err.renamed);
      }
      throw new LiteError('E_LITE_UNAVAILABLE', 'Atomic file write failed', renamed);
    }
  }

  private validateNamespace(namespace: string): void {
    if (!NAMESPACE_PATTERN.test(namespace)) {
      throw new LiteError('E_LITE_PROTOCOL', 'Invalid storage namespace');
    }
  }

  private validateFileName(fileName: string): void {
    if (!FILE_NAME_PATTERN.test(fileName) || fileName === '.' || fileName === '..') {
      throw new LiteError('E_LITE_PROTOCOL', 'Invalid storage file name');
    }
  }

  async loadState(): Promise<LiteState | null> {
    if (!this.exists(this.rootDir)) {
      return null;
    }
    const raw = this.readUtf8(this.statePath, MAX_STATE_BYTES);
    if (raw === null) {
      return null;
    }
    return decodeLiteState(raw);
  }

  async saveState(state: LiteState): Promise<void> {
    const encoded = encodeLiteState(state);
    this.writeAtomic(this.rootDir, 'state.json', encoded);
  }

  async removeTemps(): Promise<void> {
    if (!this.exists(this.rootDir)) {
      return;
    }
    try {
      const entries = fs.listFileSync(this.rootDir);
      let removed = false;
      for (let i = 0; i < entries.length; i++) {
        const entry = entries[i];
        if (STATE_TMP_PATTERN.test(entry)) {
          fs.unlinkSync(`${this.rootDir}/${entry}`);
          removed = true;
        }
      }
      if (removed) {
        this.syncDir(this.rootDir);
      }
    } catch (err) {
      if (err instanceof LiteError) {
        throw err;
      }
      throw new LiteError('E_LITE_UNAVAILABLE', 'Failed to remove temp files');
    }
  }

  async confirmDurability(): Promise<void> {
    if (!this.exists(this.rootDir)) {
      return;
    }
    try {
      this.syncDir(this.rootDir);
    } catch {
      throw new LiteError('E_LITE_UNAVAILABLE', 'Directory durability sync failed');
    }
  }

  async readNamespaceFile(namespace: string, fileName: string): Promise<string | null> {
    this.validateNamespace(namespace);
    this.validateFileName(fileName);
    const filePath = `${this.namespacesDir}/${namespace}/${fileName}`;
    return this.readUtf8(filePath, MAX_VALUE_BYTES);
  }

  async writeNamespaceFile(namespace: string, fileName: string, content: string): Promise<void> {
    this.validateNamespace(namespace);
    this.validateFileName(fileName);
    this.ensureDir(this.rootDir);
    this.ensureDir(this.namespacesDir);
    const nsDir = `${this.namespacesDir}/${namespace}`;
    this.writeAtomic(nsDir, fileName, content);
  }

  async deleteNamespaceFile(namespace: string, fileName: string): Promise<void> {
    this.validateNamespace(namespace);
    this.validateFileName(fileName);
    const nsDir = `${this.namespacesDir}/${namespace}`;
    const filePath = `${nsDir}/${fileName}`;
    if (!this.exists(filePath)) {
      return;
    }
    try {
      fs.unlinkSync(filePath);
      this.syncDir(nsDir);
    } catch {
      throw new LiteError('E_LITE_UNAVAILABLE', 'Failed to delete namespace file');
    }
  }

  async listNamespaces(): Promise<string[]> {
    if (!this.exists(this.namespacesDir)) {
      return [];
    }
    try {
      return fs.listFileSync(this.namespacesDir);
    } catch {
      throw new LiteError('E_LITE_UNAVAILABLE', 'Failed to list namespaces');
    }
  }

  async removeNamespace(namespace: string): Promise<void> {
    const nsDir = `${this.namespacesDir}/${namespace}`;
    if (!this.exists(nsDir)) {
      return;
    }
    try {
      const stat = fs.lstatSync(nsDir);
      if (stat.isDirectory()) {
        const entries = fs.listFileSync(nsDir);
        for (let i = 0; i < entries.length; i++) {
          fs.unlinkSync(`${nsDir}/${entries[i]}`);
        }
        fs.rmdirSync(nsDir);
      } else {
        fs.unlinkSync(nsDir);
      }
      this.syncDir(this.namespacesDir);
    } catch {
      throw new LiteError('E_LITE_UNAVAILABLE', 'Failed to remove namespace');
    }
  }
}

export class LiteOwner {
  private readonly store: LiteStoragePort;
  private readonly initialEnvironment: LiteEnvironment;
  private readonly domains: LiteCleanupDomain[] = [];
  private readonly processNonce: string;
  private readonly observers: Set<(snapshot: LiteSnapshot) => void> = new Set();
  private state: LiteState | null = null;
  private view: LiteSnapshot = {
    status: 'loading',
    installation: null,
    environment: null,
    generation: null,
    accountId: null,
    expiresAt: null
  };
  private activeRealm: LiteRealm | null = null;
  private registrationOpen: boolean = true;
  private busy: boolean = false;
  private uncertain: boolean = false;
  private lastError: string | null = null;
  private serialQueue: Promise<void> = Promise.resolve();

  constructor(
    store: LiteStoragePort,
    environment: LiteEnvironment,
    domains: LiteCleanupDomain[] = []
  ) {
    assertLiteEnvironment(environment);
    this.store = store;
    this.initialEnvironment = environment;
    this.processNonce = generateLiteUuid();
    for (let i = 0; i < domains.length; i++) {
      this.register(domains[i]);
    }
  }

  register(domain: LiteCleanupDomain): void {
    if (
      !this.registrationOpen ||
      this.state !== null ||
      this.view.status !== 'loading' ||
      this.busy
    ) {
      throw new LiteError('E_LITE_REGISTRATION_CLOSED', 'Cleanup domain registration is closed');
    }
    if (typeof domain.name !== 'string' || domain.name.trim().length === 0) {
      throw new LiteError('E_LITE_PROTOCOL', 'Cleanup domain name must be non-empty');
    }
    for (let i = 0; i < this.domains.length; i++) {
      if (this.domains[i].name === domain.name) {
        throw new LiteError('E_LITE_PROTOCOL', `Duplicate cleanup domain: ${domain.name}`);
      }
    }
    this.domains.push(domain);
  }

  snapshot(): LiteSnapshot {
    return this.view;
  }

  lastErrorCode(): string | null {
    return this.lastError;
  }

  subscribe(observer: (snapshot: LiteSnapshot) => void): () => void {
    this.observers.add(observer);
    return (): void => {
      this.observers.delete(observer);
    };
  }

  isCurrent(capture: LiteCapture): boolean {
    const currentView = this.view;
    const currentRealm = this.activeRealm;
    return (
      currentView.status === 'ready' &&
      currentRealm !== null &&
      currentRealm.processNonce === this.processNonce &&
      capture.realm.processNonce === this.processNonce &&
      currentRealm.realmId === capture.realm.realmId &&
      currentView.installation === capture.identity.installation &&
      currentView.environment === capture.identity.environment &&
      currentView.generation === capture.identity.generation
    );
  }

  credentials(capture: LiteCapture): LiteCredentials {
    if (!this.isCurrent(capture)) {
      throw new LiteError('E_LITE_STALE', 'Identity capture is stale');
    }
    const current = this.state;
    if (current === null) {
      throw new LiteError('E_LITE_UNAVAILABLE', 'Session Lite state unavailable');
    }
    if (!identitiesEqual(current.identity, capture.identity)) {
      throw new LiteError('E_LITE_STALE', 'Identity capture mismatch');
    }
    if (current.credentials === null) {
      throw new LiteError('E_AUTHENTICATION_REQUIRED', 'Session is not authenticated');
    }
    if (!this.isCurrent(capture)) {
      throw new LiteError('E_LITE_STALE', 'Identity capture became stale');
    }
    return {
      accessToken: current.credentials.accessToken,
      refreshToken: current.credentials.refreshToken
    };
  }

  createRealm(): LiteRealm {
    this.requireReady();
    const next: LiteRealm = {
      processNonce: this.processNonce,
      realmId: generateLiteUuid()
    };
    this.activeRealm = next;
    return next;
  }

  capture(realm: LiteRealm): LiteCapture {
    this.requireReady();
    if (
      this.activeRealm === null ||
      realm.processNonce !== this.processNonce ||
      realm.realmId !== this.activeRealm.realmId
    ) {
      throw new LiteError('E_LITE_STALE', 'Realm is stale');
    }
    return {
      identity: this.state!.identity,
      realm: this.activeRealm
    };
  }

  revokeRealm(): void {
    this.activeRealm = null;
  }

  open(): Promise<LiteSnapshot> {
    this.registrationOpen = false;
    return this.enqueue(async (): Promise<LiteSnapshot> => {
      if (this.view.status === 'ready') {
        return this.view;
      }
      this.busy = true;
      try {
        if (this.uncertain) {
          try {
            this.state = await this.store.loadState();
          } catch (err) {
            if (err instanceof LiteError && err.code === 'E_LITE_CORRUPT') {
              this.state = null;
            } else {
              throw err;
            }
          }
          await this.store.confirmDurability();
          this.uncertain = false;
        }
        if (this.state === null) {
          let loaded: LiteState | null = null;
          try {
            loaded = await this.store.loadState();
          } catch (err) {
            if (err instanceof LiteError && err.code === 'E_LITE_CORRUPT') {
              loaded = null;
            } else {
              throw err;
            }
          }
          this.state = loaded;
          await this.store.removeTemps();
          if (loaded === null) {
            const fresh: LiteState = {
              schema: 4,
              identity: {
                installation: generateLiteUuid(),
                environment: this.initialEnvironment,
                generation: 0
              },
              accountId: null,
              credentials: null,
              expiresAt: null,
              pendingCleanup: 0
            };
            await this.persist(fresh);
          }
        }
        if (this.state!.pendingCleanup !== null) {
          await this.finishCleanup();
        } else {
          this.publish('ready');
        }
      } catch (err) {
        this.markBlocked(err);
      } finally {
        this.busy = false;
      }
      return this.view;
    });
  }

  login(
    capture: LiteCapture,
    accountId: string,
    credentials: LiteCredentials,
    expiresAt: number
  ): Promise<LiteSnapshot> {
    return this.enqueue(async (): Promise<LiteSnapshot> => {
      this.requireCurrent(capture);
      const next: LiteState = {
        schema: 4,
        identity: this.nextIdentity(this.state!.identity.environment, false),
        accountId,
        credentials: {
          accessToken: credentials.accessToken,
          refreshToken: credentials.refreshToken
        },
        expiresAt,
        pendingCleanup: null
      };
      return this.transition(next);
    });
  }

  logout(): Promise<LiteSnapshot> {
    return this.enqueue(async (): Promise<LiteSnapshot> => {
      this.requireReady();
      const next: LiteState = {
        schema: 4,
        identity: this.nextIdentity(this.state!.identity.environment, false),
        accountId: null,
        credentials: null,
        expiresAt: null,
        pendingCleanup: null
      };
      return this.transition(next);
    });
  }

  switchEnvironment(environment: LiteEnvironment): Promise<LiteSnapshot> {
    assertLiteEnvironment(environment);
    return this.enqueue(async (): Promise<LiteSnapshot> => {
      this.requireReady();
      if (environment === this.state!.identity.environment) {
        return this.view;
      }
      const next: LiteState = {
        schema: 4,
        identity: this.nextIdentity(environment, false),
        accountId: null,
        credentials: null,
        expiresAt: null,
        pendingCleanup: null
      };
      return this.transition(next);
    });
  }

  installationReset(): Promise<LiteSnapshot> {
    return this.enqueue(async (): Promise<LiteSnapshot> => {
      this.requireReady();
      const next: LiteState = {
        schema: 4,
        identity: this.nextIdentity(this.state!.identity.environment, true),
        accountId: null,
        credentials: null,
        expiresAt: null,
        pendingCleanup: null
      };
      return this.transition(next);
    });
  }

  refresh(
    capture: LiteCapture,
    credentials: LiteCredentials,
    expiresAt: number
  ): Promise<LiteSnapshot> {
    return this.enqueue(async (): Promise<LiteSnapshot> => {
      this.requireCurrent(capture);
      if (this.state!.accountId === null) {
        throw new LiteError('E_AUTHENTICATION_REQUIRED', 'Cannot refresh anonymous session');
      }
      const next: LiteState = {
        schema: 4,
        identity: this.state!.identity,
        accountId: this.state!.accountId,
        credentials: {
          accessToken: credentials.accessToken,
          refreshToken: credentials.refreshToken
        },
        expiresAt,
        pendingCleanup: null
      };
      validateLiteState(next, 'E_LITE_PROTOCOL');
      try {
        await this.persist(next);
        this.publish('ready');
      } catch (err) {
        if (err instanceof LiteError && !err.renamed) {
          throw new LiteError('E_LITE_UNAVAILABLE', 'Refresh persistence failed');
        }
        if (this.lastError !== 'lite-write-uncertain') {
          this.markBlocked(err);
        }
      }
      return this.view;
    });
  }

  private enqueue<T>(work: () => Promise<T>): Promise<T> {
    const task = this.serialQueue.then(work, work);
    this.serialQueue = task.then(
      (): void => {},
      (): void => {}
    );
    return task;
  }

  private publish(status: LiteStatus, error: string | null = null): void {
    const s = this.state;
    const isReady = status === 'ready';
    this.lastError = error;
    const next: LiteSnapshot = {
      status,
      installation: s !== null ? s.identity.installation : null,
      environment: s !== null ? s.identity.environment : null,
      generation: s !== null ? s.identity.generation : null,
      accountId: isReady && s !== null ? s.accountId : null,
      expiresAt: isReady && s !== null ? s.expiresAt : null
    };
    this.view = next;
    this.observers.forEach((observer: (snapshot: LiteSnapshot) => void) => {
      try {
        observer(next);
      } catch {
        // Isolate observer failures from owner state transitions.
      }
    });
  }

  private markBlocked(err: Object | null | undefined): LiteSnapshot {
    const reason =
      err instanceof LiteError && err.code === 'E_LITE_UNAVAILABLE'
        ? 'lite-unavailable'
        : 'lite-cleanup-or-write-failed';
    this.publish('blocked', reason);
    return this.view;
  }

  private async persist(next: LiteState): Promise<void> {
    try {
      await this.store.saveState(next);
      this.state = next;
    } catch (err) {
      if (err instanceof LiteError && err.renamed) {
        this.uncertain = true;
        try {
          this.state = await this.store.loadState();
        } catch {
          // Keep previous in-memory state if read-back fails.
        }
        this.publish('blocked', 'lite-write-uncertain');
      }
      throw err;
    }
  }

  private async finishCleanup(): Promise<void> {
    const target = this.state;
    if (target === null) {
      throw new LiteError('E_LITE_UNAVAILABLE', 'No active Lite state for cleanup');
    }
    this.publish('cleaning');
    for (let i = 0; i < this.domains.length; i++) {
      await this.domains[i].cleanup(target.identity);
    }
    const cleared: LiteState = {
      schema: target.schema,
      identity: target.identity,
      accountId: target.accountId,
      credentials: target.credentials,
      expiresAt: target.expiresAt,
      pendingCleanup: null
    };
    await this.persist(cleared);
    this.publish('ready');
  }

  private requireReady(): void {
    if (this.busy || this.view.status !== 'ready' || this.state === null) {
      throw new LiteError('E_LITE_UNAVAILABLE', 'Session Lite owner is not ready');
    }
  }

  private requireCurrent(capture: LiteCapture): void {
    this.requireReady();
    if (!this.isCurrent(capture)) {
      throw new LiteError('E_LITE_STALE', 'Identity capture is stale');
    }
  }

  private nextIdentity(environment: LiteEnvironment, resetInstallation: boolean): LiteIdentity {
    const old = this.state!.identity;
    if (old.generation >= Number.MAX_SAFE_INTEGER) {
      throw new LiteError('E_LITE_UNAVAILABLE', 'Generation counter exhausted');
    }
    return {
      installation: resetInstallation ? generateLiteUuid() : old.installation,
      environment: assertLiteEnvironment(environment),
      generation: old.generation + 1
    };
  }

  private async transition(next: LiteState): Promise<LiteSnapshot> {
    validateLiteState(next, 'E_LITE_PROTOCOL');
    this.busy = true;
    this.activeRealm = null;
    this.publish('cleaning');
    try {
      const staged: LiteState = {
        schema: next.schema,
        identity: next.identity,
        accountId: next.accountId,
        credentials: next.credentials,
        expiresAt: next.expiresAt,
        pendingCleanup: next.identity.generation
      };
      await this.persist(staged);
      await this.finishCleanup();
    } catch (err) {
      if (this.lastError !== 'lite-write-uncertain') {
        this.markBlocked(err);
      }
    } finally {
      this.busy = false;
    }
    return this.view;
  }
}

export class LiteIdentityAuthority implements LiteCleanupDomain {
  readonly name: string = 'authority';
  private readonly owner: LiteOwner;
  private readonly leases: Map<LiteLease, () => void> = new Map();
  private drainWaiters: Array<() => void> = [];
  private revoking: boolean = false;

  constructor(owner: LiteOwner) {
    this.owner = owner;
  }

  register(domain: LiteCleanupDomain): void {
    this.owner.register(domain);
  }

  capture(realm: LiteRealm): LiteCapture {
    return this.owner.capture(realm);
  }

  assertCurrent(capture: LiteCapture): void {
    if (!this.owner.isCurrent(capture)) {
      throw new LiteError('E_LITE_STALE', 'Identity capture is stale');
    }
  }

  credentials(capture: LiteCapture): LiteCredentials {
    return this.owner.credentials(capture);
  }

  enter(capture: LiteCapture, cancel: () => void = (): void => {}): LiteLease {
    if (this.revoking) {
      throw new LiteError('E_LITE_STALE', 'Authority is revoking');
    }
    this.assertCurrent(capture);
    let closed = false;
    const lease: LiteLease = {
      close: (): void => {
        if (closed) {
          return;
        }
        closed = true;
        this.leases.delete(lease);
        if (this.leases.size === 0 && this.drainWaiters.length > 0) {
          const waiters = this.drainWaiters.slice();
          this.drainWaiters = [];
          for (let i = 0; i < waiters.length; i++) {
            waiters[i]();
          }
        }
      }
    };
    this.leases.set(lease, cancel);
    return lease;
  }

  async withCurrent<T>(capture: LiteCapture, work: () => Promise<T> | T): Promise<T> {
    const lease = this.enter(capture);
    try {
      this.assertCurrent(capture);
      const result = await work();
      this.assertCurrent(capture);
      return result;
    } finally {
      lease.close();
    }
  }

  async revokeAndDrain(timeoutMs: number = 30000): Promise<void> {
    this.owner.revokeRealm();
    this.revoking = true;
    const callbacks = Array.from(this.leases.values());
    try {
      for (let i = 0; i < callbacks.length; i++) {
        try {
          callbacks[i]();
        } catch {
          // Continue cancelling remaining leases even if one callback throws.
        }
      }
      if (this.leases.size > 0) {
        await this.waitForDrain(timeoutMs);
      }
    } finally {
      this.revoking = false;
    }
  }

  async cleanup(_targetIdentity: LiteIdentity): Promise<void> {
    await this.revokeAndDrain();
  }

  private waitForDrain(timeoutMs: number): Promise<void> {
    return new Promise<void>((resolve, reject) => {
      if (this.leases.size === 0) {
        resolve();
        return;
      }
      let settled = false;
      const timer = setTimeout(() => {
        if (settled) {
          return;
        }
        settled = true;
        this.drainWaiters = this.drainWaiters.filter((fn: () => void) => fn !== onDrained);
        reject(new LiteError('E_LITE_UNAVAILABLE', 'Authority lease drain timed out'));
      }, timeoutMs);

      const onDrained = (): void => {
        if (settled) {
          return;
        }
        settled = true;
        clearTimeout(timer);
        resolve();
      };
      this.drainWaiters.push(onDrained);
    });
  }
}

export class LiteScopedStoreDomain implements LiteCleanupDomain {
  readonly name: string = 'storage';
  private readonly port: LiteStoragePort;
  private writeQueue: Promise<void> = Promise.resolve();

  constructor(port: LiteStoragePort) {
    this.port = port;
  }

  async storageGet(
    authority: LiteIdentityAuthority,
    capture: LiteCapture,
    key: string
  ): Promise<string | null> {
    validateBoundedText(key, 256, 'E_LITE_PROTOCOL');
    const ns = identityNamespace(capture.identity);
    return authority.withCurrent(capture, async (): Promise<string | null> => {
      const map = await this.readKvMap(ns);
      return Object.keys(map).includes(key) ? map[key] : null;
    });
  }

  async storageSet(
    authority: LiteIdentityAuthority,
    capture: LiteCapture,
    key: string,
    value: string | null
  ): Promise<boolean> {
    validateBoundedText(key, 256, 'E_LITE_PROTOCOL');
    if (value !== null) {
      if (typeof value !== 'string' || value.length > MAX_VALUE_BYTES) {
        throw new LiteError('E_LITE_PROTOCOL', 'Invalid storage value');
      }
    }
    const ns = identityNamespace(capture.identity);
    return this.enqueueWrite(() =>
      authority.withCurrent(capture, async (): Promise<boolean> => {
        const map = await this.readKvMap(ns);
        const nextMap: Record<string, string> = {};
        const keys = Object.keys(map);
        for (let i = 0; i < keys.length; i++) {
          const existingKey = keys[i];
          if (existingKey !== key) {
            nextMap[existingKey] = map[existingKey];
          }
        }
        if (value !== null) {
          nextMap[key] = value;
        }
        await this.port.writeNamespaceFile(ns, 'kv.json', JSON.stringify(nextMap));
        return true;
      })
    );
  }

  async readScoped(
    authority: LiteIdentityAuthority,
    capture: LiteCapture,
    moduleId: string
  ): Promise<LiteScopedDocument> {
    this.validateModuleId(moduleId);
    const ns = identityNamespace(capture.identity);
    const fileName = this.scopedFileName(moduleId);
    return authority.withCurrent(capture, async (): Promise<LiteScopedDocument> => {
      return this.readScopedDoc(ns, fileName);
    });
  }

  async compareAndSetScoped(
    authority: LiteIdentityAuthority,
    capture: LiteCapture,
    moduleId: string,
    expectedVersion: number,
    data: string
  ): Promise<boolean> {
    this.validateModuleId(moduleId);
    if (!Number.isSafeInteger(expectedVersion) || expectedVersion < 0) {
      throw new LiteError('E_LITE_PROTOCOL', 'Invalid scoped storage version');
    }
    if (typeof data !== 'string' || data.length > MAX_VALUE_BYTES) {
      throw new LiteError('E_LITE_PROTOCOL', 'Invalid scoped storage payload');
    }
    const ns = identityNamespace(capture.identity);
    const fileName = this.scopedFileName(moduleId);
    return this.enqueueWrite(() =>
      authority.withCurrent(capture, async (): Promise<boolean> => {
        const current = await this.readScopedDoc(ns, fileName);
        if (current.version !== expectedVersion) {
          return false;
        }
        const next: LiteScopedDocument = {
          version: current.version + 1,
          data
        };
        await this.port.writeNamespaceFile(ns, fileName, JSON.stringify(next));
        return true;
      })
    );
  }

  async cleanup(targetIdentity: LiteIdentity): Promise<void> {
    const keep = identityNamespace(targetIdentity);
    const namespaces = await this.port.listNamespaces();
    for (let i = 0; i < namespaces.length; i++) {
      const ns = namespaces[i];
      if (ns !== keep) {
        await this.port.removeNamespace(ns);
      }
    }
  }

  private validateModuleId(moduleId: string): void {
    if (
      typeof moduleId !== 'string' ||
      !MODULE_ID_PATTERN.test(moduleId) ||
      moduleId === '.' ||
      moduleId === '..'
    ) {
      throw new LiteError('E_LITE_PROTOCOL', 'Invalid scoped storage moduleId');
    }
  }

  private scopedFileName(moduleId: string): string {
    return `scoped-${sha256Hex(moduleId)}.json`;
  }

  private async readKvMap(namespace: string): Promise<Record<string, string>> {
    const raw = await this.port.readNamespaceFile(namespace, 'kv.json');
    if (raw === null) {
      return {};
    }
    let parsed: Object | null = null;
    try {
      parsed = JSON.parse(raw) as Object | null;
    } catch {
      throw new LiteError('E_LITE_CORRUPT', 'Corrupt KV namespace file');
    }
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new LiteError('E_LITE_CORRUPT', 'KV namespace payload must be an object');
    }
    const obj = parsed as Record<string, Object | null>;
    const result: Record<string, string> = {};
    const keys = Object.keys(obj);
    for (let i = 0; i < keys.length; i++) {
      const key = keys[i];
      const val = obj[key];
      if (typeof val !== 'string') {
        throw new LiteError('E_LITE_CORRUPT', 'KV value must be a string');
      }
      result[key] = val;
    }
    return result;
  }

  private async readScopedDoc(namespace: string, fileName: string): Promise<LiteScopedDocument> {
    const raw = await this.port.readNamespaceFile(namespace, fileName);
    if (raw === null) {
      return { version: 0, data: null };
    }
    let parsed: Object | null = null;
    try {
      parsed = JSON.parse(raw) as Object | null;
    } catch {
      throw new LiteError('E_LITE_CORRUPT', 'Corrupt scoped document');
    }
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new LiteError('E_LITE_CORRUPT', 'Scoped document must be an object');
    }
    const obj = parsed as Record<string, Object | null>;
    if (Object.keys(obj).sort().join(',') !== 'data,version') {
      throw new LiteError('E_LITE_CORRUPT', 'Scoped document keys mismatch');
    }
    const version = obj['version'];
    const data = obj['data'];
    if (typeof version !== 'number' || !Number.isSafeInteger(version) || version < 0) {
      throw new LiteError('E_LITE_CORRUPT', 'Scoped document version invalid');
    }
    if (data !== null && typeof data !== 'string') {
      throw new LiteError('E_LITE_CORRUPT', 'Scoped document data invalid');
    }
    return { version, data: data as string | null };
  }

  private enqueueWrite<T>(work: () => Promise<T>): Promise<T> {
    const job = this.writeQueue.then(work, work);
    this.writeQueue = job.then(
      (): void => {},
      (): void => {}
    );
    return job;
  }
}

class LiteNetworkCleanupDomain implements LiteCleanupDomain {
  readonly name: string = 'network';
  private readonly port: LiteNetworkPort;

  constructor(port: LiteNetworkPort) {
    this.port = port;
  }

  async cleanup(targetIdentity: LiteIdentity): Promise<void> {
    if (this.port.cleanup !== undefined) {
      await this.port.cleanup(identityNamespace(targetIdentity));
    }
  }
}

export class HarmonyLiteServices {
  readonly owner: LiteOwner;
  readonly authority: LiteIdentityAuthority;
  readonly storage: LiteScopedStoreDomain;
  readonly network: LiteNetworkPort | null;
  private readonly provider: LiteAuthenticationProvider | null;
  private readonly now: () => number;
  private readonly inFlightRequests: Map<string, InFlightRequest> = new Map();
  private realmOpQueue: Promise<void> = Promise.resolve();

  constructor(config: HarmonyLiteHostConfig, environment: LiteEnvironment) {
    this.now = config.now !== undefined ? config.now : (): number => Date.now();
    this.provider = config.provider;
    this.network = config.network;
    this.owner = new LiteOwner(config.storage, environment);
    this.authority = new LiteIdentityAuthority(this.owner);
    this.storage = new LiteScopedStoreDomain(config.storage);

    this.owner.register(this.authority);
    if (config.network !== null) {
      this.owner.register(new LiteNetworkCleanupDomain(config.network));
    }
    this.owner.register(this.storage);
    if (config.extraDomains !== undefined) {
      for (let i = 0; i < config.extraDomains.length; i++) {
        this.owner.register(config.extraDomains[i]);
      }
    }
  }

  subscribe(observer: (snapshot: LiteSnapshot) => void): () => void {
    return this.owner.subscribe(observer);
  }

  open(): Promise<LiteSnapshot> {
    return this.owner.open();
  }

  async getSnapshot(): Promise<LiteSnapshot> {
    return this.owner.snapshot();
  }

  createRealm(): Promise<LiteRealm> {
    return this.enqueueRealmOp(async (): Promise<LiteRealm> => {
      this.owner.revokeRealm();
      await this.authority.revokeAndDrain();
      return this.owner.createRealm();
    });
  }

  closeRealm(realm: LiteRealm): Promise<boolean> {
    return this.enqueueRealmOp(async (): Promise<boolean> => {
      try {
        this.authority.capture(realm);
      } catch (err) {
        if (err instanceof LiteError && err.code === 'E_LITE_STALE') {
          return true;
        }
        throw err;
      }
      this.owner.revokeRealm();
      await this.authority.revokeAndDrain();
      return true;
    });
  }

  destroyRealm(realm: LiteRealm): Promise<void> {
    try {
      this.authority.capture(realm);
    } catch {
      return Promise.resolve();
    }
    this.owner.revokeRealm();
    return this.authority.revokeAndDrain();
  }

  async login(realm: LiteRealm, accountIdHint: string | null): Promise<LiteSnapshot> {
    const capture = this.authority.capture(realm);
    if (this.provider === null) {
      throw new LiteError('E_AUTHENTICATION_REQUIRED', 'Authentication provider is not configured');
    }
    const request: LiteAuthenticationRequest = {
      intent: 'login',
      identity: capture.identity,
      accountIdHint,
      credentials: null
    };
    const verified = await this.provider.authenticate(request);
    if (
      verified === null ||
      !Number.isSafeInteger(verified.expiresAt) ||
      verified.expiresAt <= this.now()
    ) {
      throw new LiteError('E_AUTHENTICATION_REJECTED', 'Authentication was rejected or expired');
    }
    return this.owner.login(capture, verified.accountId, verified.credentials, verified.expiresAt);
  }

  async logout(realm: LiteRealm): Promise<LiteSnapshot> {
    this.authority.capture(realm);
    return this.owner.logout();
  }

  async switchEnvironment(realm: LiteRealm, environment: LiteEnvironment): Promise<LiteSnapshot> {
    assertLiteEnvironment(environment);
    this.authority.capture(realm);
    return this.owner.switchEnvironment(environment);
  }

  async refresh(realm: LiteRealm): Promise<LiteSnapshot> {
    const capture = this.authority.capture(realm);
    if (this.provider === null) {
      throw new LiteError('E_AUTHENTICATION_REQUIRED', 'Authentication provider is not configured');
    }
    const existing = this.authority.credentials(capture);
    const expectedAccountId = this.owner.snapshot().accountId;
    if (expectedAccountId === null) {
      throw new LiteError('E_AUTHENTICATION_REQUIRED', 'Session is not authenticated');
    }
    const request: LiteAuthenticationRequest = {
      intent: 'refresh',
      identity: capture.identity,
      accountIdHint: expectedAccountId,
      credentials: existing
    };
    const verified = await this.provider.authenticate(request);
    if (
      verified === null ||
      !Number.isSafeInteger(verified.expiresAt) ||
      verified.expiresAt <= this.now()
    ) {
      throw new LiteError('E_AUTHENTICATION_REJECTED', 'Refresh authentication rejected');
    }
    if (verified.accountId !== expectedAccountId) {
      throw new LiteError('E_LITE_STALE', 'Refreshed account does not match current session');
    }
    return this.owner.refresh(capture, verified.credentials, verified.expiresAt);
  }

  async storageGet(realm: LiteRealm, key: string): Promise<string | null> {
    const capture = this.authority.capture(realm);
    return this.storage.storageGet(this.authority, capture, key);
  }

  async storageSet(realm: LiteRealm, key: string, value: string | null): Promise<boolean> {
    const capture = this.authority.capture(realm);
    return this.storage.storageSet(this.authority, capture, key, value);
  }

  async readScoped(realm: LiteRealm, moduleId: string): Promise<LiteScopedDocument> {
    const capture = this.authority.capture(realm);
    return this.storage.readScoped(this.authority, capture, moduleId);
  }

  async compareAndSetScoped(
    realm: LiteRealm,
    moduleId: string,
    version: number,
    data: string
  ): Promise<boolean> {
    const capture = this.authority.capture(realm);
    return this.storage.compareAndSetScoped(this.authority, capture, moduleId, version, data);
  }

  async networkRequest(input: LiteNetworkCallInput): Promise<LiteNetworkResult> {
    if (this.network === null) {
      throw new LiteError('E_LITE_UNAVAILABLE', 'Network port is not configured');
    }
    validateBoundedText(input.url, 4096, 'E_LITE_PROTOCOL');
    validateBoundedText(input.method, 32, 'E_LITE_PROTOCOL');
    const requestId = input.requestId !== undefined ? input.requestId : null;
    if (requestId !== null && !REQUEST_ID_PATTERN.test(requestId)) {
      throw new LiteError('E_LITE_PROTOCOL', 'Invalid requestId');
    }

    const capture = this.authority.capture(input.realm);
    if (requestId !== null && this.inFlightRequests.has(requestId)) {
      throw new LiteError('E_LITE_PROTOCOL', 'Duplicate in-flight requestId');
    }

    const headers: Record<string, string> = {};
    if (input.headers !== undefined) {
      const headerKeys = Object.keys(input.headers);
      for (let i = 0; i < headerKeys.length; i++) {
        const key = headerKeys[i];
        const value = input.headers[key];
        if (typeof value !== 'string') {
          throw new LiteError('E_LITE_PROTOCOL', 'Header values must be strings');
        }
        if (input.authenticated && key.toLowerCase() === 'authorization') {
          continue;
        }
        headers[key] = value;
      }
    }

    // Must resolve and validate credentials BEFORE entering lease.
    if (input.authenticated) {
      const snapshot = this.owner.snapshot();
      if (snapshot.accountId === null || snapshot.expiresAt === null) {
        throw new LiteError('E_AUTHENTICATION_REQUIRED', 'Authenticated session required');
      }
      if (snapshot.expiresAt <= this.now()) {
        throw new LiteError('E_AUTHENTICATION_EXPIRED', 'Session credentials have expired');
      }
      const credentials = this.authority.credentials(capture);
      headers['Authorization'] = `Bearer ${credentials.accessToken}`;
    }

    let activeHandle: LiteNetworkHandle | null = null;
    let cancelledEarly = false;
    const lease = this.authority.enter(capture, (): void => {
      cancelledEarly = true;
      if (activeHandle !== null) {
        activeHandle.cancel();
      }
    });

    if (cancelledEarly) {
      lease.close();
      throw new LiteError('E_LITE_STALE', 'Identity revoked before network execution');
    }

    const nativeRequest: LiteNetworkRequest = {
      namespace: identityNamespace(capture.identity),
      url: input.url,
      method: input.method,
      body: input.body,
      headers,
      download: input.download,
      requestId
    };

    try {
      activeHandle = this.network.execute(nativeRequest);
    } catch (err) {
      lease.close();
      throw err;
    }

    const handle = activeHandle;
    const drained = handle.drained.then(
      (): void => {
        if (requestId !== null) {
          this.inFlightRequests.delete(requestId);
        }
        lease.close();
      },
      (): void => {
        if (requestId !== null) {
          this.inFlightRequests.delete(requestId);
        }
        lease.close();
      }
    );

    if (requestId !== null) {
      this.inFlightRequests.set(requestId, { handle, drained });
    }
    if (cancelledEarly) {
      handle.cancel();
    }

    const response = await handle.response;
    await drained;
    this.authority.assertCurrent(capture);
    return response;
  }

  async cancelNetworkRequest(realm: LiteRealm, requestId: string): Promise<boolean> {
    if (!REQUEST_ID_PATTERN.test(requestId)) {
      throw new LiteError('E_LITE_PROTOCOL', 'Invalid requestId');
    }
    this.authority.capture(realm);
    const entry = this.inFlightRequests.get(requestId);
    if (entry === undefined) {
      return false;
    }
    entry.handle.cancel();
    await entry.drained;
    return true;
  }

  private enqueueRealmOp<T>(work: () => Promise<T>): Promise<T> {
    const job = this.realmOpQueue.then(work, work);
    this.realmOpQueue = job.then(
      (): void => {},
      (): void => {}
    );
    return job;
  }
}

export class HarmonyLiteHost {
  private static config: HarmonyLiteHostConfig | null = null;
  private static instance: HarmonyLiteServices | null = null;

  static install(config: HarmonyLiteHostConfig): void {
    if (HarmonyLiteHost.config !== null) {
      throw new LiteError('E_LITE_PROTOCOL', 'HarmonyLiteHost is already installed');
    }
    HarmonyLiteHost.config = config;
  }

  static isInstalled(): boolean {
    return HarmonyLiteHost.config !== null;
  }

  static services(environment: LiteEnvironment): HarmonyLiteServices {
    assertLiteEnvironment(environment);
    if (HarmonyLiteHost.instance !== null) {
      return HarmonyLiteHost.instance;
    }
    if (HarmonyLiteHost.config === null) {
      throw new LiteError('E_LITE_UNAVAILABLE', 'HarmonyLiteHost is not installed');
    }
    const created = new HarmonyLiteServices(HarmonyLiteHost.config, environment);
    HarmonyLiteHost.instance = created;
    return created;
  }
}
