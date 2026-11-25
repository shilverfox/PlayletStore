export type DeepLinkOrigin = 'cold' | 'warm';

export interface FoundationDeepLinkEnvelope {
  readonly eventId: string;
  readonly uri: string;
  readonly origin: DeepLinkOrigin;
  readonly capturedAtMs: number;
}

export type FoundationDeepLinkListener = (envelope: FoundationDeepLinkEnvelope) => void;

/**
 * HarmonyOS parity implementation of `@foundation/native-deeplink` inbox.
 * Captures cold (`onCreate`) and warm (`onNewWant`) Ability Want URIs with
 * single-consumption semantics so RN `@foundation/routing` never double-navigates.
 */
export class FoundationDeepLinkInbox {
  private readonly allowedSchemes: Set<string>;
  private pending: FoundationDeepLinkEnvelope | null = null;
  private readonly consumedIds: Set<string> = new Set();
  private readonly listeners: Set<FoundationDeepLinkListener> = new Set();
  private seq = 0;

  constructor(allowedSchemes: string[] = []) {
    this.allowedSchemes = new Set(allowedSchemes.map((s) => s.toLowerCase()));
  }

  captureUri(uri: string | undefined | null, origin: DeepLinkOrigin): FoundationDeepLinkEnvelope | null {
    if (!uri || typeof uri !== 'string') return null;
    const trimmed = uri.trim();
    if (trimmed.length === 0 || trimmed.length > 2048) return null;
    const schemeSep = trimmed.indexOf('://');
    if (schemeSep <= 0) return null;
    const scheme = trimmed.slice(0, schemeSep).toLowerCase();
    if (this.allowedSchemes.size > 0 && !this.allowedSchemes.has(scheme)) {
      return null;
    }
    const envelope: FoundationDeepLinkEnvelope = {
      eventId: `ohos-dl-${++this.seq}-${Date.now()}`,
      uri: trimmed,
      origin,
      capturedAtMs: Date.now(),
    };
    this.pending = envelope;
    for (const listener of this.listeners) {
      listener(envelope);
    }
    return envelope;
  }

  consumePending(): FoundationDeepLinkEnvelope | null {
    const current = this.pending;
    if (!current || this.consumedIds.has(current.eventId)) {
      return null;
    }
    this.consumedIds.add(current.eventId);
    this.pending = null;
    return current;
  }

  subscribe(listener: FoundationDeepLinkListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  reset(): void {
    this.pending = null;
    this.consumedIds.clear();
  }
}
