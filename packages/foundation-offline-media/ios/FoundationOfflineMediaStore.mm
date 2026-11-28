#import "FoundationOfflineMediaStore.h"

#import <CommonCrypto/CommonCryptor.h>
#import <CommonCrypto/CommonDigest.h>

NSErrorDomain const FOMOfflineMediaErrorDomain = @"org.foundation.offlinemedia.error";

namespace {

NSString *FOMScopeKey(NSString *userId, NSInteger sessionEpoch) {
  return [NSString stringWithFormat:@"%@::epoch:%ld", userId, static_cast<long>(sessionEpoch)];
}

NSError *FOMMakeError(FOMOfflineMediaErrorCode code, NSString *errorCodeStr, NSString *description) {
  return [NSError errorWithDomain:FOMOfflineMediaErrorDomain
                             code:code
                         userInfo:@{
                           NSLocalizedDescriptionKey : description,
                           @"errorCode" : errorCodeStr,
                         }];
}

void FOMDeriveAesKey(NSData *keyMaterial, uint8_t outKey[kCCKeySizeAES256]) {
  CC_SHA256(keyMaterial.bytes, static_cast<CC_LONG>(keyMaterial.length), outKey);
}

void FOMDeriveChunkIv(NSData *keyMaterial, NSUInteger chunkIndex, uint8_t outIv[kCCBlockSizeAES128]) {
  NSMutableData *seed = [NSMutableData dataWithData:keyMaterial];
  uint64_t idx = static_cast<uint64_t>(chunkIndex);
  [seed appendBytes:&idx length:sizeof(idx)];
  uint8_t digest[CC_SHA256_DIGEST_LENGTH];
  CC_SHA256(seed.bytes, static_cast<CC_LONG>(seed.length), digest);
  memcpy(outIv, digest, kCCBlockSizeAES128);
}

NSData * _Nullable FOMEncryptChunk(NSData *plaintext, NSData *keyMaterial, NSUInteger chunkIndex) {
  uint8_t key[kCCKeySizeAES256];
  uint8_t iv[kCCBlockSizeAES128];
  FOMDeriveAesKey(keyMaterial, key);
  FOMDeriveChunkIv(keyMaterial, chunkIndex, iv);

  size_t outCapacity = plaintext.length + kCCBlockSizeAES128;
  NSMutableData *cipherBuf = [NSMutableData dataWithLength:outCapacity];
  size_t outMoved = 0;

  CCCryptorStatus status = CCCrypt(
      kCCEncrypt,
      kCCAlgorithmAES,
      kCCOptionPKCS7Padding,
      key,
      kCCKeySizeAES256,
      iv,
      plaintext.bytes,
      plaintext.length,
      cipherBuf.mutableBytes,
      outCapacity,
      &outMoved);

  memset(key, 0, sizeof(key));

  if (status != kCCSuccess) {
    return nil;
  }

  cipherBuf.length = outMoved;
  NSMutableData *framed = [NSMutableData dataWithCapacity:kCCBlockSizeAES128 + outMoved];
  [framed appendBytes:iv length:kCCBlockSizeAES128];
  [framed appendData:cipherBuf];
  return framed;
}

NSData * _Nullable FOMDecryptChunk(NSData *framedCiphertext, NSData *keyMaterial) {
  if (framedCiphertext.length < kCCBlockSizeAES128) {
    return nil;
  }

  uint8_t key[kCCKeySizeAES256];
  uint8_t iv[kCCBlockSizeAES128];
  FOMDeriveAesKey(keyMaterial, key);
  memcpy(iv, framedCiphertext.bytes, kCCBlockSizeAES128);

  const uint8_t *cipherBytes =
      static_cast<const uint8_t *>(framedCiphertext.bytes) + kCCBlockSizeAES128;
  size_t cipherLen = framedCiphertext.length - kCCBlockSizeAES128;

  size_t outCapacity = cipherLen + kCCBlockSizeAES128;
  NSMutableData *plainBuf = [NSMutableData dataWithLength:outCapacity];
  size_t outMoved = 0;

  CCCryptorStatus status = CCCrypt(
      kCCDecrypt,
      kCCAlgorithmAES,
      kCCOptionPKCS7Padding,
      key,
      kCCKeySizeAES256,
      iv,
      cipherBytes,
      cipherLen,
      plainBuf.mutableBytes,
      outCapacity,
      &outMoved);

  memset(key, 0, sizeof(key));

  if (status != kCCSuccess) {
    return nil;
  }

  plainBuf.length = outMoved;
  return plainBuf;
}

}  // namespace

