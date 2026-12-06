import { validateVideoSource } from "./controller.ts";
import type { VideoSource } from "./types.ts";

export interface VideoPreloadPoolOptions {
  /** Number of upcoming episodes ahead of currentIndex to keep warm (default: 1). */
  readonly preloadAhead?: number | undefined;
  /** Number of previous episodes behind currentIndex to retain before eviction (default: 1). */
  readonly retainBehind?: number | undefined;
}

export interface VideoPreloadPoolStats {
  readonly activeEpisodeId: string | null;
  readonly preloadedEpisodeIds: readonly string[];
  readonly totalPrefetched: number;
  readonly cacheHits: number;
  readonly cacheMisses: number;
  readonly evictedCount: number;
}

interface PoolSlot {
  readonly key: string;
  readonly epoch: number;
  readonly source: VideoSource;
}

/**
 * Deterministic vertical-swipe sliding-window preload manager for short-drama feeds.
 *
 * Maintains a bounded window `[current - retainBehind, current + preloadAhead]` around
 * the active episode, tracks hit/miss telemetry, and immediately evicts all private
 * slots when `evictSession(epoch)` is called so zero cross-account frames leak.
 */
export class VideoPreloadPool {
  private readonly preloadAhead: number;
  private readonly retainBehind: number;
  private readonly slots = new Map<string, PoolSlot>();

  private activeEpisodeId: string | null = null;
  private totalPrefetched = 0;
  private cacheHits = 0;
  private cacheMisses = 0;
  private evictedCount = 0;

  constructor(options: VideoPreloadPoolOptions = {}) {
    this.preloadAhead =
      typeof options.preloadAhead === "number" &&
      Number.isInteger(options.preloadAhead) &&
      options.preloadAhead >= 0
        ? options.preloadAhead
        : 1;
    this.retainBehind =
      typeof options.retainBehind === "number" &&
      Number.isInteger(options.retainBehind) &&
      options.retainBehind >= 0
        ? options.retainBehind
        : 1;
  }

  private static makeKey(episodeId: string, sessionEpoch: number): string {
    return `${sessionEpoch}:${episodeId}`;
  }

  /**
   * Advances the sliding window to `currentIndex` in `episodes`.
   * Returns the immediate next valid episode's URL (if any) for passing directly
   * to `NativeVideoSurface.preloadUri` (Android Media3 SimpleCache / iOS AVURLAsset / HarmonyOS).
   */
  setActiveIndex(
    episodes: readonly VideoSource[],
    currentIndex: number,
  ): string | undefined {
    if (
      episodes.length === 0 ||
      !Number.isInteger(currentIndex) ||
      currentIndex < 0 ||
      currentIndex >= episodes.length
    ) {
      this.activeEpisodeId = null;
      return undefined;
    }

    const current = episodes[currentIndex];
    if (!current) {
      this.activeEpisodeId = null;
      return undefined;
    }

    const currentEpoch = current.sessionEpoch ?? 0;
    const currentKey = VideoPreloadPool.makeKey(current.episodeId, currentEpoch);
    if (this.slots.has(currentKey)) {
      this.cacheHits += 1;
    } else {
      this.cacheMisses += 1;
    }
    this.activeEpisodeId = current.episodeId;

    const minIdx = Math.max(0, currentIndex - this.retainBehind);
    const maxIdx = Math.min(episodes.length - 1, currentIndex + this.preloadAhead);

    const keepKeys = new Set<string>();
    for (let idx = minIdx; idx <= maxIdx; idx += 1) {
      const ep = episodes[idx];
      if (!ep) continue;
      const validation = validateVideoSource(ep);
      if (!validation.ok) continue;
      const epoch = ep.sessionEpoch ?? 0;
      const key = VideoPreloadPool.makeKey(ep.episodeId, epoch);
      keepKeys.add(key);
      if (!this.slots.has(key)) {
        this.slots.set(key, { key, epoch, source: { ...ep } });
        if (idx > currentIndex) {
          this.totalPrefetched += 1;
        }
      }
    }

    for (const key of Array.from(this.slots.keys())) {
      if (!keepKeys.has(key)) {
        this.slots.delete(key);
        this.evictedCount += 1;
      }
    }

    // Resolve immediate next valid preload URL
    for (let idx = currentIndex + 1; idx <= maxIdx; idx += 1) {
      const nextEp = episodes[idx];
      if (!nextEp) continue;
      if (validateVideoSource(nextEp).ok) {
        return nextEp.url;
      }
    }
    return undefined;
  }

  hasPreloaded(episodeId: string, sessionEpoch = 0): boolean {
    return this.slots.has(VideoPreloadPool.makeKey(episodeId, sessionEpoch));
  }

  /**
   * Immediately purges all private slots belonging to `epoch` (or earlier)
   * on account switch / logout.
   */
  evictSession(epoch: number): number {
    let removed = 0;
    for (const [key, slot] of Array.from(this.slots.entries())) {
      if (slot.source.policy === "private" && slot.epoch <= epoch) {
        this.slots.delete(key);
        removed += 1;
        this.evictedCount += 1;
      }
    }
    return removed;
  }

  clear(): void {
    this.evictedCount += this.slots.size;
    this.slots.clear();
    this.activeEpisodeId = null;
  }

  getStats(): VideoPreloadPoolStats {
    const preloadedEpisodeIds: string[] = [];
    for (const slot of this.slots.values()) {
      if (slot.source.episodeId !== this.activeEpisodeId) {
        preloadedEpisodeIds.push(slot.source.episodeId);
      }
    }
    return {
      activeEpisodeId: this.activeEpisodeId,
      preloadedEpisodeIds,
      totalPrefetched: this.totalPrefetched,
      cacheHits: this.cacheHits,
      cacheMisses: this.cacheMisses,
      evictedCount: this.evictedCount,
    };
  }
}
