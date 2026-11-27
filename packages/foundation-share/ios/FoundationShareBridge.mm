#import "FoundationShareBridge.h"

NSErrorDomain const FSHShareBridgeErrorDomain = @"org.foundation.share.error";

static NSString *const kErrorCodeUnsafeUrl = @"E_SHARE_UNSAFE_URL";
static NSString *const kErrorCodePhotosDenied = @"E_SHARE_PHOTOS_PERMISSION_DENIED";
static NSString *const kErrorCodeCancelled = @"E_SHARE_CANCELLED";
static NSString *const kErrorCodeInvalidPayload = @"E_SHARE_INVALID_PAYLOAD";

static NSSet<NSString *> *FSHAllowedSchemes(void) {
  static NSSet<NSString *> *schemes = nil;
  static dispatch_once_t onceToken;
  dispatch_once(&onceToken, ^{
    schemes = [NSSet setWithArray:@[@"https", @"http", @"playletstore"]];
  });
  return schemes;
}

static NSSet<NSString *> *FSHSensitiveQueryParams(void) {
  static NSSet<NSString *> *params = nil;
  static dispatch_once_t onceToken;
  dispatch_once(&onceToken, ^{
    params = [NSSet setWithArray:@[
      @"token",
      @"accesstoken",
      @"access_token",
      @"refreshtoken",
      @"refresh_token",
      @"password",
      @"passwd",
      @"authorization",
      @"secret",
      @"client_secret",
      @"clientsecret",
      @"apikey",
      @"api_key",
    ]];
  });
  return params;
}

static NSError *FSHMakeError(FSHShareBridgeErrorCode code,
                             NSString *wireCode,
                             NSString *message) {
  return [NSError errorWithDomain:FSHShareBridgeErrorDomain
                             code:code
                         userInfo:@{
                           NSLocalizedDescriptionKey: message,
                           @"errorCode": wireCode,
                         }];
}

@implementation FSHSharePayload

- (instancetype)initWithTitle:(NSString *)title
                         text:(NSString *)text
                          url:(nullable NSString *)url
                  deepLinkUri:(nullable NSString *)deepLinkUri
               posterImageUri:(nullable NSString *)posterImageUri
                      channel:(FSHShareChannel)channel {
  self = [super init];
  if (self) {
    _title = [title copy];
    _text = [text copy];
    _url = [url copy];
    _deepLinkUri = [deepLinkUri copy];
    _posterImageUri = [posterImageUri copy];
    _channel = channel;
  }
  return self;
}

@end

@implementation FSHShareResult

- (instancetype)initWithOk:(BOOL)ok
                   channel:(FSHShareChannel)channel
                 completed:(BOOL)completed
                 errorCode:(nullable NSString *)errorCode
                   message:(nullable NSString *)message {
  self = [super init];
  if (self) {
    _ok = ok;
    _channel = channel;
    _completed = completed;
    _errorCode = [errorCode copy];
    _message = [message copy];
  }
  return self;
}

@end

@implementation FSHShareBridge

+ (nullable NSString *)sanitizeShareUrl:(nullable NSString *)rawUrl
                                  error:(NSError * _Nullable * _Nullable)error {
  if (rawUrl == nil) {
    if (error != NULL) {
      *error = FSHMakeError(FSHShareErrorUnsafeUrl, kErrorCodeUnsafeUrl, @"Share URL is nil");
    }
    return nil;
  }

  NSString *trimmed =
      [rawUrl stringByTrimmingCharactersInSet:[NSCharacterSet whitespaceAndNewlineCharacterSet]];
  if (trimmed.length == 0) {
    if (error != NULL) {
      *error = FSHMakeError(FSHShareErrorUnsafeUrl, kErrorCodeUnsafeUrl, @"Share URL is empty");
    }
    return nil;
  }

  NSCharacterSet *controlChars = [NSCharacterSet controlCharacterSet];
  if ([trimmed rangeOfCharacterFromSet:controlChars].location != NSNotFound) {
    if (error != NULL) {
      *error = FSHMakeError(FSHShareErrorUnsafeUrl,
                            kErrorCodeUnsafeUrl,
                            @"Share URL contains control characters");
    }
    return nil;
  }

  NSURLComponents *components = [NSURLComponents componentsWithString:trimmed];
  NSString *scheme = components.scheme.lowercaseString;
  if (components == nil || scheme.length == 0 || ![FSHAllowedSchemes() containsObject:scheme]) {
    if (error != NULL) {
      NSString *msg = [NSString stringWithFormat:@"Disallowed or invalid share URL scheme: %@",
                                                 scheme ?: @"(none)"];
      *error = FSHMakeError(FSHShareErrorUnsafeUrl, kErrorCodeUnsafeUrl, msg);
    }
    return nil;
  }

  // Strip embedded user/password credentials.
  components.user = nil;
  components.password = nil;

  if (components.queryItems != nil) {
    NSSet<NSString *> *sensitive = FSHSensitiveQueryParams();
    NSMutableArray<NSURLQueryItem *> *filtered = [NSMutableArray array];
    for (NSURLQueryItem *item in components.queryItems) {
      if (![sensitive containsObject:item.name.lowercaseString]) {
        [filtered addObject:item];
      }
    }
    components.queryItems = filtered.count > 0 ? filtered : nil;
  }

  NSString *sanitized = components.URL.absoluteString;
  if (sanitized.length == 0) {
    if (error != NULL) {
      *error = FSHMakeError(FSHShareErrorUnsafeUrl,
                            kErrorCodeUnsafeUrl,
                            @"Failed to serialize sanitized URL");
    }
    return nil;
  }
  return sanitized;
}

