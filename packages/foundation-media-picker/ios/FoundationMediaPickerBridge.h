#import <Foundation/Foundation.h>

#if TARGET_OS_IPHONE
#import <PhotosUI/PhotosUI.h>
#import <UIKit/UIKit.h>
#endif

NS_ASSUME_NONNULL_BEGIN

FOUNDATION_EXPORT NSErrorDomain const FMPMediaPickerErrorDomain;

typedef NS_ERROR_ENUM(FMPMediaPickerErrorDomain, FMPMediaPickerErrorCode) {
  FMPMediaPickerErrorPermissionDenied = 7201,
  FMPMediaPickerErrorUnsupportedMime = 7202,
  FMPMediaPickerErrorTooLarge = 7203,
  FMPMediaPickerErrorUploadAborted = 7204,
  FMPMediaPickerErrorAuthRequired = 7205,
  FMPMediaPickerErrorChunkFailed = 7206,
};

typedef NS_ENUM(NSInteger, FMPMediaPickSource) {
  FMPMediaPickSourceCamera = 0,
  FMPMediaPickSourcePhotos = 1,
};

typedef NS_ENUM(NSInteger, FMPMediaKind) {
  FMPMediaKindImage = 0,
  FMPMediaKindVideo = 1,
};

/**
 * iOS/macOS unified media picker & upload isolation bridge for @foundation/media-picker.
 *
 * - On iOS, integrates PHPickerViewController (photos) and UIImagePickerController (camera).
 * - Enforces permission gating (E_MEDIA_PERMISSION_DENIED), MIME allowlist
 *   (E_MEDIA_UNSUPPORTED_MIME), and maxBytes guard (E_MEDIA_TOO_LARGE).
 * - Atomically cancels active uploads and wipes resume state on cancelForUserSwitchEpoch:.
 */
#if TARGET_OS_IPHONE
@interface FMPMediaPickerBridge
    : NSObject <PHPickerViewControllerDelegate, UIImagePickerControllerDelegate, UINavigationControllerDelegate>
#else
@interface FMPMediaPickerBridge : NSObject
#endif

@property (nonatomic, readonly) NSInteger sessionEpoch;
@property (nonatomic, readonly) uint64_t defaultMaxBytes;
@property (nonatomic, readonly) NSUInteger activeUploadCount;

/**
 * Optional permission checker hook for deterministic testing or host-injected permission state.
 * Return YES when permission is granted for the requested source.
 */
@property (nonatomic, copy, nullable) BOOL (^permissionCheckerHook)(FMPMediaPickSource source);

/**
 * Optional callback invoked whenever an active upload is aborted due to user switch.
 */
@property (nonatomic, copy, nullable) void (^onUploadAborted)(NSString *uploadId, NSInteger newEpoch);

+ (NSSet<NSString *> *)allowedMediaMimes;

- (instancetype)initWithDefaultMaxBytes:(uint64_t)defaultMaxBytes NS_DESIGNATED_INITIALIZER;
- (instancetype)init;

- (BOOL)authorizeSource:(FMPMediaPickSource)source
                  error:(NSError * _Nullable * _Nullable)error;

- (BOOL)validateAssetWithMimeType:(nullable NSString *)mimeType
                        sizeBytes:(uint64_t)sizeBytes
                         maxBytes:(uint64_t)maxBytes
                            error:(NSError * _Nullable * _Nullable)error;

- (BOOL)registerUploadId:(NSString *)uploadId
            sessionEpoch:(NSInteger)epoch
               authToken:(nullable NSString *)authToken
                   error:(NSError * _Nullable * _Nullable)error;

- (BOOL)isUploadActive:(NSString *)uploadId sessionEpoch:(NSInteger)epoch;

- (void)recordResumeOffset:(uint64_t)offsetBytes
               forUploadId:(NSString *)uploadId
              sessionEpoch:(NSInteger)epoch;

- (uint64_t)resumeOffsetForUploadId:(NSString *)uploadId;

- (NSUInteger)cancelForUserSwitchEpoch:(NSInteger)epoch;

#if TARGET_OS_IPHONE
- (nullable PHPickerViewController *)createPhotosPickerForKind:(FMPMediaKind)kind
                                                         error:(NSError * _Nullable * _Nullable)error;

- (nullable UIImagePickerController *)createCameraPickerForKind:(FMPMediaKind)kind
                                                          error:(NSError * _Nullable * _Nullable)error;
#endif

@end

NS_ASSUME_NONNULL_END
