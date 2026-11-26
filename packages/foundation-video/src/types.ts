export type VideoSourcePolicy = "public" | "private";

export type VideoPlaybackState =
  | "idle"
  | "loading"
  | "playing"
  | "paused"
  | "buffering"
  | "ended"
  | "error";

export type VideoPlaybackRate = 0.75 | 1.0 | 1.25 | 1.5 | 2.0;

export const VIDEO_PLAYBACK_RATES: readonly VideoPlaybackRate[] = [
  0.75, 1.0, 1.25, 1.5, 2.0,
] as const;

export interface VideoSource {
  readonly url: string;
  readonly policy: VideoSourcePolicy;
  readonly episodeId: string;
  readonly title?: string | undefined;
  readonly durationSec?: number | undefined;
  readonly authToken?: string | undefined;
  readonly sessionEpoch?: number | undefined;
}

export interface VideoPlaybackSnapshot {
  readonly state: VideoPlaybackState;
  readonly currentTimeSec: number;
  readonly durationSec: number;
  readonly playbackRate: VideoPlaybackRate;
  readonly muted: boolean;
  readonly episodeId: string;
  readonly errorCode?: string | undefined;
  readonly streamVerified?: boolean | undefined;
  readonly contentLength?: number | undefined;
}

export type VideoErrorCode =
  | "E_VIDEO_AUTH_REQUIRED"
  | "E_VIDEO_INVALID_URL"
  | "E_VIDEO_UNAUTHORIZED"
  | "E_VIDEO_VIP_REQUIRED"
  | "E_VIDEO_STREAM_UNAVAILABLE";

export interface VideoValidationSuccess {
  readonly ok: true;
}

export interface VideoValidationFailure {
  readonly ok: false;
  readonly code: VideoErrorCode;
  readonly message: string;
}

export type VideoValidationResult =
  | VideoValidationSuccess
  | VideoValidationFailure;
