#import "FoundationVideoBridge.h"
#import <CoreMedia/CoreMedia.h>
#import <cmath>

NSErrorDomain const FSVVideoBridgeErrorDomain = @"org.foundation.video.FSVVideoBridgeErrorDomain";

static NSString *const kFSVAuthorizationHeader = @"Authorization";
static NSString *const kFSVVideoTokenHeader = @"X-Foundation-Video-Token";
static NSString *const kFSVAVURLAssetHTTPHeaderFieldsKey = @"AVURLAssetHTTPHeaderFieldsKey";

static NSString *_Nullable FSVExtractRawToken(NSString *_Nullable authToken) {
  if (authToken == nil) {
    return nil;
  }
  NSString *trimmed = [authToken stringByTrimmingCharactersInSet:[NSCharacterSet whitespaceAndNewlineCharacterSet]];
  if (trimmed.length == 0) {
    return nil;
  }
  if (trimmed.length >= 7 && [[trimmed substringToIndex:7].lowercaseString isEqualToString:@"bearer "]) {
    NSString *stripped = [[trimmed substringFromIndex:7]
        stringByTrimmingCharactersInSet:[NSCharacterSet whitespaceAndNewlineCharacterSet]];
    return stripped.length > 0 ? stripped : nil;
  }
  return trimmed;
}

static BOOL FSVIsSupportedPlaybackRate(float rate) {
  static const float kSupportedRates[] = {0.75f, 1.0f, 1.25f, 1.5f, 2.0f};
  for (size_t i = 0; i < sizeof(kSupportedRates) / sizeof(kSupportedRates[0]); ++i) {
    if (std::fabs(rate - kSupportedRates[i]) < 0.001f) {
      return YES;
    }
  }
  return NO;
}

@interface FSVVideoBridge ()

@property (nonatomic, readwrite) FSVVideoPlaybackState state;
@property (nonatomic, readwrite) FSVVideoSourcePolicy activePolicy;
@property (nonatomic, readwrite) NSInteger activeSessionEpoch;
@property (nonatomic, readwrite) float playbackRate;
@property (nonatomic, readwrite) double currentTimeSeconds;
@property (nonatomic, readwrite) BOOL muted;
@property (nonatomic, copy, readwrite, nullable) NSURL *activeURL;
@property (nonatomic, copy, readwrite) NSDictionary<NSString *, NSString *> *activeRequestHeaders;
@property (nonatomic, strong, readwrite, nullable) AVPlayer *player;

@end

@implementation FSVVideoBridge

- (instancetype)init {
  self = [super init];
  if (self != nil) {
    _state = FSVVideoPlaybackStateIdle;
    _activePolicy = FSVVideoSourcePolicyPublic;
    _activeSessionEpoch = 0;
    _playbackRate = 1.0f;
    _currentTimeSeconds = 0.0;
    _muted = NO;
    _activeURL = nil;
    _activeRequestHeaders = @{};
    _player = [[AVPlayer alloc] init];
  }
  return self;
}

