#import "FoundationVideoViewManager.h"
#import <CoreMedia/CoreMedia.h>
#import <QuartzCore/QuartzCore.h>
#import <cmath>

static NSString *const kFSVSurfaceAuthHeader = @"Authorization";
static NSString *const kFSVSurfaceTokenHeader = @"X-Foundation-Video-Token";
static NSString *const kFSVSurfaceAssetHTTPHeaderFieldsKey = @"AVURLAssetHTTPHeaderFieldsKey";

static NSString *_Nullable FSVNormalizeToken(NSString *_Nullable rawToken) {
  if (rawToken == nil) {
    return nil;
  }
  NSString *trimmed =
      [rawToken stringByTrimmingCharactersInSet:[NSCharacterSet whitespaceAndNewlineCharacterSet]];
  if (trimmed.length == 0) {
    return nil;
  }
  if (trimmed.length >= 7 &&
      [[trimmed substringToIndex:7].lowercaseString isEqualToString:@"bearer "]) {
    NSString *stripped = [[trimmed substringFromIndex:7]
        stringByTrimmingCharactersInSet:[NSCharacterSet whitespaceAndNewlineCharacterSet]];
    return stripped.length > 0 ? stripped : nil;
  }
  return trimmed;
}

@interface FSVVideoSurfaceView ()

@property (nonatomic, strong, readwrite) AVPlayer *player;
@property (nonatomic, strong, readwrite) AVPlayerLayer *playerLayer;
@property (nonatomic, copy, readwrite) NSDictionary<NSString *, NSString *> *activeRequestHeaders;
@property (nonatomic, copy, readwrite, nullable) NSURL *activeURL;
@property (nonatomic, copy, readwrite, nullable) NSURL *preloadedURL;
@property (nonatomic, strong, nullable) AVURLAsset *preloadedAsset;
@property (nonatomic, assign) BOOL hasSessionEpoch;
@property (nonatomic, assign) BOOL sourceDirty;
@property (nonatomic, strong, nullable) id<NSObject> endObserver;

@end

@implementation FSVVideoSurfaceView

- (instancetype)initWithFrame:(CGRect)frame {
  self = [super initWithFrame:frame];
  if (self != nil) {
    _policy = @"public";
    _sessionEpoch = 0;
    _hasSessionEpoch = NO;
    _paused = NO;
    _muted = NO;
    _playbackRate = 1.0f;
    _seekToSec = -1.0;
    _sourceDirty = NO;
    _activeRequestHeaders = @{};
    _activeURL = nil;

    _player = [[AVPlayer alloc] init];
    _player.actionAtItemEnd = AVPlayerActionAtItemEndNone;

    _playerLayer = [AVPlayerLayer playerLayerWithPlayer:_player];
    _playerLayer.videoGravity = AVLayerVideoGravityResizeAspect;

#if TARGET_OS_IPHONE
    _playerLayer.frame = self.bounds;
    [self.layer addSublayer:_playerLayer];
#else
    self.wantsLayer = YES;
    _playerLayer.frame = self.bounds;
    [self.layer addSublayer:_playerLayer];
#endif
  }
  return self;
}

- (void)dealloc {
  [self removeEndObserver];
  [_player pause];
  [_player replaceCurrentItemWithPlayerItem:nil];
}

#if TARGET_OS_IPHONE
- (void)layoutSubviews {
  [super layoutSubviews];
  self.playerLayer.frame = self.bounds;
}
#else
- (void)layout {
  [super layout];
  self.playerLayer.frame = self.bounds;
}
#endif

- (void)setSourceUri:(nullable NSString *)sourceUri {
  NSString *trimmed =
      [sourceUri stringByTrimmingCharactersInSet:[NSCharacterSet whitespaceAndNewlineCharacterSet]];
  NSString *normalized = (trimmed.length > 0) ? trimmed : nil;
  if ((normalized == nil && _sourceUri == nil) ||
      (normalized != nil && [normalized isEqualToString:_sourceUri])) {
    return;
  }
  _sourceUri = [normalized copy];
  _sourceDirty = YES;
  [self applyConfigurationIfNeeded];
}