- (FSHPhotosPermissionStatus)checkPhotosPermission {
  if (self.photosPermissionProvider != nil) {
    return self.photosPermissionProvider();
  }
#if TARGET_OS_IPHONE
  PHAuthorizationStatus status =
      [PHPhotoLibrary authorizationStatusForAccessLevel:PHAccessLevelAddOnly];
  if (status == PHAuthorizationStatusAuthorized || status == PHAuthorizationStatusLimited) {
    return FSHPhotosPermissionStatusGranted;
  }
  return FSHPhotosPermissionStatusDenied;
#else
  return FSHPhotosPermissionStatusDenied;
#endif
}

- (BOOL)copyToClipboard:(NSString *)text error:(NSError * _Nullable * _Nullable)error {
  if (text.length == 0) {
    if (error != NULL) {
      *error = FSHMakeError(FSHShareErrorInvalidPayload,
                            kErrorCodeInvalidPayload,
                            @"Clipboard text must not be empty");
    }
    return NO;
  }

  if (self.clipboardWriter != nil) {
    self.clipboardWriter(text);
    return YES;
  }

#if TARGET_OS_IPHONE
  [UIPasteboard generalPasteboard].string = text;
#endif
  return YES;
}

- (BOOL)savePosterToGallery:(NSString *)posterImageUri
                      error:(NSError * _Nullable * _Nullable)error {
  NSString *trimmed = [posterImageUri
      stringByTrimmingCharactersInSet:[NSCharacterSet whitespaceAndNewlineCharacterSet]];
  if (trimmed.length == 0) {
    if (error != NULL) {
      *error = FSHMakeError(FSHShareErrorInvalidPayload,
                            kErrorCodeInvalidPayload,
                            @"posterImageUri must not be empty");
    }
    return NO;
  }

  if ([self checkPhotosPermission] != FSHPhotosPermissionStatusGranted) {
    if (error != NULL) {
      *error = FSHMakeError(FSHShareErrorPhotosPermissionDenied,
                            kErrorCodePhotosDenied,
                            @"Photos permission is required to save poster to gallery");
    }
    return NO;
  }

  if (self.gallerySaver != nil) {
    return self.gallerySaver(trimmed);
  }

#if TARGET_OS_IPHONE
  NSURL *posterUrl = [NSURL URLWithString:trimmed];
  if (posterUrl != nil && posterUrl.isFileURL) {
    [[PHPhotoLibrary sharedPhotoLibrary]
        performChanges:^{
          [PHAssetChangeRequest creationRequestForAssetFromImageAtFileURL:posterUrl];
        }
        completionHandler:nil];
  }
#endif
  return YES;
}

