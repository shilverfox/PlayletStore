#import "FoundationMediaPickerBridge.h"

NSErrorDomain const FMPMediaPickerErrorDomain = @"org.foundation.mediapicker.error";

static NSString *const kErrorCodePermissionDenied = @"E_MEDIA_PERMISSION_DENIED";
static NSString *const kErrorCodeUnsupportedMime = @"E_MEDIA_UNSUPPORTED_MIME";
static NSString *const kErrorCodeTooLarge = @"E_MEDIA_TOO_LARGE";
static NSString *const kErrorCodeUploadAborted = @"E_MEDIA_UPLOAD_ABORTED";
static NSString *const kErrorCodeAuthRequired = @"E_MEDIA_AUTH_REQUIRED";

static const uint64_t kDefaultMaxBytes = 50ULL * 1024ULL * 1024ULL;

static NSError *FMPMakeError(FMPMediaPickerErrorCode code,
                             NSString *wireCode,
                             NSString *message) {
  return [NSError errorWithDomain:FMPMediaPickerErrorDomain
                             code:code
                         userInfo:@{
                           NSLocalizedDescriptionKey: message,
                           @"errorCode": wireCode,
                         }];
}

@interface FMPMediaPickerBridge ()

@property (nonatomic, assign) NSInteger sessionEpoch;
@property (nonatomic, assign) uint64_t defaultMaxBytes;
@property (nonatomic, strong) NSMutableDictionary<NSString *, NSNumber *> *activeUploads;
@property (nonatomic, strong) NSMutableDictionary<NSString *, NSNumber *> *resumeOffsets;

@end

@implementation FMPMediaPickerBridge

+ (NSSet<NSString *> *)allowedMediaMimes {
  static NSSet<NSString *> *mimes = nil;
  static dispatch_once_t onceToken;
  dispatch_once(&onceToken, ^{
    mimes = [NSSet setWithArray:@[
      @"image/jpeg",
      @"image/png",
      @"image/webp",
      @"video/mp4",
    ]];
  });
  return mimes;
}

- (instancetype)initWithDefaultMaxBytes:(uint64_t)defaultMaxBytes {
  self = [super init];
  if (self) {
    _sessionEpoch = 0;
    _defaultMaxBytes = defaultMaxBytes > 0 ? defaultMaxBytes : kDefaultMaxBytes;
    _activeUploads = [NSMutableDictionary dictionary];
    _resumeOffsets = [NSMutableDictionary dictionary];
  }
  return self;
}

- (instancetype)init {
  return [self initWithDefaultMaxBytes:kDefaultMaxBytes];
}

- (NSUInteger)activeUploadCount {
  @synchronized(self) {
    return self.activeUploads.count;
  }
}

- (BOOL)authorizeSource:(FMPMediaPickSource)source
                  error:(NSError * _Nullable * _Nullable)error {
  BOOL granted = NO;
  if (self.permissionCheckerHook != nil) {
    granted = self.permissionCheckerHook(source);
  }
  if (!granted) {
    if (error != NULL) {
      NSString *sourceName = (source == FMPMediaPickSourceCamera) ? @"camera" : @"photos";
      NSString *msg =
          [NSString stringWithFormat:@"Permission denied for media source \"%@\"", sourceName];
      *error = FMPMakeError(FMPMediaPickerErrorPermissionDenied, kErrorCodePermissionDenied, msg);
    }
    return NO;
  }
  return YES;
}

- (BOOL)validateAssetWithMimeType:(nullable NSString *)mimeType
                        sizeBytes:(uint64_t)sizeBytes
                         maxBytes:(uint64_t)maxBytes
                            error:(NSError * _Nullable * _Nullable)error {
  NSString *trimmed =
      [[mimeType stringByTrimmingCharactersInSet:[NSCharacterSet whitespaceAndNewlineCharacterSet]]
          lowercaseString];
  if (trimmed.length == 0 || ![[FMPMediaPickerBridge allowedMediaMimes] containsObject:trimmed]) {
    if (error != NULL) {
      NSString *msg = [NSString stringWithFormat:@"Unsupported MIME type \"%@\"", mimeType ?: @""];
      *error = FMPMakeError(FMPMediaPickerErrorUnsupportedMime, kErrorCodeUnsupportedMime, msg);
    }
    return NO;
  }

  uint64_t effectiveMax = maxBytes > 0 ? maxBytes : self.defaultMaxBytes;
  if (effectiveMax > 0 && sizeBytes > effectiveMax) {
    if (error != NULL) {
      NSString *msg = [NSString stringWithFormat:@"Media asset size (%llu bytes) exceeds maxBytes (%llu)",
                                                 (unsigned long long)sizeBytes,
                                                 (unsigned long long)effectiveMax];
      *error = FMPMakeError(FMPMediaPickerErrorTooLarge, kErrorCodeTooLarge, msg);
    }
    return NO;
  }

  return YES;
}

