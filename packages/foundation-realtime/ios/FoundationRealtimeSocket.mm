#import "FoundationRealtimeSocket.h"

NSErrorDomain const FRTRealtimeSocketErrorDomain = @"org.foundation.realtime.error";

static NSString *const kErrorCodeInsecureUrl = @"E_REALTIME_INSECURE_URL";
static NSString *const kErrorCodeInvalidUrl = @"E_REALTIME_INVALID_URL";
static NSString *const kErrorCodeNotConnected = @"E_REALTIME_NOT_CONNECTED";
static const NSInteger kCloseCodeSessionChanged = 4001;

static NSSet<NSString *> *FRTLoopbackHosts(void) {
  static NSSet<NSString *> *hosts = nil;
  static dispatch_once_t onceToken;
  dispatch_once(&onceToken, ^{
    hosts = [NSSet setWithArray:@[@"localhost", @"127.0.0.1", @"::1", @"[::1]"]];
  });
  return hosts;
}

static NSError *FRTMakeError(FRTRealtimeSocketErrorCode code,
                             NSString *wireCode,
                             NSString *message) {
  return [NSError errorWithDomain:FRTRealtimeSocketErrorDomain
                             code:code
                         userInfo:@{
                           NSLocalizedDescriptionKey: message,
                           @"errorCode": wireCode,
                         }];
}

@interface FRTRealtimeSocket ()

@property (nonatomic, strong, nullable) NSURLSession *session;
@property (nonatomic, strong, nullable) NSURLSessionWebSocketTask *webSocketTask;
@property (nonatomic, assign) NSInteger sessionEpoch;
@property (nonatomic, assign) NSUInteger connectionToken;
@property (nonatomic, assign, getter=isConnected) BOOL connected;
@property (nonatomic, copy, nullable) NSString *activeUrl;
@property (nonatomic, copy, nullable) NSDictionary<NSString *, NSString *> *lastHeaders;

@end

@implementation FRTRealtimeSocket

+ (nullable NSURL *)validateRealtimeUrl:(nullable NSString *)rawUrl
                          allowLoopback:(BOOL)allowLoopback
                                  error:(NSError * _Nullable * _Nullable)error {
  if (rawUrl == nil) {
    if (error != NULL) {
      *error = FRTMakeError(FRTRealtimeSocketErrorInvalidUrl,
                            kErrorCodeInvalidUrl,
                            @"Realtime URL is nil");
    }
    return nil;
  }

  NSString *trimmed =
      [rawUrl stringByTrimmingCharactersInSet:[NSCharacterSet whitespaceAndNewlineCharacterSet]];
  if (trimmed.length == 0) {
    if (error != NULL) {
      *error = FRTMakeError(FRTRealtimeSocketErrorInvalidUrl,
                            kErrorCodeInvalidUrl,
                            @"Realtime URL is empty");
    }
    return nil;
  }

  NSURLComponents *components = [NSURLComponents componentsWithString:trimmed];
  NSString *scheme = components.scheme.lowercaseString;
  NSURL *url = components.URL;
  if (components == nil || scheme.length == 0 || url == nil) {
    if (error != NULL) {
      NSString *msg = [NSString stringWithFormat:@"Invalid realtime URL: %@", rawUrl];
      *error = FRTMakeError(FRTRealtimeSocketErrorInvalidUrl, kErrorCodeInvalidUrl, msg);
    }
    return nil;
  }

  if ([scheme isEqualToString:@"wss"] || [scheme isEqualToString:@"https"]) {
    return url;
  }

  if ([scheme isEqualToString:@"ws"] || [scheme isEqualToString:@"http"]) {
    NSString *host = components.host.lowercaseString ?: @"";
    if (allowLoopback && [FRTLoopbackHosts() containsObject:host]) {
      return url;
    }
    if (error != NULL) {
      NSString *msg =
          [NSString stringWithFormat:@"Insecure realtime URL \"%@\" rejected; use wss:// or https://",
                                     rawUrl];
      *error = FRTMakeError(FRTRealtimeSocketErrorInsecureUrl, kErrorCodeInsecureUrl, msg);
    }
    return nil;
  }

  if (error != NULL) {
    NSString *msg = [NSString stringWithFormat:@"Unsupported realtime URL scheme \"%@\"", scheme];
    *error = FRTMakeError(FRTRealtimeSocketErrorInsecureUrl, kErrorCodeInsecureUrl, msg);
  }
  return nil;
}