@interface FOMStoredMediaRecord : NSObject
@property(nonatomic, copy) NSString *mediaId;
@property(nonatomic, copy) NSString *userId;
@property(nonatomic, assign) NSInteger sessionEpoch;
@property(nonatomic, assign) BOOL requiresVip;
@property(nonatomic, assign) BOOL revoked;
@property(nonatomic, assign) NSUInteger bytesDownloaded;
@property(nonatomic, strong) NSMutableArray<NSData *> *encryptedChunks;
@end

@implementation FOMStoredMediaRecord
- (instancetype)init {
  self = [super init];
  if (self) {
    _encryptedChunks = [NSMutableArray array];
  }
  return self;
}
@end

@implementation FOMOfflineMediaStore {
  NSMutableDictionary<NSString *, FOMStoredMediaRecord *> *_records;
  NSMutableDictionary<NSString *, NSData *> *_epochKeys;
  NSMutableSet<NSNumber *> *_revokedEpochs;
  uint64_t _keySequence;
}

- (instancetype)init {
  self = [super init];
  if (self) {
    _records = [NSMutableDictionary dictionary];
    _epochKeys = [NSMutableDictionary dictionary];
    _revokedEpochs = [NSMutableSet set];
    _keySequence = 0;
  }
  return self;
}

- (nullable NSData *)keyMaterialForUserId:(NSString *)userId
                             sessionEpoch:(NSInteger)sessionEpoch
                                   create:(BOOL)create {
  if ([_revokedEpochs containsObject:@(sessionEpoch)]) {
    return nil;
  }
  NSString *scopeKey = FOMScopeKey(userId, sessionEpoch);
  NSData *existing = _epochKeys[scopeKey];
  if (existing != nil || !create) {
    return existing;
  }
  _keySequence += 1;
  NSString *raw = [NSString stringWithFormat:@"fom-ios-key:%@:e%ld:seq%llu",
                                             userId,
                                             static_cast<long>(sessionEpoch),
                                             static_cast<unsigned long long>(_keySequence)];
  NSData *material = [raw dataUsingEncoding:NSUTF8StringEncoding];
  _epochKeys[scopeKey] = material;
  return material;
}

- (BOOL)storeEncryptedChunk:(NSData *)chunk
                 forMediaId:(NSString *)mediaId
                     userId:(NSString *)userId
               sessionEpoch:(NSInteger)sessionEpoch {
  return [self storeEncryptedChunk:chunk
                        forMediaId:mediaId
                            userId:userId
                      sessionEpoch:sessionEpoch
                       requiresVip:NO];
}

- (BOOL)storeEncryptedChunk:(NSData *)chunk
                 forMediaId:(NSString *)mediaId
                     userId:(NSString *)userId
               sessionEpoch:(NSInteger)sessionEpoch
                requiresVip:(BOOL)requiresVip {
  @synchronized(self) {
    if (mediaId.length == 0 || userId.length == 0 || chunk == nil) {
      return NO;
    }
    NSData *keyMaterial = [self keyMaterialForUserId:userId sessionEpoch:sessionEpoch create:YES];
    if (keyMaterial == nil) {
      return NO;
    }

    FOMStoredMediaRecord *record = _records[mediaId];
    if (record == nil) {
      record = [[FOMStoredMediaRecord alloc] init];
      record.mediaId = mediaId;
      record.userId = userId;
      record.sessionEpoch = sessionEpoch;
      record.requiresVip = requiresVip;
      record.revoked = NO;
      record.bytesDownloaded = 0;
      _records[mediaId] = record;
    } else {
      if (![record.userId isEqualToString:userId] || record.revoked ||
          record.sessionEpoch != sessionEpoch) {
        return NO;
      }
      if (requiresVip) {
        record.requiresVip = YES;
      }
    }

    NSData *encrypted = FOMEncryptChunk(chunk, keyMaterial, record.encryptedChunks.count);
    if (encrypted == nil) {
      return NO;
    }

    [record.encryptedChunks addObject:encrypted];
    record.bytesDownloaded += chunk.length;
    return YES;
  }
}