- (BOOL)prepareWithURL:(NSURL *)url
                policy:(FSVVideoSourcePolicy)policy
             authToken:(nullable NSString *)authToken
          sessionEpoch:(NSInteger)sessionEpoch
                 error:(NSError * _Nullable * _Nullable)error {
  @synchronized(self) {
    if (url == nil || url.absoluteString.length == 0) {
      [self resetInternalStateLocked];
      self.state = FSVVideoPlaybackStateError;
      if (error != nil) {
        *error = [NSError errorWithDomain:FSVVideoBridgeErrorDomain
                                     code:FSVVideoErrorInvalidURL
                                 userInfo:@{
                                   NSLocalizedDescriptionKey: @"Video URL must be non-empty.",
                                   @"errorCode": @"E_VIDEO_INVALID_URL",
                                 }];
      }
      return NO;
    }

    NSDictionary<NSString *, NSString *> *headers = @{};
    if (policy == FSVVideoSourcePolicyPrivate) {
      NSString *rawToken = FSVExtractRawToken(authToken);
      if (rawToken == nil || sessionEpoch <= 0) {
        [self resetInternalStateLocked];
        self.state = FSVVideoPlaybackStateError;
        if (error != nil) {
          *error = [NSError errorWithDomain:FSVVideoBridgeErrorDomain
                                       code:FSVVideoErrorAuthRequired
                                   userInfo:@{
                                     NSLocalizedDescriptionKey:
                                         @"Private video sources require a non-empty authToken and positive sessionEpoch.",
                                     @"errorCode": @"E_VIDEO_AUTH_REQUIRED",
                                   }];
        }
        return NO;
      }
      headers = @{
        kFSVAuthorizationHeader: [NSString stringWithFormat:@"Bearer %@", rawToken],
        kFSVVideoTokenHeader: rawToken,
      };
    }

    NSDictionary<NSString *, id> *assetOptions =
        headers.count > 0 ? @{kFSVAVURLAssetHTTPHeaderFieldsKey: headers} : nil;
    AVURLAsset *asset = [AVURLAsset URLAssetWithURL:url options:assetOptions];
    AVPlayerItem *item = [AVPlayerItem playerItemWithAsset:asset];

    if (self.player == nil) {
      self.player = [AVPlayer playerWithPlayerItem:item];
    } else {
      [self.player pause];
      [self.player replaceCurrentItemWithPlayerItem:item];
    }
    self.player.muted = self.muted;

    self.activeURL = url;
    self.activePolicy = policy;
    self.activeSessionEpoch = (policy == FSVVideoSourcePolicyPrivate) ? sessionEpoch : 0;
    self.activeRequestHeaders = headers;
    self.currentTimeSeconds = 0.0;
    self.state = FSVVideoPlaybackStatePaused;
    return YES;
  }
}

- (BOOL)play {
  @synchronized(self) {
    if (self.activeURL == nil || self.state == FSVVideoPlaybackStateError) {
      return NO;
    }
    self.state = FSVVideoPlaybackStatePlaying;
    [self.player play];
    self.player.rate = self.playbackRate;
    return YES;
  }
}

- (void)pause {
  @synchronized(self) {
    if (self.activeURL == nil || self.state == FSVVideoPlaybackStateError) {
      return;
    }
    [self.player pause];
    self.state = FSVVideoPlaybackStatePaused;
  }
}

- (void)setPlaybackRate:(float)rate {
  @synchronized(self) {
    if (!FSVIsSupportedPlaybackRate(rate)) {
      return;
    }
    _playbackRate = rate;
    if (self.state == FSVVideoPlaybackStatePlaying) {
      self.player.rate = rate;
    }
  }
}

- (BOOL)seekToSeconds:(double)seconds {
  @synchronized(self) {
    if (self.activeURL == nil || self.state == FSVVideoPlaybackStateError) {
      return NO;
    }
    double clamped = (std::isfinite(seconds) && seconds > 0.0) ? seconds : 0.0;
    self.currentTimeSeconds = clamped;
    CMTime target = CMTimeMakeWithSeconds(clamped, 600);
    [self.player seekToTime:target];
    return YES;
  }
}

- (void)setMuted:(BOOL)muted {
  @synchronized(self) {
    _muted = muted;
    self.player.muted = muted;
  }
}

- (void)revokeSessionEpoch:(NSInteger)epoch {
  @synchronized(self) {
    if (self.activePolicy == FSVVideoSourcePolicyPrivate && self.activeSessionEpoch <= epoch) {
      [self resetInternalStateLocked];
      self.state = FSVVideoPlaybackStateIdle;
    } else if (self.activeRequestHeaders.count > 0) {
      self.activeRequestHeaders = @{};
    }
  }
}

- (void)resetInternalStateLocked {
  [self.player pause];
  [self.player replaceCurrentItemWithPlayerItem:nil];
  self.activeURL = nil;
  self.activePolicy = FSVVideoSourcePolicyPublic;
  self.activeSessionEpoch = 0;
  self.activeRequestHeaders = @{};
  self.currentTimeSeconds = 0.0;
}

@end