- (BOOL)registerUploadId:(NSString *)uploadId
            sessionEpoch:(NSInteger)epoch
               authToken:(nullable NSString *)authToken
                   error:(NSError * _Nullable * _Nullable)error {
  NSString *trimmedToken =
      [authToken stringByTrimmingCharactersInSet:[NSCharacterSet whitespaceAndNewlineCharacterSet]];
  if (trimmedToken.length == 0) {
    if (error != NULL) {
      *error = FMPMakeError(FMPMediaPickerErrorAuthRequired,
                            kErrorCodeAuthRequired,
                            @"Non-empty authToken is required for chunked upload");
    }
    return NO;
  }

  @synchronized(self) {
    if (epoch < self.sessionEpoch) {
      if (error != NULL) {
        NSString *msg = [NSString stringWithFormat:@"Stale session epoch %ld (current: %ld)",
                                                   (long)epoch,
                                                   (long)self.sessionEpoch];
        *error = FMPMakeError(FMPMediaPickerErrorUploadAborted, kErrorCodeUploadAborted, msg);
      }
      return NO;
    }
    if (epoch > self.sessionEpoch) {
      self.sessionEpoch = epoch;
    }
    self.activeUploads[uploadId] = @(epoch);
  }
  return YES;
}

- (BOOL)isUploadActive:(NSString *)uploadId sessionEpoch:(NSInteger)epoch {
  @synchronized(self) {
    NSNumber *recorded = self.activeUploads[uploadId];
    return recorded != nil && recorded.integerValue == epoch && self.sessionEpoch == epoch;
  }
}

- (void)recordResumeOffset:(uint64_t)offsetBytes
               forUploadId:(NSString *)uploadId
              sessionEpoch:(NSInteger)epoch {
  @synchronized(self) {
    if (![self isUploadActive:uploadId sessionEpoch:epoch]) {
      return;
    }
    self.resumeOffsets[uploadId] = @(offsetBytes);
  }
}

- (uint64_t)resumeOffsetForUploadId:(NSString *)uploadId {
  @synchronized(self) {
    NSNumber *val = self.resumeOffsets[uploadId];
    return val != nil ? val.unsignedLongLongValue : 0ULL;
  }
}

- (NSUInteger)cancelForUserSwitchEpoch:(NSInteger)epoch {
  NSArray<NSString *> *abortedIds = nil;
  NSInteger nextEpoch = 0;
  @synchronized(self) {
    if (epoch > self.sessionEpoch) {
      self.sessionEpoch = epoch;
    } else {
      self.sessionEpoch += 1;
    }
    nextEpoch = self.sessionEpoch;
    abortedIds = self.activeUploads.allKeys;
    [self.activeUploads removeAllObjects];
    [self.resumeOffsets removeAllObjects];
  }

  void (^callback)(NSString *, NSInteger) = self.onUploadAborted;
  if (callback != nil) {
    for (NSString *uploadId in abortedIds) {
      callback(uploadId, nextEpoch);
    }
  }
  return abortedIds.count;
}

#if TARGET_OS_IPHONE
- (nullable PHPickerViewController *)createPhotosPickerForKind:(FMPMediaKind)kind
                                                         error:(NSError * _Nullable * _Nullable)error {
  if (![self authorizeSource:FMPMediaPickSourcePhotos error:error]) {
    return nil;
  }
  PHPickerConfiguration *config = [[PHPickerConfiguration alloc] init];
  config.selectionLimit = 1;
  config.filter = (kind == FMPMediaKindVideo) ? [PHPickerFilter videosFilter]
                                              : [PHPickerFilter imagesFilter];
  PHPickerViewController *picker = [[PHPickerViewController alloc] initWithConfiguration:config];
  picker.delegate = self;
  return picker;
}

- (nullable UIImagePickerController *)createCameraPickerForKind:(FMPMediaKind)kind
                                                          error:(NSError * _Nullable * _Nullable)error {
  if (![self authorizeSource:FMPMediaPickSourceCamera error:error]) {
    return nil;
  }
  UIImagePickerController *picker = [[UIImagePickerController alloc] init];
  if ([UIImagePickerController isSourceTypeAvailable:UIImagePickerControllerSourceTypeCamera]) {
    picker.sourceType = UIImagePickerControllerSourceTypeCamera;
  }
  picker.mediaTypes = (kind == FMPMediaKindVideo) ? @[@"public.movie"] : @[@"public.image"];
  picker.delegate = self;
  return picker;
}

- (void)picker:(PHPickerViewController *)picker
    didFinishPicking:(NSArray<PHPickerResult *> *)results {
  (void)results;
  [picker dismissViewControllerAnimated:YES completion:nil];
}

- (void)imagePickerControllerDidCancel:(UIImagePickerController *)picker {
  [picker dismissViewControllerAnimated:YES completion:nil];
}
#endif

@end