- (instancetype)initWithSession:(nullable NSURLSession *)session {
  self = [super init];
  if (self) {
    _session = session;
    _sessionEpoch = 0;
    _connectionToken = 0;
    _connected = NO;
  }
  return self;
}

- (instancetype)init {
  return [self initWithSession:nil];
}

- (BOOL)connectWithUrl:(NSString *)rawUrl
               headers:(nullable NSDictionary<NSString *, NSString *> *)headers
         allowLoopback:(BOOL)allowLoopback
                 error:(NSError * _Nullable * _Nullable)error {
  NSURL *validatedUrl = [FRTRealtimeSocket validateRealtimeUrl:rawUrl
                                                 allowLoopback:allowLoopback
                                                         error:error];
  if (validatedUrl == nil) {
    return NO;
  }

  // Tear down any previous connection before opening a new one.
  self.connectionToken += 1;
  NSUInteger token = self.connectionToken;
  if (self.webSocketTask != nil) {
    NSURLSessionWebSocketTask *prevTask = self.webSocketTask;
    self.webSocketTask = nil;
    [prevTask cancelWithCloseCode:NSURLSessionWebSocketCloseCodeNormalClosure
                           reason:[@"replaced" dataUsingEncoding:NSUTF8StringEncoding]];
  }

  NSMutableURLRequest *request = [NSMutableURLRequest requestWithURL:validatedUrl];
  NSMutableDictionary<NSString *, NSString *> *effectiveHeaders = [NSMutableDictionary dictionary];
  if (headers != nil) {
    [effectiveHeaders addEntriesFromDictionary:headers];
  }
  effectiveHeaders[@"X-Session-Epoch"] = [NSString stringWithFormat:@"%ld", (long)self.sessionEpoch];
  for (NSString *key in effectiveHeaders) {
    [request setValue:effectiveHeaders[key] forHTTPHeaderField:key];
  }

  self.activeUrl = validatedUrl.absoluteString;
  self.lastHeaders = [effectiveHeaders copy];

  if (self.transportConnectHook != nil) {
    self.connected = YES;
    self.transportConnectHook(request);
    if (self.connectionToken == token && self.onOpen != nil) {
      self.onOpen();
    }
    return YES;
  }

  if (self.session == nil) {
    NSURLSessionConfiguration *config = [NSURLSessionConfiguration ephemeralSessionConfiguration];
    self.session = [NSURLSession sessionWithConfiguration:config
                                                 delegate:self
                                            delegateQueue:nil];
  }

  NSURLSessionWebSocketTask *task = [self.session webSocketTaskWithRequest:request];
  self.webSocketTask = task;
  [task resume];
  [self scheduleReceiveForTask:task token:token];
  return YES;
}

- (BOOL)sendText:(NSString *)raw error:(NSError * _Nullable * _Nullable)error {
  if (self.transportSendHook != nil) {
    if (!self.connected) {
      if (error != NULL) {
        *error = FRTMakeError(FRTRealtimeSocketErrorNotConnected,
                              kErrorCodeNotConnected,
                              @"Realtime socket is not connected");
      }
      return NO;
    }
    return self.transportSendHook(raw);
  }

  NSURLSessionWebSocketTask *task = self.webSocketTask;
  if (task == nil) {
    if (error != NULL) {
      *error = FRTMakeError(FRTRealtimeSocketErrorNotConnected,
                            kErrorCodeNotConnected,
                            @"Realtime socket is not connected");
    }
    return NO;
  }

  NSUInteger token = self.connectionToken;
  __weak FRTRealtimeSocket *weakSelf = self;
  NSURLSessionWebSocketMessage *message = [[NSURLSessionWebSocketMessage alloc] initWithString:raw];
  [task sendMessage:message
      completionHandler:^(NSError * _Nullable sendError) {
        __strong FRTRealtimeSocket *strongSelf = weakSelf;
        if (strongSelf == nil || strongSelf.connectionToken != token) {
          return;
        }
        if (sendError != nil && strongSelf.onError != nil) {
          strongSelf.onError(sendError);
        }
      }];
  return YES;
}

