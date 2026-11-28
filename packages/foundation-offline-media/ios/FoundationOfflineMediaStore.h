#import <Foundation/Foundation.h>

NS_ASSUME_NONNULL_BEGIN

FOUNDATION_EXPORT NSErrorDomain const FOMOfflineMediaErrorDomain;

typedef NS_ERROR_ENUM(FOMOfflineMediaErrorDomain, FOMOfflineMediaErrorCode) {
  FOMOfflineMediaErrorNotFound = 1001,
  FOMOfflineMediaErrorAuthRequired = 1002,
  FOMOfflineMediaErrorUserMismatch = 1003,
  FOMOfflineMediaErrorKeyRevoked = 1004,
  FOMOfflineMediaErrorVipRequired = 1005,
  FOMOfflineMediaErrorCryptoFailure = 1006,
};

@interface FOMOfflineMediaStore : NSObject

- (instancetype)init NS_DESIGNATED_INITIALIZER;

/**
 * Encrypts and appends a chunk for mediaId scoped to (userId, sessionEpoch).
 * Equivalent to calling the requiresVip: overload with requiresVip:NO.
 */
- (BOOL)storeEncryptedChunk:(NSData *)chunk
                 forMediaId:(NSString *)mediaId
                     userId:(NSString *)userId
               sessionEpoch:(NSInteger)sessionEpoch;

/**
 * Encrypts and appends a chunk for mediaId scoped to (userId, sessionEpoch),
 * recording whether VIP entitlement is required for playback.
 */
- (BOOL)storeEncryptedChunk:(NSData *)chunk
                 forMediaId:(NSString *)mediaId
                     userId:(NSString *)userId
               sessionEpoch:(NSInteger)sessionEpoch
                requiresVip:(BOOL)requiresVip;

/**
 * Decrypts and returns the reassembled plaintext media if userId, sessionEpoch,
 * and VIP entitlement checks succeed. Returns nil and populates error otherwise.
 */
- (nullable NSData *)openMediaId:(NSString *)mediaId
                          userId:(NSString *)userId
                    sessionEpoch:(NSInteger)sessionEpoch
                           isVip:(BOOL)isVip
                           error:(NSError * _Nullable * _Nullable)error;

/**
 * Destroys all encryption keys and marks all media records in sessionEpoch as revoked.
 * Returns the number of records revoked.
 */
- (NSUInteger)revokeSessionEpoch:(NSInteger)sessionEpoch;

/**
 * Returns concatenated raw ciphertext bytes stored for mediaId (for audit/testing).
 */
- (nullable NSData *)rawCiphertextForMediaId:(NSString *)mediaId;

/**
 * Returns total plaintext bytes accumulated for mediaId (Range resume offset).
 */
- (NSUInteger)bytesDownloadedForMediaId:(NSString *)mediaId;

@end

NS_ASSUME_NONNULL_END
