import * as React from "react";
import { useCallback, useEffect, useRef, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import {
  buildVideoRequestHeaders,
  clampSeekPosition,
  nextPlaybackRate,
  validateVideoSource,
} from "./controller.ts";
import { NativeVideoSurface } from "./NativeVideoSurface.tsx";
import type {
  VideoPlaybackRate,
  VideoPlaybackSnapshot,
  VideoPlaybackState,
  VideoSource,
} from "./types.ts";

export interface ControlledVideoPlayerProps {
  readonly source: VideoSource;
  readonly preloadUri?: string | undefined;
  readonly initialPositionSec?: number | undefined;
  readonly autoPlay?: boolean | undefined;
  readonly onProgress?: ((sec: number, durationSec: number) => void) | undefined;
  readonly onEnded?: (() => void) | undefined;
  readonly onError?: ((code: string, message: string) => void) | undefined;
  readonly onPrevEpisode?: (() => void) | undefined;
  readonly onNextEpisode?: (() => void) | undefined;
  readonly onSnapshotChange?:
    | ((snapshot: VideoPlaybackSnapshot) => void)
    | undefined;
  readonly testID?: string | undefined;
}

const DEFAULT_DURATION_SEC = 120;
const TICK_INTERVAL_MS = 500;

function formatTimestamp(sec: number): string {
  const safe = Number.isFinite(sec) && sec > 0 ? Math.floor(sec) : 0;
  const minutes = Math.floor(safe / 60);
  const seconds = safe % 60;
  return `${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
}

function parseContentLength(headers: Headers): number | undefined {
  const contentRange = headers.get("content-range");
  if (contentRange) {
    const slashIdx = contentRange.lastIndexOf("/");
    if (slashIdx !== -1) {
      const total = Number(contentRange.slice(slashIdx + 1).trim());
      if (Number.isFinite(total) && total > 0) {
        return total;
      }
    }
  }
  const contentLength = headers.get("content-length");
  if (contentLength) {
    const parsed = Number(contentLength.trim());
    if (Number.isFinite(parsed) && parsed > 0) {
      return parsed;
    }
  }
  return undefined;
}

/**
 * Commercial session-aware controlled video player for React Native.
 * Resets immediately on sessionEpoch changes to prevent cross-account residual buffers,
 * verifies HTTP/HTTPS stream availability with Range probes, and provides full playback controls.
 */
export function ControlledVideoPlayer({
  source,
  preloadUri,
  initialPositionSec = 0,
  autoPlay = false,
  onProgress,
  onEnded,
  onError,
  onPrevEpisode,
  onNextEpisode,
  onSnapshotChange,
  testID,
}: ControlledVideoPlayerProps) {
  const durationSec =
    typeof source.durationSec === "number" &&
    Number.isFinite(source.durationSec) &&
    source.durationSec > 0
      ? source.durationSec
      : DEFAULT_DURATION_SEC;

  const [playbackState, setPlaybackState] = useState<VideoPlaybackState>("idle");
  const [currentTimeSec, setCurrentTimeSec] = useState<number>(() =>
    clampSeekPosition(initialPositionSec, durationSec),
  );
  const [playbackRate, setPlaybackRate] = useState<VideoPlaybackRate>(1.0);
  const [muted, setMuted] = useState<boolean>(false);
  const [seekTargetSec, setSeekTargetSec] = useState<number>(() =>
    initialPositionSec > 0
      ? clampSeekPosition(initialPositionSec, durationSec)
      : -1,
  );
  const [errorCode, setErrorCode] = useState<string | undefined>(undefined);
  const [errorMessage, setErrorMessage] = useState<string | undefined>(
    undefined,
  );
  const [streamVerified, setStreamVerified] = useState<boolean>(false);
  const [contentLength, setContentLength] = useState<number | undefined>(
    undefined,
  );

  const lastEpochRef = useRef<number | undefined>(source.sessionEpoch);
  const onErrorRef = useRef(onError);
  const onProgressRef = useRef(onProgress);
  const onEndedRef = useRef(onEnded);
  const onSnapshotChangeRef = useRef(onSnapshotChange);

  onErrorRef.current = onError;
  onProgressRef.current = onProgress;
  onEndedRef.current = onEnded;
  onSnapshotChangeRef.current = onSnapshotChange;

  // Reset immediately when sessionEpoch, episodeId, url, policy, or authToken changes
  useEffect(() => {
    const epochChanged = lastEpochRef.current !== source.sessionEpoch;
    lastEpochRef.current = source.sessionEpoch;

    const resetPosition = epochChanged
      ? 0
      : clampSeekPosition(initialPositionSec, durationSec);

    setCurrentTimeSec(resetPosition);
    setSeekTargetSec(resetPosition > 0 ? resetPosition : -1);
    setStreamVerified(false);
    setContentLength(undefined);
    setErrorCode(undefined);
    setErrorMessage(undefined);

    const validation = validateVideoSource(source);
    if (!validation.ok) {
      setPlaybackState("error");
      setErrorCode(validation.code);
      setErrorMessage(validation.message);
      onErrorRef.current?.(validation.code, validation.message);
      return;
    }

    const isHttpStream =
      source.url.startsWith("http://") || source.url.startsWith("https://");

    if (!isHttpStream || typeof fetch !== "function") {
      setPlaybackState(autoPlay ? "playing" : "paused");
      return;
    }

    const controller =
      typeof AbortController === "function" ? new AbortController() : undefined;
    let cancelled = false;
    setPlaybackState("loading");

    const headers: Record<string, string> = {
      ...buildVideoRequestHeaders(source),
      Range: "bytes=0-1023",
    };

    void fetch(source.url, {
      method: "GET",
      headers,
      ...(controller ? { signal: controller.signal } : {}),
    })
      .then((response) => {
        if (cancelled) {
          return;
        }
        if (response.status === 200 || response.status === 206) {
          setStreamVerified(true);
          setContentLength(parseContentLength(response.headers));
          setPlaybackState(autoPlay ? "playing" : "paused");
          return;
        }
        if (response.status === 401) {
          const msg = "会话已失效，请重新登录后观看。";
          setPlaybackState("error");
          setErrorCode("E_VIDEO_UNAUTHORIZED");
          setErrorMessage(msg);
          onErrorRef.current?.("E_VIDEO_UNAUTHORIZED", msg);
          return;
        }
        if (response.status === 403) {
          const msg = "当前剧集为 VIP 专属内容，请开通权益后观看。";
          setPlaybackState("error");
          setErrorCode("E_VIDEO_VIP_REQUIRED");
          setErrorMessage(msg);
          onErrorRef.current?.("E_VIDEO_VIP_REQUIRED", msg);
          return;
        }
        setStreamVerified(false);
        setPlaybackState(autoPlay ? "playing" : "paused");
      })
      .catch(() => {
        if (cancelled) {
          return;
        }
        // Gracefully degrade in offline or unit-test environments
        setStreamVerified(false);
        setPlaybackState(autoPlay ? "playing" : "paused");
      });

    return () => {
      cancelled = true;
      controller?.abort();
    };
  }, [
    source.url,
    source.policy,
    source.episodeId,
    source.authToken,
    source.sessionEpoch,
    durationSec,
    initialPositionSec,
    autoPlay,
  ]);

  // Timer-driven playback progress while playing
  useEffect(() => {
    if (playbackState !== "playing") {
      return;
    }
    const timer = setInterval(() => {
      setCurrentTimeSec((prev) => {
        const step = (TICK_INTERVAL_MS / 1000) * playbackRate;
        const next = clampSeekPosition(prev + step, durationSec);
        onProgressRef.current?.(next, durationSec);
        if (next >= durationSec) {
          setPlaybackState("ended");
          onEndedRef.current?.();
        }
        return next;
      });
    }, TICK_INTERVAL_MS);

    return () => {
      clearInterval(timer);
    };
  }, [playbackState, playbackRate, durationSec]);

  // Emit snapshot updates
  useEffect(() => {
    onSnapshotChangeRef.current?.({
      state: playbackState,
      currentTimeSec,
      durationSec,
      playbackRate,
      muted,
      episodeId: source.episodeId,
      errorCode,
      streamVerified,
      contentLength,
    });
  }, [
    playbackState,
    currentTimeSec,
    durationSec,
    playbackRate,
    muted,
    source.episodeId,
    errorCode,
    streamVerified,
    contentLength,
  ]);

  const handleTogglePlay = useCallback(() => {
    if (playbackState === "error") {
      return;
    }
    if (playbackState === "playing") {
      setPlaybackState("paused");
      return;
    }
    if (playbackState === "ended") {
      setCurrentTimeSec(0);
      setSeekTargetSec(0);
    }
    setPlaybackState("playing");
  }, [playbackState]);

  const handleSeekBy = useCallback(
    (deltaSec: number) => {
      if (playbackState === "error") {
        return;
      }
      setCurrentTimeSec((prev) => {
        const next = clampSeekPosition(prev + deltaSec, durationSec);
        setSeekTargetSec(next);
        onProgressRef.current?.(next, durationSec);
        if (playbackState === "ended" && next < durationSec) {
          setPlaybackState("paused");
        }
        return next;
      });
    },
    [durationSec, playbackState],
  );

  const handleCycleRate = useCallback(() => {
    setPlaybackRate((prev) => nextPlaybackRate(prev));
  }, []);

  const handleToggleMute = useCallback(() => {
    setMuted((prev) => !prev);
  }, []);

  const progressRatio =
    durationSec > 0 ? Math.min(1, Math.max(0, currentTimeSec / durationSec)) : 0;

  const badgeLabel =
    playbackState === "error"
      ? errorCode ?? "播放异常"
      : source.policy === "private"
        ? streamVerified
          ? "VIP 私密流 · 已鉴权"
          : "VIP 私密流"
        : streamVerified
          ? "HD · 流媒体已就绪"
          : "HD · 公开流";

  const playButtonLabel =
    playbackState === "playing"
      ? "暂停"
      : playbackState === "ended"
        ? "重播"
        : "播放";

  return (
    <View
      key={`${source.policy}:${String(source.sessionEpoch ?? 0)}:${source.episodeId}`}
      style={styles.container}
      testID={testID}
    >
      {/* Background hardware-accelerated native video surface */}
      {playbackState !== "error" ? (
        <NativeVideoSurface
          authToken={source.policy === "private" ? source.authToken : undefined}
          muted={muted}
          paused={playbackState !== "playing"}
          playbackRate={playbackRate}
          policy={source.policy}
          preloadUri={preloadUri}
          seekToSec={seekTargetSec}
          sessionEpoch={source.sessionEpoch ?? 0}
          sourceUri={source.url}
          testID={testID ? `${testID}-native-surface` : undefined}
        />
      ) : null}

      {/* Top status bar */}
      <View style={styles.topBar}>
        <Text numberOfLines={1} style={styles.titleText}>
          {source.title ?? source.episodeId}
        </Text>
        <View
          style={[
            styles.badge,
            source.policy === "private" ? styles.badgePrivate : styles.badgePublic,
            playbackState === "error" ? styles.badgeError : null,
          ]}
          testID={testID ? `${testID}-badge` : undefined}
        >
          <Text style={styles.badgeText}>{badgeLabel}</Text>
        </View>
      </View>

      {/* Center theater stage */}
      <View style={styles.stageCenter}>
        {playbackState === "error" ? (
          <View style={styles.errorBox} testID={testID ? `${testID}-error` : undefined}>
            <Text style={styles.errorCodeText}>{errorCode}</Text>
            <Text style={styles.errorMessageText}>
              {errorMessage ?? "当前视频暂不可播放"}
            </Text>
          </View>
        ) : (
          <Pressable
            accessibilityRole="button"
            onPress={handleTogglePlay}
            style={styles.heroPlayButton}
            testID={testID ? `${testID}-play-toggle` : undefined}
          >
            <Text style={styles.heroPlayLabel}>{playButtonLabel}</Text>
            <Text style={styles.stageSubLabel}>
              {playbackState === "loading"
                ? "正在校验视频流..."
                : `${playbackRate.toFixed(2).replace(/\.00$/, ".0")}x · ${muted ? "静音" : "有声"}`}
            </Text>
          </Pressable>
        )}
      </View>

      {/* Bottom progress & controls */}
      <View style={styles.controlsArea}>
        <View style={styles.progressRow}>
          <Text style={styles.timeText}>{formatTimestamp(currentTimeSec)}</Text>
          <View
            style={styles.progressTrack}
            testID={testID ? `${testID}-progress` : undefined}
          >
            <View
              style={[
                styles.progressFill,
                { width: `${Math.round(progressRatio * 100)}%` },
              ]}
            />
          </View>
          <Text style={styles.timeText}>{formatTimestamp(durationSec)}</Text>
        </View>

        <View style={styles.buttonRow}>
          <Pressable
            disabled={!onPrevEpisode}
            onPress={onPrevEpisode}
            style={[styles.ctrlBtn, !onPrevEpisode ? styles.ctrlBtnDisabled : null]}
            testID={testID ? `${testID}-prev` : undefined}
          >
            <Text style={styles.ctrlBtnText}>上一集</Text>
          </Pressable>

          <Pressable
            onPress={() => handleSeekBy(-10)}
            style={styles.ctrlBtn}
            testID={testID ? `${testID}-seek-back` : undefined}
          >
            <Text style={styles.ctrlBtnText}>-10s</Text>
          </Pressable>

          <Pressable
            onPress={() => handleSeekBy(10)}
            style={styles.ctrlBtn}
            testID={testID ? `${testID}-seek-forward` : undefined}
          >
            <Text style={styles.ctrlBtnText}>+10s</Text>
          </Pressable>

          <Pressable
            onPress={handleCycleRate}
            style={styles.ctrlBtn}
            testID={testID ? `${testID}-rate` : undefined}
          >
            <Text style={styles.ctrlBtnText}>
              {playbackRate.toFixed(2).replace(/\.00$/, ".0")}x
            </Text>
          </Pressable>

          <Pressable
            onPress={handleToggleMute}
            style={styles.ctrlBtn}
            testID={testID ? `${testID}-mute` : undefined}
          >
            <Text style={styles.ctrlBtnText}>{muted ? "静音" : "有声"}</Text>
          </Pressable>

          <Pressable
            disabled={!onNextEpisode}
            onPress={onNextEpisode}
            style={[styles.ctrlBtn, !onNextEpisode ? styles.ctrlBtnDisabled : null]}
            testID={testID ? `${testID}-next` : undefined}
          >
            <Text style={styles.ctrlBtnText}>下一集</Text>
          </Pressable>
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    width: "100%",
    aspectRatio: 16 / 9,
    backgroundColor: "#0B0E14",
    borderRadius: 12,
    borderWidth: 1,
    borderColor: "#1F2937",
    justifyContent: "space-between",
    padding: 12,
    overflow: "hidden",
  },
  topBar: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
    backgroundColor: "rgba(11, 14, 20, 0.52)",
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 8,
  },
  titleText: {
    color: "#F9FAFB",
    fontSize: 14,
    fontWeight: "600",
    flex: 1,
  },
  badge: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 999,
  },
  badgePublic: {
    backgroundColor: "#1E3A5F",
  },
  badgePrivate: {
    backgroundColor: "#4A3516",
  },
  badgeError: {
    backgroundColor: "#7F1D1D",
  },
  badgeText: {
    color: "#FDE68A",
    fontSize: 11,
    fontWeight: "600",
  },
  stageCenter: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  heroPlayButton: {
    paddingHorizontal: 22,
    paddingVertical: 10,
    borderRadius: 24,
    backgroundColor: "rgba(255, 255, 255, 0.12)",
    borderWidth: 1,
    borderColor: "rgba(255, 255, 255, 0.24)",
    alignItems: "center",
  },
  heroPlayLabel: {
    color: "#FFFFFF",
    fontSize: 16,
    fontWeight: "700",
  },
  stageSubLabel: {
    color: "#D1D5DB",
    fontSize: 11,
    marginTop: 2,
  },
  errorBox: {
    alignItems: "center",
    paddingHorizontal: 16,
  },
  errorCodeText: {
    color: "#FCA5A5",
    fontSize: 12,
    fontWeight: "700",
    marginBottom: 4,
  },
  errorMessageText: {
    color: "#F3F4F6",
    fontSize: 12,
    textAlign: "center",
  },
  controlsArea: {
    gap: 8,
    backgroundColor: "rgba(11, 14, 20, 0.58)",
    paddingHorizontal: 8,
    paddingVertical: 6,
    borderRadius: 8,
  },
  progressRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  timeText: {
    color: "#D1D5DB",
    fontSize: 11,
    fontVariant: ["tabular-nums"],
  },
  progressTrack: {
    flex: 1,
    height: 4,
    borderRadius: 2,
    backgroundColor: "#374151",
    overflow: "hidden",
  },
  progressFill: {
    height: "100%",
    backgroundColor: "#F59E0B",
  },
  buttonRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 4,
  },
  ctrlBtn: {
    paddingHorizontal: 8,
    paddingVertical: 5,
    borderRadius: 6,
    backgroundColor: "#1F2937",
  },
  ctrlBtnDisabled: {
    opacity: 0.4,
  },
  ctrlBtnText: {
    color: "#F9FAFB",
    fontSize: 11,
    fontWeight: "600",
  },
});