- (void)setPreloadUri:(nullable NSString *)preloadUri {
  NSString *trimmed =
      [preloadUri stringByTrimmingCharactersInSet:[NSCharacterSet whitespaceAndNewlineCharacterSet]];
  NSString *normalized = (trimmed.length > 0) ? trimmed : nil;
  if ((normalized == nil && _preloadUri == nil) ||
      (normalized != nil && [normalized isEqualToString:_preloadUri])) {
    return;
  }
  _preloadUri = [normalized copy];
  [self triggerPreloadIfNeeded];
}

- (void)setPolicy:(nullable NSString *)policy {
  NSString *normalized = [policy isEqualToString:@"private"] ? @"private" : @"public";
  if ([normalized isEqualToString:_policy]) {
    return;
  }
  _policy = [normalized copy];
  _sourceDirty = YES;
  [self applyConfigurationIfNeeded];
}

- (void)setAuthToken:(nullable NSString *)authToken {
  NSString *normalized = FSVNormalizeToken(authToken);
  if ((normalized == nil && _authToken == nil) ||
      (normalized != nil && [normalized isEqualToString:_authToken])) {
    return;
  }
  _authToken = [normalized copy];
  _sourceDirty = YES;
  [self applyConfigurationIfNeeded];
}

- (void)setSessionEpoch:(NSInteger)sessionEpoch {
  if (_hasSessionEpoch && _sessionEpoch != sessionEpoch) {
    // Auto-reset immediately when sessionEpoch changes so zero residual private frames leak.
    [self resetPlayerAndHeaders];
    _seekToSec = -1.0;
    _sourceDirty = YES;
  }
  _sessionEpoch = sessionEpoch;
  _hasSessionEpoch = YES;
  [self applyConfigurationIfNeeded];
}

- (void)setPaused:(BOOL)paused {
  _paused = paused;
  if (self.activeURL == nil) {
    return;
  }
  if (paused) {
    [self.player pause];
  } else {
    [self.player play];
    self.player.rate = self.playbackRate;
  }
}

- (void)setMuted:(BOOL)muted {
  _muted = muted;
  self.player.muted = muted;
}

- (void)setPlaybackRate:(float)playbackRate {
  if (!std::isfinite(playbackRate) || playbackRate <= 0.0f) {
    return;
  }
  _playbackRate = playbackRate;
  if (!self.paused && self.activeURL != nil) {
    self.player.rate = playbackRate;
  }
}

- (void)setSeekToSec:(double)seekToSec {
  _seekToSec = seekToSec;
  if (!std::isfinite(seekToSec) || seekToSec < 0.0 || self.activeURL == nil) {
    return;
  }
  CMTime target = CMTimeMakeWithSeconds(seekToSec, 600);
  [self.player seekToTime:target];
}

- (void)applyConfigurationIfNeeded {
  if (!self.sourceDirty) {
    return;
  }
  self.sourceDirty = NO;

  if (self.sourceUri.length == 0) {
    [self resetPlayerAndHeaders];
    return;
  }

  BOOL isPrivate = [self.policy isEqualToString:@"private"];
  NSDictionary<NSString *, NSString *> *headers = @{};
  if (isPrivate) {
    NSString *rawToken = FSVNormalizeToken(self.authToken);
    if (rawToken == nil) {
      [self resetPlayerAndHeaders];
      return;
    }
    headers = @{
      kFSVSurfaceAuthHeader: [NSString stringWithFormat:@"Bearer %@", rawToken],
      kFSVSurfaceTokenHeader: rawToken,
    };
  }

  NSURL *url = [NSURL URLWithString:self.sourceUri];
  if (url == nil) {
    [self resetPlayerAndHeaders];
    return;
  }

  [self removeEndObserver];
  NSDictionary<NSString *, id> *assetOptions =
      headers.count > 0 ? @{kFSVSurfaceAssetHTTPHeaderFieldsKey: headers} : nil;
  AVURLAsset *asset = [AVURLAsset URLAssetWithURL:url options:assetOptions];
  AVPlayerItem *item = [AVPlayerItem playerItemWithAsset:asset];

  [self.player pause];
  [self.player replaceCurrentItemWithPlayerItem:item];
  self.player.muted = self.muted;
  self.activeURL = url;
  self.activeRequestHeaders = headers;

  __weak FSVVideoSurfaceView *weakSelf = self;
  self.endObserver = [[NSNotificationCenter defaultCenter]
      addObserverForName:AVPlayerItemDidPlayToEndTimeNotification
                  object:item
                   queue:[NSOperationQueue mainQueue]
              usingBlock:^(__unused NSNotification *note) {
                FSVVideoSurfaceView *strongSelf = weakSelf;
                if (strongSelf == nil || strongSelf.paused) {
                  return;
                }
                [strongSelf.player seekToTime:kCMTimeZero];
                [strongSelf.player play];
                strongSelf.player.rate = strongSelf.playbackRate;
              }];

  if (std::isfinite(self.seekToSec) && self.seekToSec >= 0.0) {
    CMTime target = CMTimeMakeWithSeconds(self.seekToSec, 600);
    [self.player seekToTime:target];
  }

  if (!self.paused) {
    [self.player play];
    self.player.rate = self.playbackRate;
  }
}

