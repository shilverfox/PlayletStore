import type {
  VideoPlaybackRate,
  VideoSource,
  VideoSourcePolicy,
  VideoValidationResult,
} from "./types.ts";

const PLAYBACK_RATE_CYCLE: readonly VideoPlaybackRate[] = [
  1.0, 1.25, 1.5, 2.0, 0.75,
] as const;

function extractRawToken(authToken: string | undefined): string {
  if (typeof authToken !== "string") {
    return "";
  }
  const trimmed = authToken.trim();
  if (!trimmed) {
    return "";
  }
  if (trimmed.toLowerCase().startsWith("bearer ")) {
    return trimmed.slice("bearer ".length).trim();
  }
  return trimmed;
}

/**
 * Validates a VideoSource before playback or preloading.
 * Private sources MUST carry a non-empty authToken and a positive integer sessionEpoch.
 */
export function validateVideoSource(source: VideoSource): VideoValidationResult {
  if (!source || typeof source.url !== "string" || source.url.trim().length === 0) {
    return {
      ok: false,
      code: "E_VIDEO_INVALID_URL",
      message: "Video source URL must be a non-empty string.",
    };
  }

  if (source.policy === "private") {
    const rawToken = extractRawToken(source.authToken);
    const hasValidEpoch =
      typeof source.sessionEpoch === "number" &&
      Number.isInteger(source.sessionEpoch) &&
      source.sessionEpoch > 0;

    if (!rawToken || !hasValidEpoch) {
      return {
        ok: false,
        code: "E_VIDEO_AUTH_REQUIRED",
        message:
          "Private video sources require a non-empty authToken and a positive integer sessionEpoch.",
      };
    }
  }

  return { ok: true };
}

/**
 * Builds HTTP headers for video streaming requests.
 * Attaches X-Foundation-Video-Token and Authorization: Bearer ... ONLY for private sources.
 * Public sources never receive authentication headers even if authToken is present on the object.
 */
export function buildVideoRequestHeaders(
  source: VideoSource,
): Record<string, string> {
  if (source.policy !== "private") {
    return {};
  }
  const rawToken = extractRawToken(source.authToken);
  if (!rawToken) {
    return {};
  }
  return {
    Authorization: `Bearer ${rawToken}`,
    "X-Foundation-Video-Token": rawToken,
  };
}

/**
 * Clamps a seek position in seconds to [0, durationSec].
 */
export function clampSeekPosition(sec: number, durationSec: number): number {
  if (!Number.isFinite(durationSec) || durationSec <= 0) {
    return 0;
  }
  if (!Number.isFinite(sec) || sec <= 0) {
    return 0;
  }
  return Math.min(durationSec, Math.max(0, sec));
}

/**
 * Cycles playback rate in commercial player order: 1.0 -> 1.25 -> 1.5 -> 2.0 -> 0.75 -> 1.0.
 */
export function nextPlaybackRate(current: VideoPlaybackRate): VideoPlaybackRate {
  const index = PLAYBACK_RATE_CYCLE.indexOf(current);
  if (index === -1) {
    return 1.0;
  }
  return PLAYBACK_RATE_CYCLE[(index + 1) % PLAYBACK_RATE_CYCLE.length] ?? 1.0;
}

interface PreloadEntry {
  readonly key: string;
  readonly epoch: number;
  readonly episodeId: string;
  readonly policy: VideoSourcePolicy;
  readonly source: VideoSource;
}

/**
 * Bounded LRU preload queue keyed by `${sessionEpoch}:${episodeId}`.
 * Calling revokeEpoch() or clearForUserSwitch() immediately purges private entries
 * to prevent any cross-account media buffer leakage.
 */
export class VideoPreloadQueue {
  private readonly maxSize: number;
  private readonly entries = new Map<string, PreloadEntry>();

  constructor(maxSize = 3) {
    this.maxSize = Number.isInteger(maxSize) && maxSize > 0 ? maxSize : 3;
  }

  private static makeKey(episodeId: string, sessionEpoch: number): string {
    return `${sessionEpoch}:${episodeId}`;
  }

  get size(): number {
    return this.entries.size;
  }

  get capacity(): number {
    return this.maxSize;
  }

  enqueue(source: VideoSource): boolean {
    const validation = validateVideoSource(source);
    if (!validation.ok) {
      return false;
    }
    const epoch = source.sessionEpoch ?? 0;
    const key = VideoPreloadQueue.makeKey(source.episodeId, epoch);
    if (this.entries.has(key)) {
      this.entries.delete(key);
    }
    this.entries.set(key, {
      key,
      epoch,
      episodeId: source.episodeId,
      policy: source.policy,
      source: { ...source },
    });
    while (this.entries.size > this.maxSize) {
      const oldestKey = this.entries.keys().next().value;
      if (oldestKey === undefined) {
        break;
      }
      this.entries.delete(oldestKey);
    }
    return true;
  }

  get(episodeId: string, sessionEpoch = 0): VideoSource | undefined {
    const key = VideoPreloadQueue.makeKey(episodeId, sessionEpoch);
    const found = this.entries.get(key);
    if (!found) {
      return undefined;
    }
    // Refresh LRU recency
    this.entries.delete(key);
    this.entries.set(key, found);
    return found.source;
  }

  has(episodeId: string, sessionEpoch = 0): boolean {
    return this.entries.has(VideoPreloadQueue.makeKey(episodeId, sessionEpoch));
  }

  peekAll(): readonly VideoSource[] {
    return Array.from(this.entries.values(), (entry) => entry.source);
  }

  /**
   * Immediately purges all private entries belonging to previousEpoch (or earlier epochs).
   * Public entries remain intact.
   */
  revokeEpoch(previousEpoch: number): number {
    let removed = 0;
    for (const [key, entry] of this.entries) {
      if (entry.policy === "private" && entry.epoch <= previousEpoch) {
        this.entries.delete(key);
        removed += 1;
      }
    }
    return removed;
  }

  /**
   * Immediately purges all private entries across all epochs on account switch or logout.
   */
  clearForUserSwitch(): number {
    let removed = 0;
    for (const [key, entry] of this.entries) {
      if (entry.policy === "private") {
        this.entries.delete(key);
        removed += 1;
      }
    }
    return removed;
  }

  clear(): void {
    this.entries.clear();
  }
}
