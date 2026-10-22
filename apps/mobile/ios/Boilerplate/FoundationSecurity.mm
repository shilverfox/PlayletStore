#import "FoundationSecurity.h"
#import <Security/Security.h>
#import <CommonCrypto/CommonDigest.h>
#import <CommonCrypto/CommonHMAC.h>
#include <fcntl.h>
#include <unistd.h>
#include <errno.h>

@implementation FoundationSecurity {
  dispatch_queue_t _queue;
  BOOL _releaseRealmClaimed;
}
RCT_EXPORT_METHOD(claimReleaseRealm:(RCTPromiseResolveBlock)resolve rejecter:(RCTPromiseRejectBlock)reject) {
  @synchronized(self) {
    if (_releaseRealmClaimed) { reject(@"E_REALM",@"Release realm already claimed",nil); return; }
    _releaseRealmClaimed=YES;
    resolve(NSUUID.UUID.UUIDString);
  }
}
RCT_EXPORT_MODULE(FoundationSecurity)
+ (BOOL)requiresMainQueueSetup { return NO; }
- (instancetype)init { if ((self=[super init])) _queue=dispatch_queue_create("foundation.security",DISPATCH_QUEUE_SERIAL); return self; }
- (dispatch_queue_t)methodQueue { return _queue; }
- (BOOL)segment:(id)value {
  if (![value isKindOfClass:NSString.class] || [value length] > 128) return NO;
  NSRegularExpression *rule=[NSRegularExpression regularExpressionWithPattern:@"^[A-Za-z0-9][A-Za-z0-9._-]*$" options:0 error:nil];
  return [rule numberOfMatchesInString:value options:0 range:NSMakeRange(0,[value length])] == 1;
}
- (NSMutableDictionary *)query:(NSString *)namespaceValue key:(NSString *)key {
  if (![self segment:namespaceValue] || ![self segment:key] || [namespaceValue hasPrefix:@"session-v2"] || [namespaceValue hasPrefix:@"foundation-session-v2"]) return nil;
  NSString *service=[NSString stringWithFormat:@"foundation.secure.%@.%@",NSBundle.mainBundle.bundleIdentifier ?: @"app",namespaceValue];
  return [@{(__bridge id)kSecClass:(__bridge id)kSecClassGenericPassword,(__bridge id)kSecAttrService:service,(__bridge id)kSecAttrAccount:key} mutableCopy];
}
RCT_EXPORT_METHOD(read:(NSString *)namespaceValue key:(NSString *)key resolver:(RCTPromiseResolveBlock)resolve rejecter:(RCTPromiseRejectBlock)reject) {
  NSMutableDictionary *query=[self query:namespaceValue key:key]; if (!query) { reject(@"E_INVALID_REQUEST",@"Invalid secure namespaceValue",nil); return; }
  query[(__bridge id)kSecReturnData]=@YES; query[(__bridge id)kSecMatchLimit]=(__bridge id)kSecMatchLimitOne;
  CFTypeRef result=NULL; OSStatus status=SecItemCopyMatching((__bridge CFDictionaryRef)query,&result);
  if (status==errSecItemNotFound) { resolve(NSNull.null); return; }
  if (status!=errSecSuccess) { if (result) CFRelease(result); reject(@"E_STORAGE",[NSString stringWithFormat:@"Keychain read failed (%d)",(int)status],[NSError errorWithDomain:NSOSStatusErrorDomain code:status userInfo:nil]); return; }
  NSData *data=CFBridgingRelease(result); NSString *value=[[NSString alloc]initWithData:data encoding:NSUTF8StringEncoding];
  if (!value || data.length>65536) { reject(@"E_STORAGE",@"Invalid secure record",nil); return; }
  resolve(value);
}
RCT_EXPORT_METHOD(write:(NSString *)namespaceValue key:(NSString *)key value:(NSString *)value resolver:(RCTPromiseResolveBlock)resolve rejecter:(RCTPromiseRejectBlock)reject) {
  NSMutableDictionary *query=[self query:namespaceValue key:key]; NSData *data=[value isKindOfClass:NSString.class] ? [value dataUsingEncoding:NSUTF8StringEncoding] : nil;
  if (!query || !data || data.length>65536) { reject(@"E_INVALID_REQUEST",@"Invalid secure value",nil); return; }
  NSDictionary *attributes=@{(__bridge id)kSecValueData:data,(__bridge id)kSecAttrAccessible:(__bridge id)kSecAttrAccessibleWhenUnlockedThisDeviceOnly};
  OSStatus status=SecItemUpdate((__bridge CFDictionaryRef)query,(__bridge CFDictionaryRef)attributes);
  if (status==errSecItemNotFound) { [query addEntriesFromDictionary:attributes]; status=SecItemAdd((__bridge CFDictionaryRef)query,NULL); }
  if (status!=errSecSuccess) { reject(@"E_STORAGE",[NSString stringWithFormat:@"Keychain write failed (%d)",(int)status],[NSError errorWithDomain:NSOSStatusErrorDomain code:status userInfo:nil]); return; } resolve(nil);
}
RCT_EXPORT_METHOD(delete:(NSString *)namespaceValue key:(NSString *)key resolver:(RCTPromiseResolveBlock)resolve rejecter:(RCTPromiseRejectBlock)reject) {
  NSMutableDictionary *query=[self query:namespaceValue key:key]; if (!query) { reject(@"E_INVALID_REQUEST",@"Invalid secure namespaceValue",nil); return; }
  OSStatus status=SecItemDelete((__bridge CFDictionaryRef)query);
  if (status!=errSecSuccess && status!=errSecItemNotFound) { reject(@"E_STORAGE",[NSString stringWithFormat:@"Keychain delete failed (%d)",(int)status],[NSError errorWithDomain:NSOSStatusErrorDomain code:status userInfo:nil]); return; } resolve(nil);
}
RCT_EXPORT_METHOD(verify:(NSDictionary *)input resolver:(RCTPromiseResolveBlock)resolve rejecter:(RCTPromiseRejectBlock)reject) {
  id payloadValue=input[@"payload"], signatureValue=input[@"signature"], publicValue=input[@"publicKey"];
  if (![input[@"algorithm"] isEqual:@"ecdsa-p256-sha256"] || ![payloadValue isKindOfClass:NSString.class] || ![signatureValue isKindOfClass:NSString.class] || ![publicValue isKindOfClass:NSString.class] || [signatureValue length]>128 || [publicValue length]>256) { reject(@"E_INVALID_REQUEST",@"Invalid signature input",nil); return; }
  NSData *payload=[payloadValue dataUsingEncoding:NSUTF8StringEncoding], *signature=[[NSData alloc]initWithBase64EncodedString:signatureValue options:0], *publicKey=[[NSData alloc]initWithBase64EncodedString:publicValue options:0];
  const uint8_t prefix[]={0x30,0x59,0x30,0x13,0x06,0x07,0x2a,0x86,0x48,0xce,0x3d,0x02,0x01,0x06,0x08,0x2a,0x86,0x48,0xce,0x3d,0x03,0x01,0x07,0x03,0x42,0x00};
  if (!payload || payload.length>1048576 || !signature || signature.length<8 || signature.length>80 || publicKey.length!=91 || memcmp(publicKey.bytes,prefix,sizeof(prefix))!=0 || ((const uint8_t *)publicKey.bytes)[26]!=4) { reject(@"E_SECURITY",@"Invalid P256 signature/key",nil); return; }
  NSData *point=[publicKey subdataWithRange:NSMakeRange(26,65)];
  NSDictionary *attributes=@{(__bridge id)kSecAttrKeyType:(__bridge id)kSecAttrKeyTypeECSECPrimeRandom,(__bridge id)kSecAttrKeyClass:(__bridge id)kSecAttrKeyClassPublic,(__bridge id)kSecAttrKeySizeInBits:@256};
  CFErrorRef error=NULL; SecKeyRef key=SecKeyCreateWithData((__bridge CFDataRef)point,(__bridge CFDictionaryRef)attributes,&error);
  if (!key) { if(error)CFRelease(error); reject(@"E_SECURITY",@"Invalid public key",nil); return; }
  BOOL valid=SecKeyVerifySignature(key,kSecKeyAlgorithmECDSASignatureMessageX962SHA256,(__bridge CFDataRef)payload,(__bridge CFDataRef)signature,&error);
  CFRelease(key); if(error)CFRelease(error); resolve(@(valid));
}
- (NSString *)controlled:(NSString *)handle {
  if (![handle isKindOfClass:NSString.class] || handle.length==0 || handle.length>1024) return nil;
  NSString *base=[NSSearchPathForDirectoriesInDomains(NSApplicationSupportDirectory,NSUserDomainMask,YES)firstObject]; NSString *root=[base stringByAppendingPathComponent:@"foundation"];
  NSFileManager *fm=NSFileManager.defaultManager; if ([[fm attributesOfItemAtPath:root error:nil][NSFileType]isEqual:NSFileTypeSymbolicLink])return nil;
  NSRegularExpression *rule=[NSRegularExpression regularExpressionWithPattern:@"^[A-Za-z0-9_][A-Za-z0-9._-]*$" options:0 error:nil]; NSString *current=root;
  for(NSString *part in [handle componentsSeparatedByString:@"/"]) { if([rule numberOfMatchesInString:part options:0 range:NSMakeRange(0,part.length)]!=1 || [part isEqual:@"."] || [part isEqual:@".."])return nil; current=[current stringByAppendingPathComponent:part]; if([[fm attributesOfItemAtPath:current error:nil][NSFileType]isEqual:NSFileTypeSymbolicLink])return nil; } return current;
}
RCT_EXPORT_METHOD(sha256:(NSString *)payload resolver:(RCTPromiseResolveBlock)resolve rejecter:(RCTPromiseRejectBlock)reject) {
  NSData *data=[payload isKindOfClass:NSString.class] ? [payload dataUsingEncoding:NSUTF8StringEncoding] : nil;
  if(!data || data.length>1048576) {reject(@"E_INVALID_REQUEST",@"Invalid digest payload",nil);return;}
  unsigned char bytes[CC_SHA256_DIGEST_LENGTH]; CC_SHA256(data.bytes,(CC_LONG)data.length,bytes);
  NSMutableString *hash=[NSMutableString new];for(NSUInteger i=0;i<CC_SHA256_DIGEST_LENGTH;i++)[hash appendFormat:@"%02x",bytes[i]];
  resolve(hash);
}
- (NSData *)integrityPayload:(NSString *)scope payload:(NSString *)payload {
  if (![scope isKindOfClass:NSString.class] || scope.length!=64 || ![payload isKindOfClass:NSString.class]) return nil;
  NSRegularExpression *rule=[NSRegularExpression regularExpressionWithPattern:@"^[a-f0-9]{64}$" options:0 error:nil];
  if ([rule numberOfMatchesInString:scope options:0 range:NSMakeRange(0,scope.length)]!=1) return nil;
  NSData *body=[payload dataUsingEncoding:NSUTF8StringEncoding]; if(!body || body.length>1048576)return nil;
  NSMutableData *data=[NSMutableData data]; uint8_t separator=0;
  for(NSString *part in @[@"foundation-release-state-v1",NSBundle.mainBundle.bundleIdentifier ?: @"app",scope]) { [data appendData:[part dataUsingEncoding:NSUTF8StringEncoding]];[data appendBytes:&separator length:1]; }
  [data appendData:body];return data;
}
- (NSData *)integrityKey:(NSString *)scope create:(BOOL)create status:(OSStatus *)status {
  NSString *service=[NSString stringWithFormat:@"foundation.integrity.%@.v1",NSBundle.mainBundle.bundleIdentifier ?: @"app"];
  NSMutableDictionary *query=[@{(__bridge id)kSecClass:(__bridge id)kSecClassGenericPassword,(__bridge id)kSecAttrService:service,(__bridge id)kSecAttrAccount:scope,(__bridge id)kSecAttrSynchronizable:@NO} mutableCopy];
  NSMutableDictionary *read=[query mutableCopy];read[(__bridge id)kSecReturnData]=@YES;read[(__bridge id)kSecMatchLimit]=(__bridge id)kSecMatchLimitOne;
  CFTypeRef found=NULL;*status=SecItemCopyMatching((__bridge CFDictionaryRef)read,&found);
  if(*status==errSecSuccess) { NSData *key=CFBridgingRelease(found);if(key.length!=32){*status=errSecDecode;return nil;}return key; }
  if(found)CFRelease(found);if(*status!=errSecItemNotFound || !create)return nil;
  NSMutableData *key=[NSMutableData dataWithLength:32];*status=SecRandomCopyBytes(kSecRandomDefault,key.length,key.mutableBytes);if(*status!=errSecSuccess)return nil;
  query[(__bridge id)kSecValueData]=key;query[(__bridge id)kSecAttrAccessible]=(__bridge id)kSecAttrAccessibleWhenUnlockedThisDeviceOnly;
  *status=SecItemAdd((__bridge CFDictionaryRef)query,NULL);
  if(*status==errSecDuplicateItem)return [self integrityKey:scope create:NO status:status];
  return *status==errSecSuccess ? key : nil;
}
RCT_EXPORT_METHOD(seal:(NSString *)scope payload:(NSString *)payload resolver:(RCTPromiseResolveBlock)resolve rejecter:(RCTPromiseRejectBlock)reject) {
  NSData *data=[self integrityPayload:scope payload:payload];if(!data){reject(@"E_INVALID_REQUEST",@"Invalid state seal input",nil);return;}
  OSStatus status;NSData *key=[self integrityKey:scope create:YES status:&status];if(!key){reject(@"E_SEAL",@"State integrity key unavailable",nil);return;}
  uint8_t tag[CC_SHA256_DIGEST_LENGTH];CCHmac(kCCHmacAlgSHA256,key.bytes,key.length,data.bytes,data.length,tag);
  resolve([[NSData dataWithBytes:tag length:sizeof(tag)]base64EncodedStringWithOptions:0]);
}
RCT_EXPORT_METHOD(verifySeal:(NSString *)scope payload:(NSString *)payload tag:(NSString *)tag resolver:(RCTPromiseResolveBlock)resolve rejecter:(RCTPromiseRejectBlock)reject) {
  NSData *data=[self integrityPayload:scope payload:payload];if(!data){reject(@"E_INVALID_REQUEST",@"Invalid state seal input",nil);return;}
  NSData *received=[tag isKindOfClass:NSString.class] && tag.length==44 ? [[NSData alloc]initWithBase64EncodedString:tag options:0] : nil;
  if(received.length!=32 || ![[received base64EncodedStringWithOptions:0]isEqual:tag]){resolve(@NO);return;}
  OSStatus status;NSData *key=[self integrityKey:scope create:NO status:&status];if(!key){if(status==errSecItemNotFound){resolve(@NO);return;}reject(@"E_SEAL",@"State integrity key unavailable",nil);return;}
  uint8_t expected[CC_SHA256_DIGEST_LENGTH];CCHmac(kCCHmacAlgSHA256,key.bytes,key.length,data.bytes,data.length,expected);
  const uint8_t *actual=(const uint8_t *)received.bytes;uint8_t different=0;for(NSUInteger i=0;i<sizeof(expected);i++)different|=expected[i]^actual[i];resolve(@(different==0));
}
RCT_EXPORT_METHOD(inspectFile:(NSString *)handle resolver:(RCTPromiseResolveBlock)resolve rejecter:(RCTPromiseRejectBlock)reject) {
  NSString *file=[self controlled:handle]; NSDictionary *attributes=file ? [NSFileManager.defaultManager attributesOfItemAtPath:file error:nil] : nil;
  if (!file || ![attributes[NSFileType]isEqual:NSFileTypeRegular] || [attributes[NSFileSize]unsignedLongLongValue]>512ULL*1024*1024) { reject(@"E_FILE",@"Invalid file handle",nil); return; }
  int fd=open(file.fileSystemRepresentation,O_RDONLY|O_NOFOLLOW); if(fd<0) { reject(@"E_FILE",@"File open failed",nil); return; }
  CC_SHA256_CTX context; CC_SHA256_Init(&context); uint8_t buffer[65536]; uint64_t size=0; BOOL failed=NO;
  while(YES) { ssize_t count=read(fd,buffer,sizeof(buffer)); if(count<0 && errno==EINTR)continue; if(count<0) {failed=YES;break;} if(count==0)break; size+=(uint64_t)count; if(size>512ULL*1024*1024) {failed=YES;break;} CC_SHA256_Update(&context,buffer,(CC_LONG)count); }
  close(fd); if(failed) {reject(@"E_FILE",@"File inspect failed",nil);return;}
  unsigned char bytes[CC_SHA256_DIGEST_LENGTH]; CC_SHA256_Final(bytes,&context); NSMutableString *hash=[NSMutableString new]; for(NSUInteger i=0;i<CC_SHA256_DIGEST_LENGTH;i++) [hash appendFormat:@"%02x",bytes[i]];
  resolve(@{@"size":@(size),@"sha256":hash});
}
@end
