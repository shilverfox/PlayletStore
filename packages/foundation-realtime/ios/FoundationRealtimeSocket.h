#import <Foundation/Foundation.h>

NS_ASSUME_NONNULL_BEGIN

FOUNDATION_EXPORT NSErrorDomain const FRTRealtimeSocketErrorDomain;

typedef NS_ERROR_ENUM(FRTRealtimeSocketErrorDomain, FRTRealtimeSocketErrorCode) {
  FRTRealtimeSocketErrorInsecureUrl = 7001,
  FRTRealtimeSocketErrorInvalidUrl = 7002,
  FRTRealtimeSocketErrorNotConnected = 7003,
};

/**
 * iOS/macOS NSURLSessionWebSocketTask adapter for @foundation/realtime:
 * - Enforces wss:// or https:// (optional loopback ws://127.0.0.1 / localhost when allowLoopback=YES)
 * - Rejects insecure remote ws:// with E_REALTIME_INSECURE_URL
 * - Atomically tears down active sockets on session epoch change via closeOnSessionChangeEpoch:
 */
@interface FRTRealtimeSocket : NSObject <NSURLSessionWebSocketDelegate>

@property (nonatomic, readonly) NSInteger sessionEpoch;
@property (nonatomic, readonly, getter=isConnected) BOOL connected;
@property (nonatomic, copy, readonly, nullable) NSString *activeUrl;
@property (nonatomic, copy, readonly, nullable) NSDictionary<NSString *, NSString *> *lastHeaders;

@property (nonatomic, copy, nullable) void (^onOpen)(void);
@property (nonatomic, copy, nullable) void (^onMessage)(NSString *raw);
@property (nonatomic, copy, nullable) void (^onClose)(NSInteger code, NSString *reason);
@property (nonatomic, copy, nullable) void (^onError)(NSError *error);

/**
 * Optional transport hooks for deterministic testing without live network sockets.
 * When nil, FRTRealtimeSocket uses NSURLSession / NSURLSessionWebSocketTask directly.
 */
@property (nonatomic, copy, nullable) void (^transportConnectHook)(NSURLRequest *request);
@property (nonatomic, copy, nullable) BOOL (^transportSendHook)(NSString *raw);
@property (nonatomic, copy, nullable) void (^transportCloseHook)(NSInteger code, NSString *reason);

+ (nullable NSURL *)validateRealtimeUrl:(nullable NSString *)rawUrl
                          allowLoopback:(BOOL)allowLoopback
                                  error:(NSError * _Nullable * _Nullable)error;

- (instancetype)initWithSession:(nullable NSURLSession *)session NS_DESIGNATED_INITIALIZER;
- (instancetype)init;

- (BOOL)connectWithUrl:(NSString *)rawUrl
               headers:(nullable NSDictionary<NSString *, NSString *> *)headers
         allowLoopback:(BOOL)allowLoopback
                 error:(NSError * _Nullable * _Nullable)error;

- (BOOL)sendText:(NSString *)raw error:(NSError * _Nullable * _Nullable)error;

- (void)closeWithCode:(NSURLSessionWebSocketCloseCode)code reason:(nullable NSString *)reason;

- (void)closeOnSessionChangeEpoch:(NSInteger)epoch;

@end

NS_ASSUME_NONNULL_END
