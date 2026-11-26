#import <AVFoundation/AVFoundation.h>
#import <Foundation/Foundation.h>

NS_ASSUME_NONNULL_BEGIN

FOUNDATION_EXPORT NSErrorDomain const FSVVideoBridgeErrorDomain;

typedef NS_ERROR_ENUM(FSVVideoBridgeErrorDomain, FSVVideoBridgeErrorCode) {
  FSVVideoErrorInvalidURL = 1001,
  FSVVideoErrorAuthRequired = 1002,
  FSVVideoErrorInvalidRate = 1003,
  FSVVideoErrorSessionRevoked = 1004,
};

typedef NS_ENUM(NSInteger, FSVVideoSourcePolicy) {
  FSVVideoSourcePolicyPublic = 0,
  FSVVideoSourcePolicyPrivate = 1,
};

typedef NS_ENUM(NSInteger, FSVVideoPlaybackState) {
  FSVVideoPlaybackStateIdle = 0,
  FSVVideoPlaybackStateLoading = 1,
  FSVVideoPlaybackStatePlaying = 2,
  FSVVideoPlaybackStatePaused = 3,
  FSVVideoPlaybackStateBuffering = 4,
  FSVVideoPlaybackStateEnded = 5,
  FSVVideoPlaybackStateError = 6,
};

@interface FSVVideoBridge : NSObject

@property (nonatomic, readonly) FSVVideoPlaybackState state;
@property (nonatomic, readonly) FSVVideoSourcePolicy activePolicy;
@property (nonatomic, readonly) NSInteger activeSessionEpoch;
@property (nonatomic, readonly) float playbackRate;
@property (nonatomic, readonly) double currentTimeSeconds;
@property (nonatomic, readonly) BOOL muted;
@property (nonatomic, copy, readonly, nullable) NSURL *activeURL;
@property (nonatomic, copy, readonly) NSDictionary<NSString *, NSString *> *activeRequestHeaders;
@property (nonatomic, strong, readonly, nullable) AVPlayer *player;

- (BOOL)prepareWithURL:(NSURL *)url
                policy:(FSVVideoSourcePolicy)policy
             authToken:(nullable NSString *)authToken
          sessionEpoch:(NSInteger)sessionEpoch
                 error:(NSError * _Nullable * _Nullable)error;

- (BOOL)play;
- (void)pause;
- (void)setPlaybackRate:(float)rate;
- (BOOL)seekToSeconds:(double)seconds;
- (void)setMuted:(BOOL)muted;
- (void)revokeSessionEpoch:(NSInteger)epoch;

@end

NS_ASSUME_NONNULL_END