- (FSHShareResult *)shareWithPayload:(FSHSharePayload *)payload {
  NSString *title = [payload.title
      stringByTrimmingCharactersInSet:[NSCharacterSet whitespaceAndNewlineCharacterSet]];
  NSString *text = [payload.text
      stringByTrimmingCharactersInSet:[NSCharacterSet whitespaceAndNewlineCharacterSet]];
  if (title.length == 0 || text.length == 0) {
    return [[FSHShareResult alloc] initWithOk:NO
                                      channel:payload.channel
                                    completed:NO
                                    errorCode:kErrorCodeInvalidPayload
                                      message:@"Share payload requires non-empty title and text"];
  }

  NSError *urlError = nil;
  NSString *sanitizedUrl = nil;
  if (payload.url != nil) {
    sanitizedUrl = [FSHShareBridge sanitizeShareUrl:payload.url error:&urlError];
    if (sanitizedUrl == nil) {
      return [[FSHShareResult alloc] initWithOk:NO
                                        channel:payload.channel
                                      completed:NO
                                      errorCode:kErrorCodeUnsafeUrl
                                        message:urlError.localizedDescription];
    }
  }

  NSString *sanitizedDeepLink = nil;
  if (payload.deepLinkUri != nil) {
    sanitizedDeepLink = [FSHShareBridge sanitizeShareUrl:payload.deepLinkUri error:&urlError];
    if (sanitizedDeepLink == nil) {
      return [[FSHShareResult alloc] initWithOk:NO
                                        channel:payload.channel
                                      completed:NO
                                      errorCode:kErrorCodeUnsafeUrl
                                        message:urlError.localizedDescription];
    }
  }

  FSHSharePayload *cleanPayload =
      [[FSHSharePayload alloc] initWithTitle:title
                                        text:text
                                         url:sanitizedUrl
                                 deepLinkUri:sanitizedDeepLink
                              posterImageUri:payload.posterImageUri
                                     channel:payload.channel];

  if (payload.channel == FSHShareChannelSavePoster) {
    if (cleanPayload.posterImageUri.length == 0) {
      return [[FSHShareResult alloc] initWithOk:NO
                                        channel:payload.channel
                                      completed:NO
                                      errorCode:kErrorCodeInvalidPayload
                                        message:@"posterImageUri is required for save_poster"];
    }
    NSError *saveError = nil;
    BOOL saved = [self savePosterToGallery:cleanPayload.posterImageUri error:&saveError];
    if (!saved) {
      NSString *code = saveError.userInfo[@"errorCode"] ?: kErrorCodePhotosDenied;
      return [[FSHShareResult alloc] initWithOk:NO
                                        channel:payload.channel
                                      completed:NO
                                      errorCode:code
                                        message:saveError.localizedDescription];
    }
    return [[FSHShareResult alloc] initWithOk:YES
                                      channel:payload.channel
                                    completed:YES
                                    errorCode:nil
                                      message:nil];
  }

  if (payload.channel == FSHShareChannelCopyLink) {
    NSString *linkToCopy = cleanPayload.url ?: cleanPayload.deepLinkUri;
    if (linkToCopy.length == 0) {
      return [[FSHShareResult alloc] initWithOk:NO
                                        channel:payload.channel
                                      completed:NO
                                      errorCode:kErrorCodeInvalidPayload
                                        message:@"url or deepLinkUri is required for copy_link"];
    }
    NSError *copyError = nil;
    BOOL copied = [self copyToClipboard:linkToCopy error:&copyError];
    return [[FSHShareResult alloc] initWithOk:copied
                                      channel:payload.channel
                                    completed:copied
                                    errorCode:copied ? nil : kErrorCodeInvalidPayload
                                      message:copyError.localizedDescription];
  }

  if (self.activityPresenter != nil) {
    BOOL cancelled = NO;
    BOOL completed = self.activityPresenter(cleanPayload, &cancelled);
    if (cancelled || !completed) {
      return [[FSHShareResult alloc] initWithOk:NO
                                        channel:payload.channel
                                      completed:NO
                                      errorCode:kErrorCodeCancelled
                                        message:@"Share cancelled by user"];
    }
    return [[FSHShareResult alloc] initWithOk:YES
                                      channel:payload.channel
                                    completed:YES
                                    errorCode:nil
                                      message:nil];
  }

#if TARGET_OS_IPHONE
  NSMutableArray<id> *items = [NSMutableArray arrayWithObject:cleanPayload.text];
  if (cleanPayload.url != nil) {
    NSURL *shareUrl = [NSURL URLWithString:cleanPayload.url];
    if (shareUrl != nil) {
      [items addObject:shareUrl];
    }
  }
  UIActivityViewController *activityVC =
      [[UIActivityViewController alloc] initWithActivityItems:items applicationActivities:nil];
  UIViewController *presenter = self.presentingViewController;
  if (presenter != nil) {
    [presenter presentViewController:activityVC animated:YES completion:nil];
  }
#endif

  return [[FSHShareResult alloc] initWithOk:YES
                                    channel:payload.channel
                                  completed:YES
                                  errorCode:nil
                                    message:nil];
}

@end