- (nullable NSData *)openMediaId:(NSString *)mediaId
                          userId:(NSString *)userId
                    sessionEpoch:(NSInteger)sessionEpoch
                           isVip:(BOOL)isVip
                           error:(NSError * _Nullable * _Nullable)error {
  @synchronized(self) {
    FOMStoredMediaRecord *record = _records[mediaId];
    if (record == nil) {
      if (error != nullptr) {
        *error = FOMMakeError(
            FOMOfflineMediaErrorNotFound,
            @"E_OFFLINE_NOT_FOUND",
            [NSString stringWithFormat:@"Offline media %@ not found", mediaId]);
      }
      return nil;
    }

    if (![record.userId isEqualToString:userId]) {
      if (error != nullptr) {
        *error = FOMMakeError(
            FOMOfflineMediaErrorUserMismatch,
            @"E_OFFLINE_USER_MISMATCH",
            [NSString stringWithFormat:@"Offline media %@ belongs to another user", mediaId]);
      }
      return nil;
    }

    NSData *keyMaterial = [self keyMaterialForUserId:record.userId
                                        sessionEpoch:record.sessionEpoch
                                              create:NO];
    if (record.revoked || [_revokedEpochs containsObject:@(record.sessionEpoch)] ||
        keyMaterial == nil || record.sessionEpoch != sessionEpoch) {
      if (error != nullptr) {
        *error = FOMMakeError(
            FOMOfflineMediaErrorKeyRevoked,
            @"E_OFFLINE_KEY_REVOKED",
            [NSString stringWithFormat:@"Encryption key for offline media %@ has been revoked",
                                       mediaId]);
      }
      return nil;
    }

    if (record.requiresVip && !isVip) {
      if (error != nullptr) {
        *error = FOMMakeError(
            FOMOfflineMediaErrorVipRequired,
            @"E_OFFLINE_VIP_REQUIRED",
            [NSString stringWithFormat:@"VIP entitlement required to play offline media %@",
                                       mediaId]);
      }
      return nil;
    }

    NSMutableData *plaintext = [NSMutableData dataWithCapacity:record.bytesDownloaded];
    for (NSData *encryptedChunk in record.encryptedChunks) {
      NSData *decrypted = FOMDecryptChunk(encryptedChunk, keyMaterial);
      if (decrypted == nil) {
        if (error != nullptr) {
          *error = FOMMakeError(
              FOMOfflineMediaErrorCryptoFailure,
              @"E_OFFLINE_KEY_REVOKED",
              [NSString stringWithFormat:@"Failed to decrypt offline media %@", mediaId]);
        }
        return nil;
      }
      [plaintext appendData:decrypted];
    }

    return plaintext;
  }
}

- (NSUInteger)revokeSessionEpoch:(NSInteger)sessionEpoch {
  @synchronized(self) {
    [_revokedEpochs addObject:@(sessionEpoch)];

    NSString *epochSuffix = [NSString stringWithFormat:@"::epoch:%ld",
                                                       static_cast<long>(sessionEpoch)];
    NSArray<NSString *> *allKeys = [_epochKeys allKeys];
    for (NSString *scopeKey in allKeys) {
      if ([scopeKey hasSuffix:epochSuffix]) {
        [_epochKeys removeObjectForKey:scopeKey];
      }
    }

    NSUInteger revokedCount = 0;
    for (FOMStoredMediaRecord *record in _records.allValues) {
      if (record.sessionEpoch == sessionEpoch) {
        record.revoked = YES;
        [record.encryptedChunks removeAllObjects];
        revokedCount += 1;
      }
    }
    return revokedCount;
  }
}

- (nullable NSData *)rawCiphertextForMediaId:(NSString *)mediaId {
  @synchronized(self) {
    FOMStoredMediaRecord *record = _records[mediaId];
    if (record == nil) {
      return nil;
    }
    NSMutableData *combined = [NSMutableData data];
    for (NSData *chunk in record.encryptedChunks) {
      [combined appendData:chunk];
    }
    return combined;
  }
}

- (NSUInteger)bytesDownloadedForMediaId:(NSString *)mediaId {
  @synchronized(self) {
    FOMStoredMediaRecord *record = _records[mediaId];
    return record != nil ? record.bytesDownloaded : 0;
  }
}

@end
