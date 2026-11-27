#import <Foundation/Foundation.h>
#import <TargetConditionals.h>

#if TARGET_OS_IPHONE
#import <Photos/Photos.h>
#import <UIKit/UIKit.h>
#endif

NS_ASSUME_NONNULL_BEGIN

FOUNDATION_EXPORT NSErrorDomain const FSHShareBridgeErrorDomain;

typedef NS_ERROR_ENUM(FSHShareBridgeErrorDomain, FSHShareBridgeErrorCode) {
  FSHShareErrorUnsafeUrl = 6001,
  FSHShareErrorPhotosPermissionDenied = 6002,
  FSHShareErrorCancelled = 6003,
  FSHShareErrorInvalidPayload = 6004,
};

typedef NS_ENUM(NSInteger, FSHShareChannel) {
  FSHShareChannelSystemSheet = 0,
  FSHShareChannelWechatSession = 1,
  FSHShareChannelWechatTimeline = 2,
  FSHShareChannelCopyLink = 3,
  FSHShareChannelSavePoster = 4,
};

typedef NS_ENUM(NSInteger, FSHPhotosPermissionStatus) {
  FSHPhotosPermissionStatusDenied = 0,
  FSHPhotosPermissionStatusGranted = 1,
};

@interface FSHSharePayload : NSObject

@property (nonatomic, copy, readonly) NSString *title;
@property (nonatomic, copy, readonly) NSString *text;
@property (nonatomic, copy, readonly, nullable) NSString *url;
@property (nonatomic, copy, readonly, nullable) NSString *deepLinkUri;
@property (nonatomic, copy, readonly, nullable) NSString *posterImageUri;
@property (nonatomic, readonly) FSHShareChannel channel;

- (instancetype)initWithTitle:(NSString *)title
                         text:(NSString *)text
                          url:(nullable NSString *)url
                  deepLinkUri:(nullable NSString *)deepLinkUri
               posterImageUri:(nullable NSString *)posterImageUri
                      channel:(FSHShareChannel)channel NS_DESIGNATED_INITIALIZER;

- (instancetype)init NS_UNAVAILABLE;

@end

@interface FSHShareResult : NSObject

@property (nonatomic, readonly, getter=isOk) BOOL ok;
@property (nonatomic, readonly) FSHShareChannel channel;
@property (nonatomic, readonly) BOOL completed;
@property (nonatomic, copy, readonly, nullable) NSString *errorCode;
@property (nonatomic, copy, readonly, nullable) NSString *message;

- (instancetype)initWithOk:(BOOL)ok
                   channel:(FSHShareChannel)channel
                 completed:(BOOL)completed
                 errorCode:(nullable NSString *)errorCode
                   message:(nullable NSString *)message NS_DESIGNATED_INITIALIZER;

- (instancetype)init NS_UNAVAILABLE;

@end

/**
 * iOS native share bridge for @foundation/share:
 * - System share via UIActivityViewController
 * - Clipboard copy via UIPasteboard
 * - Poster save guarded by PHPhotoLibrary authorization status
 * - Strict URL credential sanitization (strips sensitive query params and blocks javascript:/file://)
 */
@interface FSHShareBridge : NSObject

@property (nonatomic, copy, nullable) FSHPhotosPermissionStatus (^photosPermissionProvider)(void);
@property (nonatomic, copy, nullable) BOOL (^activityPresenter)(FSHSharePayload *sanitizedPayload,
                                                              BOOL *outCancelled);
@property (nonatomic, copy, nullable) void (^clipboardWriter)(NSString *text);
@property (nonatomic, copy, nullable) BOOL (^gallerySaver)(NSString *posterImageUri);

#if TARGET_OS_IPHONE
@property (nonatomic, weak, nullable) UIViewController *presentingViewController;
#endif

+ (nullable NSString *)sanitizeShareUrl:(nullable NSString *)rawUrl
                                  error:(NSError * _Nullable * _Nullable)error;

- (FSHPhotosPermissionStatus)checkPhotosPermission;

- (FSHShareResult *)shareWithPayload:(FSHSharePayload *)payload;

- (BOOL)copyToClipboard:(NSString *)text error:(NSError * _Nullable * _Nullable)error;

- (BOOL)savePosterToGallery:(NSString *)posterImageUri
                      error:(NSError * _Nullable * _Nullable)error;

@end

NS_ASSUME_NONNULL_END
