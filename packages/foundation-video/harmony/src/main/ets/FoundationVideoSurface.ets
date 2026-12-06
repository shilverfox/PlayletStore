import { media } from '@kit.MediaKit';
import {
  FoundationVideoBridge,
  type VideoPlaybackRate,
  type VideoSourcePolicy,
} from './FoundationVideoBridge';

/**
 * HarmonyOS ArkTS native hardware video surface (`FoundationVideoSurface`).
 * Combines XComponent (`surfaceId`) with `FoundationVideoBridge` (`media.AVPlayer`),
 * and immediately revokes & resets the AVPlayer on `sessionEpoch` transitions
 * so zero residual private frames leak across account switches.
 */
@Component
export struct FoundationVideoSurface {
  @Prop @Watch('onSourceConfigChange') sourceUri: string = '';
  @Prop @Watch('onPreloadUriChange') preloadUri: string = '';
  @Prop @Watch('onSourceConfigChange') policy: VideoSourcePolicy = 'public';
  @Prop @Watch('onSourceConfigChange') authToken: string = '';
  @Prop @Watch('onSessionEpochChange') sessionEpoch: number = 0;
  @Prop @Watch('onPausedChange') paused: boolean = false;
  @Prop @Watch('onMutedChange') muted: boolean = false;
  @Prop @Watch('onPlaybackRateChange') playbackRate: VideoPlaybackRate = 1.0;
  @Prop @Watch('onSeekToSecChange') seekToSec: number = -1;

  private readonly xComponentController: XComponentController = new XComponentController();
  private readonly bridge: FoundationVideoBridge = new FoundationVideoBridge();
  private avPlayer: media.AVPlayer | null = null;
  private surfaceId: string = '';
  private lastSessionEpoch: number = 0;
  private preloadedUri: string = '';

  async aboutToAppear(): Promise<void> {
    this.lastSessionEpoch = this.sessionEpoch;
    this.avPlayer = await media.createAVPlayer();
    await this.bridge.attachPlayer(this.avPlayer);
    this.bridge.setMuted(this.muted);
    this.bridge.setPlaybackRate(this.playbackRate);
  }

  async aboutToDisappear(): Promise<void> {
    await this.bridge.revokeSession(Number.MAX_SAFE_INTEGER);
    if (this.avPlayer) {
      await this.avPlayer.release();
      this.avPlayer = null;
    }
  }

  private async bindSurfaceAndPrepare(): Promise<void> {
    if (!this.surfaceId || !this.sourceUri) {
      return;
    }
    if (this.avPlayer) {
      this.avPlayer.surfaceId = this.surfaceId;
      this.avPlayer.loop = true;
    }
    const prepared = await this.bridge.prepare(
      this.sourceUri,
      this.policy,
      this.policy === 'private' ? this.authToken : undefined,
      this.sessionEpoch,
    );
    if (!prepared) {
      return;
    }
    this.bridge.setMuted(this.muted);
    this.bridge.setPlaybackRate(this.playbackRate);
    if (this.seekToSec >= 0) {
      this.bridge.seekTo(Math.floor(this.seekToSec * 1000));
    }
    if (!this.paused) {
      await this.bridge.play();
    }
  }

  private onSessionEpochChange(): void {
    const previousEpoch = this.lastSessionEpoch;
    this.lastSessionEpoch = this.sessionEpoch;
    this.preloadedUri = '';
    // Immediately revoke previous session epoch & reset AVPlayer before preparing new source.
    void this.bridge.revokeSession(previousEpoch).then(() => this.bindSurfaceAndPrepare());
  }

  private onPreloadUriChange(): void {
    const trimmed = this.preloadUri.trim();
    if (!trimmed || trimmed === this.sourceUri) {
      this.preloadedUri = '';
      return;
    }
    if (this.policy === 'private' && !this.authToken.trim()) {
      this.preloadedUri = '';
      return;
    }
    this.preloadedUri = trimmed;
  }

  private onSourceConfigChange(): void {
    void this.bindSurfaceAndPrepare();
  }

  private onPausedChange(): void {
    if (this.paused) {
      void this.bridge.pause();
    } else {
      void this.bridge.play();
    }
  }

  private onMutedChange(): void {
    this.bridge.setMuted(this.muted);
  }

  private onPlaybackRateChange(): void {
    this.bridge.setPlaybackRate(this.playbackRate);
  }

  private onSeekToSecChange(): void {
    if (this.seekToSec >= 0) {
      this.bridge.seekTo(Math.floor(this.seekToSec * 1000));
    }
  }

  build() {
    Stack() {
      XComponent({
        id: 'foundation-video-surface',
        type: XComponentType.SURFACE,
        controller: this.xComponentController,
      })
        .width('100%')
        .height('100%')
        .onLoad(() => {
          this.surfaceId = this.xComponentController.getXComponentSurfaceId();
          void this.bindSurfaceAndPrepare();
        })
        .onDestroy(() => {
          this.surfaceId = '';
          void this.bridge.revokeSession(this.sessionEpoch);
        })
    }
    .width('100%')
    .height('100%')
    .backgroundColor('#000000')
  }
}