- (void)triggerPreloadIfNeeded {
  [self.preloadedAsset cancelLoading];
  self.preloadedAsset = nil;
  self.preloadedURL = nil;

  if (self.preloadUri.length == 0 || [self.preloadUri isEqualToString:self.sourceUri]) {
    return;
  }
  BOOL isPrivate = [self.policy isEqualToString:@"private"];
  NSDictionary<NSString *, NSString *> *headers = @{};
  if (isPrivate) {
    NSString *rawToken = FSVNormalizeToken(self.authToken);
    if (rawToken == nil) {
      return;
    }
    headers = @{
      kFSVSurfaceAuthHeader: [NSString stringWithFormat:@"Bearer %@", rawToken],
      kFSVSurfaceTokenHeader: rawToken,
    };
  }
  NSURL *url = [NSURL URLWithString:self.preloadUri];
  if (url == nil) {
    return;
  }
  NSDictionary<NSString *, id> *assetOptions =
      headers.count > 0 ? @{kFSVSurfaceAssetHTTPHeaderFieldsKey: headers} : nil;
  AVURLAsset *asset = [AVURLAsset URLAssetWithURL:url options:assetOptions];
  self.preloadedAsset = asset;
  self.preloadedURL = url;
  [asset loadValuesAsynchronouslyForKeys:@[@"playable", @"duration"] completionHandler:nil];
}

- (void)resetPlayerAndHeaders {
  [self removeEndObserver];
  [self.preloadedAsset cancelLoading];
  self.preloadedAsset = nil;
  self.preloadedURL = nil;
  [self.player pause];
  [self.player replaceCurrentItemWithPlayerItem:nil];
  self.activeURL = nil;
  self.activeRequestHeaders = @{};
}

- (void)removeEndObserver {
  if (self.endObserver != nil) {
    [[NSNotificationCenter defaultCenter] removeObserver:self.endObserver];
    self.endObserver = nil;
  }
}

@end

@implementation FSVVideoViewManager

#if __has_include(<React/RCTViewManager.h>)
RCT_EXPORT_MODULE(FoundationVideoView)
RCT_EXPORT_VIEW_PROPERTY(sourceUri, NSString)
RCT_EXPORT_VIEW_PROPERTY(preloadUri, NSString)
RCT_EXPORT_VIEW_PROPERTY(policy, NSString)
RCT_EXPORT_VIEW_PROPERTY(authToken, NSString)
RCT_EXPORT_VIEW_PROPERTY(sessionEpoch, NSInteger)
RCT_EXPORT_VIEW_PROPERTY(paused, BOOL)
RCT_EXPORT_VIEW_PROPERTY(muted, BOOL)
RCT_EXPORT_VIEW_PROPERTY(playbackRate, float)
RCT_EXPORT_VIEW_PROPERTY(seekToSec, double)
#endif

+ (NSString *)moduleName {
  return @"FoundationVideoView";
}

- (FSVVideoSurfaceView *)view {
  return [[FSVVideoSurfaceView alloc] initWithFrame:CGRectZero];
}

@end
