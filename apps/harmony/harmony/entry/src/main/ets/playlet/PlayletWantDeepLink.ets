export type PlayletDeepLinkLaunchMode = 'cold' | 'warm';

export interface PlayletWantLike {
  readonly uri?: string | null;
}

export interface PlayletDeepLinkTarget {
  readonly rawUri: string;
  readonly playletId: string;
  readonly episode: number;
  readonly episodeClamped: boolean;
  readonly launchMode: PlayletDeepLinkLaunchMode;
  readonly receivedAt: number;
}

export const PLAYLET_DEEPLINK_SCHEME = 'playletstore';
export const PLAYLET_DEEPLINK_HOST = 'playlet';
export const PLAYLET_DEFAULT_MAX_EPISODES = 20;

const MAX_URI_LENGTH = 2048;
const PLAYLET_ID_PATTERN = /^[A-Za-z0-9._-]{1,128}$/;
const POSITIVE_INT_PATTERN = /^[0-9]+$/;

function hasControlChars(text: string): boolean {
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code < 32 || code === 127) {
      return true;
    }
  }
  return false;
}

function parseQueryParam(query: string, key: string): string | null {
  if (query.length === 0) {
    return null;
  }
  const parts = query.split('&');
  for (let i = 0; i < parts.length; i++) {
    const segment = parts[i];
    if (segment.length === 0) {
      continue;
    }
    const eqIndex = segment.indexOf('=');
    const rawKey = eqIndex >= 0 ? segment.slice(0, eqIndex) : segment;
    if (rawKey === key) {
      const rawValue = eqIndex >= 0 ? segment.slice(eqIndex + 1) : '';
      try {
        return decodeURIComponent(rawValue);
      } catch {
        return rawValue;
      }
    }
  }
  return null;
}

/**
 * Parses `playletstore://playlet/<playletId>?episode=<n>`.
 * - Missing `episode` defaults to 1 (`episodeClamped = false`).
 * - Out-of-range or non-integer `episode` clamps to 1 (`episodeClamped = true`).
 * - Any malformed or non-matching URI returns null.
 */
export function parsePlayletDeepLinkUri(
  rawUri: string | null | undefined,
  launchMode: PlayletDeepLinkLaunchMode,
  receivedAt: number = Date.now(),
  maxEpisodes: number = PLAYLET_DEFAULT_MAX_EPISODES
): PlayletDeepLinkTarget | null {
  if (typeof rawUri !== 'string') {
    return null;
  }
  const trimmed = rawUri.trim();
  if (trimmed.length === 0 || trimmed.length > MAX_URI_LENGTH || hasControlChars(trimmed)) {
    return null;
  }

  const schemeEnd = trimmed.indexOf('://');
  if (schemeEnd <= 0) {
    return null;
  }
  const scheme = trimmed.slice(0, schemeEnd).toLowerCase();
  if (scheme !== PLAYLET_DEEPLINK_SCHEME) {
    return null;
  }

  const afterScheme = trimmed.slice(schemeEnd + 3);
  const hashIndex = afterScheme.indexOf('#');
  const withoutFragment = hashIndex >= 0 ? afterScheme.slice(0, hashIndex) : afterScheme;
  const queryIndex = withoutFragment.indexOf('?');
  const authorityAndPath = queryIndex >= 0 ? withoutFragment.slice(0, queryIndex) : withoutFragment;
  const query = queryIndex >= 0 ? withoutFragment.slice(queryIndex + 1) : '';

  const firstSlash = authorityAndPath.indexOf('/');
  if (firstSlash <= 0) {
    return null;
  }
  const host = authorityAndPath.slice(0, firstSlash).toLowerCase();
  if (host !== PLAYLET_DEEPLINK_HOST) {
    return null;
  }

  const rawPath = authorityAndPath.slice(firstSlash + 1);
  const normalizedPath = rawPath.endsWith('/') ? rawPath.slice(0, -1) : rawPath;
  if (
    normalizedPath.length === 0 ||
    normalizedPath.includes('/') ||
    normalizedPath === '.' ||
    normalizedPath === '..'
  ) {
    return null;
  }

  let playletId = normalizedPath;
  try {
    playletId = decodeURIComponent(normalizedPath);
  } catch {
    return null;
  }
  if (!PLAYLET_ID_PATTERN.test(playletId) || playletId === '.' || playletId === '..') {
    return null;
  }

  let episode = 1;
  let episodeClamped = false;
  const episodeRaw = parseQueryParam(query, 'episode');
  if (episodeRaw !== null) {
    const trimmedEpisode = episodeRaw.trim();
    if (!POSITIVE_INT_PATTERN.test(trimmedEpisode)) {
      episode = 1;
      episodeClamped = true;
    } else {
      const parsedEpisode = Number(trimmedEpisode);
      if (
        !Number.isSafeInteger(parsedEpisode) ||
        parsedEpisode < 1 ||
        parsedEpisode > maxEpisodes
      ) {
        episode = 1;
        episodeClamped = true;
      } else {
        episode = parsedEpisode;
        episodeClamped = false;
      }
    }
  }

  return {
    rawUri: trimmed,
    playletId,
    episode,
    episodeClamped,
    launchMode,
    receivedAt
  };
}

