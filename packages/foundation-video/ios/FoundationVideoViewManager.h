#import <AVFoundation/AVFoundation.h>
#import <Foundation/Foundation.h>
#import <TargetConditionals.h>

#if TARGET_OS_IPHONE
#import <UIKit/UIKit.h>
typedef UIView FSVVideoBaseView;
#else
#import <AppKit/AppKit.h>
typedef NSView FSVVideoBaseView;
#endif

#if __has_include(<React/RCTViewManager.h>)
#import <React/RCTViewManager.h>
typedef RCTViewManager FSVVideoViewManagerBase;
#else
typedef NSObject FSVVideoViewManagerBase;
#endif

NS_ASSUME_NONNULL_BEGIN

/**
 * Native hardware-accelerated video surface backed by AVURLAsset + AVPlayer + AVPlayerLayer.
 *
 * Security & session isolation:
 * - Attaches Authorization and X-Foundation-Video-Token via AVURLAssetHTTPHeaderFieldsKey
 *   ONLY when policy is "private" and authToken is non-empty.
 * - Changing sessionEpoch immediately pauses, detaches AVPlayerItem, and purges active headers
 *   so zero residual private frames leak across account switches.
 */
@interface FSVVideoSurfaceView : FSVVideoBaseView

@property (nonatomic, copy, nullable) NSString *sourceUri;
@property (nonatomic, copy, nullable) NSString *preloadUri;
@property (nonatomic, copy, nullable) NSString *policy;
@property (nonatomic, copy, nullable) NSString *authToken;
@property (nonatomic, assign) NSInteger sessionEpoch;
@property (nonatomic, assign) BOOL paused;
@property (nonatomic, assign) BOOL muted;
@property (nonatomic, assign) float playbackRate;
@property (nonatomic, assign) double seekToSec;

@property (nonatomic, strong, readonly) AVPlayer *player;
@property (nonatomic, strong, readonly) AVPlayerLayer *playerLayer;
@property (nonatomic, copy, readonly) NSDictionary<NSString *, NSString *> *activeRequestHeaders;
@property (nonatomic, copy, readonly, nullable) NSURL *activeURL;
@property (nonatomic, copy, readonly, nullable) NSURL *preloadedURL;

- (void)applyConfigurationIfNeeded;
- (void)resetPlayerAndHeaders;

@end

/**
 * React Native ViewManager exporting `FoundationVideoView` on iOS/macOS.
 */
@interface FSVVideoViewManager : FSVVideoViewManagerBase

+ (NSString *)moduleName;
- (FSVVideoSurfaceView *)view;

@end

NS_ASSUME_NONNULL_END
