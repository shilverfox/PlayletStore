import { media } from '@kit.MediaKit';

export type VideoSourcePolicy = 'public' | 'private';

export type VideoPlaybackState =
  | 'idle'
  | 'loading'
  | 'playing'
  | 'paused'
  | 'buffering'
  | 'ended'
  | 'error';

export type VideoPlaybackRate = 0.75 | 1.0 | 1.25 | 1.5 | 2.0;

export interface VideoPlaybackSnapshot {
  state: VideoPlaybackState;
  url: string | null;
  policy: VideoSourcePolicy;
  sessionEpoch: number;
  positionMs: number;
  playbackRate: VideoPlaybackRate;
  muted: boolean;
  errorCode?: string;
}

const HEADER_AUTHORIZATION = 'Authorization';
const HEADER_VIDEO_TOKEN = 'X-Foundation-Video-Token';

function mapRateToHarmonySpeed(rate: VideoPlaybackRate): media.PlaybackSpeed {
  switch (rate) {
    case 0.75:
      return media.PlaybackSpeed.SPEED_FORWARD_0_75_X;
    case 1.25:
      return media.PlaybackSpeed.SPEED_FORWARD_1_25_X;
    case 1.5:
      return media.PlaybackSpeed.SPEED_FORWARD_1_50_X;
    case 2.0:
      return media.PlaybackSpeed.SPEED_FORWARD_2_00_X;
    case 1.0:
    default:
      return media.PlaybackSpeed.SPEED_FORWARD_1_00_X;
  }
}

function extractRawToken(authToken?: string): string {
  if (!authToken) {
    return '';
  }
  const trimmed = authToken.trim();
  if (!trimmed) {
    return '';
  }
  if (trimmed.toLowerCase().startsWith('bearer ')) {
    return trimmed.slice('bearer '.length).trim();
  }
  return trimmed;
}

/**
 * HarmonyOS @kit.MediaKit AVPlayer-compatible session-aware video bridge.
 * Injects Authorization and X-Foundation-Video-Token headers ONLY for private sources,
 * and immediately resets AVPlayer and purges private headers on revokeSession().
 */
export class FoundationVideoBridge {
  private avPlayer: media.AVPlayer | null = null;
  private state: VideoPlaybackState = 'idle';
  private activeUrl: string | null = null;
  private activePolicy: VideoSourcePolicy = 'public';
  private activeEpoch: number = 0;
  private positionMs: number = 0;
  private playbackRate: VideoPlaybackRate = 1.0;
  private muted: boolean = false;
  private errorCode?: string;
  private activeHeaders: Record<string, string> = {};

  async attachPlayer(player?: media.AVPlayer): Promise<void> {
    this.avPlayer = player ?? (await media.createAVPlayer());
  }

  async prepare(
    url: string,
    policy: VideoSourcePolicy,
    authToken?: string,
    sessionEpoch: number = 0,
  ): Promise<boolean> {
    const trimmedUrl = url.trim();
    if (!trimmedUrl) {
      await this.clearActiveSource();
      this.state = 'error';
      this.errorCode = 'E_VIDEO_INVALID_URL';
      return false;
    }

    const headers: Record<string, string> = {};
    if (policy === 'private') {
      const rawToken = extractRawToken(authToken);
      if (!rawToken || !Number.isInteger(sessionEpoch) || sessionEpoch <= 0) {
        await this.clearActiveSource();
        this.state = 'error';
        this.errorCode = 'E_VIDEO_AUTH_REQUIRED';
        return false;
      }
      headers[HEADER_AUTHORIZATION] = `Bearer ${rawToken}`;
      headers[HEADER_VIDEO_TOKEN] = rawToken;
    }

    this.activeUrl = trimmedUrl;
    this.activePolicy = policy;
    this.activeEpoch = policy === 'private' ? sessionEpoch : 0;
    this.activeHeaders = headers;
    this.positionMs = 0;
    this.errorCode = undefined;
    this.state = 'loading';

    if (this.avPlayer) {
      await this.avPlayer.reset();
      if (policy === 'private') {
        const mediaSource = media.createMediaSourceWithUrl(trimmedUrl, headers);
        await this.avPlayer.setMediaSource(mediaSource, {
          preferredWidth: 1280,
          preferredHeight: 720,
          preferredBufferDuration: 10,
          preferredHdr: false,
        });
      } else {
        this.avPlayer.url = trimmedUrl;
      }
      await this.avPlayer.prepare();
    }

    this.state = 'paused';
    return true;
  }

  async play(): Promise<boolean> {
    if (!this.activeUrl || this.state === 'error') {
      return false;
    }
    this.state = 'playing';
    if (this.avPlayer) {
      await this.avPlayer.play();
      this.avPlayer.setSpeed(mapRateToHarmonySpeed(this.playbackRate));
    }
    return true;
  }

  async pause(): Promise<boolean> {
    if (!this.activeUrl || this.state === 'error') {
      return false;
    }
    this.state = 'paused';
    if (this.avPlayer) {
      await this.avPlayer.pause();
    }
    return true;
  }

  seekTo(ms: number): number {
    const clamped = ms < 0 ? 0 : Math.floor(ms);
    this.positionMs = clamped;
    if (this.avPlayer) {
      this.avPlayer.seek(clamped, media.SeekMode.SEEK_CLOSEST);
    }
    return this.positionMs;
  }

  setPlaybackRate(rate: VideoPlaybackRate): boolean {
    if (rate !== 0.75 && rate !== 1.0 && rate !== 1.25 && rate !== 1.5 && rate !== 2.0) {
      return false;
    }
    this.playbackRate = rate;
    if (this.avPlayer) {
      this.avPlayer.setSpeed(mapRateToHarmonySpeed(rate));
    }
    return true;
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
    if (this.avPlayer) {
      this.avPlayer.setVolume(muted ? 0.0 : 1.0);
    }
  }

  async revokeSession(epoch: number): Promise<void> {
    if (this.activePolicy === 'private' && this.activeEpoch <= epoch) {
      await this.clearActiveSource();
      this.state = 'idle';
      this.errorCode = undefined;
    } else {
      delete this.activeHeaders[HEADER_AUTHORIZATION];
      delete this.activeHeaders[HEADER_VIDEO_TOKEN];
    }
  }

  getActiveHeaders(): Record<string, string> {
    return { ...this.activeHeaders };
  }

  getSnapshot(): VideoPlaybackSnapshot {
    return {
      state: this.state,
      url: this.activeUrl,
      policy: this.activePolicy,
      sessionEpoch: this.activeEpoch,
      positionMs: this.positionMs,
      playbackRate: this.playbackRate,
      muted: this.muted,
      errorCode: this.errorCode,
    };
  }

  private async clearActiveSource(): Promise<void> {
    if (this.avPlayer) {
      await this.avPlayer.reset();
    }
    this.activeHeaders = {};
    this.activeUrl = null;
    this.activePolicy = 'public';
    this.activeEpoch = 0;
    this.positionMs = 0;
  }
}