/**
 * Single-consumption HarmonyOS Want DeepLink inbox for parity with Android/iOS
 * `@foundation/native-deeplink`.
 */
export class PlayletWantDeepLinkInbox {
  private pending: PlayletDeepLinkTarget | null = null;
  private readonly listeners: Set<(target: PlayletDeepLinkTarget) => void> = new Set();
  private readonly now: () => number;
  private readonly maxEpisodes: number;

  constructor(
    now: () => number = (): number => Date.now(),
    maxEpisodes: number = PLAYLET_DEFAULT_MAX_EPISODES
  ) {
    this.now = now;
    this.maxEpisodes = maxEpisodes;
  }

  captureWant(
    want: PlayletWantLike | null | undefined,
    launchMode: PlayletDeepLinkLaunchMode
  ): PlayletDeepLinkTarget | null {
    if (want === null || want === undefined) {
      return null;
    }
    const parsed = parsePlayletDeepLinkUri(want.uri, launchMode, this.now(), this.maxEpisodes);
    if (parsed === null) {
      return null;
    }
    this.pending = parsed;
    this.listeners.forEach((listener: (target: PlayletDeepLinkTarget) => void): void => {
      listener(parsed);
    });
    return parsed;
  }

  peekPendingDeepLink(): PlayletDeepLinkTarget | null {
    return this.pending;
  }

  consumePendingDeepLink(): PlayletDeepLinkTarget | null {
    const current = this.pending;
    this.pending = null;
    return current;
  }

  subscribe(listener: (target: PlayletDeepLinkTarget) => void): () => void {
    this.listeners.add(listener);
    return (): void => {
      this.listeners.delete(listener);
    };
  }

  clear(): void {
    this.pending = null;
  }
}

export class PlayletWantDeepLink {
  private static readonly sharedInbox: PlayletWantDeepLinkInbox = new PlayletWantDeepLinkInbox();

  static captureWant(
    want: PlayletWantLike | null | undefined,
    launchMode: PlayletDeepLinkLaunchMode
  ): PlayletDeepLinkTarget | null {
    return PlayletWantDeepLink.sharedInbox.captureWant(want, launchMode);
  }

  static peekPendingDeepLink(): PlayletDeepLinkTarget | null {
    return PlayletWantDeepLink.sharedInbox.peekPendingDeepLink();
  }

  static consumePendingDeepLink(): PlayletDeepLinkTarget | null {
    return PlayletWantDeepLink.sharedInbox.consumePendingDeepLink();
  }

  static subscribe(listener: (target: PlayletDeepLinkTarget) => void): () => void {
    return PlayletWantDeepLink.sharedInbox.subscribe(listener);
  }

  static clear(): void {
    PlayletWantDeepLink.sharedInbox.clear();
  }
}