- (void)closeWithCode:(NSURLSessionWebSocketCloseCode)code reason:(nullable NSString *)reason {
  self.connectionToken += 1;
  self.connected = NO;
  self.activeUrl = nil;

  NSString *effectiveReason = reason ?: @"normal";
  if (self.transportCloseHook != nil) {
    self.transportCloseHook(static_cast<NSInteger>(code), effectiveReason);
  }

  NSURLSessionWebSocketTask *task = self.webSocketTask;
  self.webSocketTask = nil;
  if (task != nil) {
    NSData *reasonData = [effectiveReason dataUsingEncoding:NSUTF8StringEncoding];
    [task cancelWithCloseCode:code reason:reasonData];
  }
}

- (void)closeOnSessionChangeEpoch:(NSInteger)epoch {
  self.sessionEpoch = epoch;
  self.lastHeaders = nil;
  [self closeWithCode:static_cast<NSURLSessionWebSocketCloseCode>(kCloseCodeSessionChanged)
               reason:@"session_changed"];
}

- (void)scheduleReceiveForTask:(NSURLSessionWebSocketTask *)task token:(NSUInteger)token {
  __weak FRTRealtimeSocket *weakSelf = self;
  [task receiveMessageWithCompletionHandler:^(NSURLSessionWebSocketMessage * _Nullable message,
                                              NSError * _Nullable receiveError) {
    __strong FRTRealtimeSocket *strongSelf = weakSelf;
    if (strongSelf == nil || strongSelf.connectionToken != token) {
      return;
    }
    if (receiveError != nil) {
      strongSelf.connected = NO;
      if (strongSelf.onError != nil) {
        strongSelf.onError(receiveError);
      }
      return;
    }
    if (message != nil) {
      NSString *payload = nil;
      if (message.type == NSURLSessionWebSocketMessageTypeString) {
        payload = message.string;
      } else if (message.type == NSURLSessionWebSocketMessageTypeData && message.data != nil) {
        payload = [[NSString alloc] initWithData:message.data encoding:NSUTF8StringEncoding];
      }
      if (payload != nil && strongSelf.onMessage != nil) {
        strongSelf.onMessage(payload);
      }
    }
    [strongSelf scheduleReceiveForTask:task token:token];
  }];
}

#pragma mark - NSURLSessionWebSocketDelegate

- (void)URLSession:(NSURLSession *)session
          webSocketTask:(NSURLSessionWebSocketTask *)webSocketTask
    didOpenWithProtocol:(nullable NSString *)protocol {
  (void)session;
  (void)protocol;
  if (webSocketTask != self.webSocketTask) {
    return;
  }
  self.connected = YES;
  if (self.onOpen != nil) {
    self.onOpen();
  }
}

- (void)URLSession:(NSURLSession *)session
     webSocketTask:(NSURLSessionWebSocketTask *)webSocketTask
  didCloseWithCode:(NSURLSessionWebSocketCloseCode)closeCode
            reason:(nullable NSData *)reason {
  (void)session;
  if (webSocketTask != self.webSocketTask) {
    return;
  }
  self.connected = NO;
  self.webSocketTask = nil;
  NSString *reasonStr =
      reason != nil ? ([[NSString alloc] initWithData:reason encoding:NSUTF8StringEncoding] ?: @"")
                    : @"";
  if (self.onClose != nil) {
    self.onClose(static_cast<NSInteger>(closeCode), reasonStr);
  }
}

@end
