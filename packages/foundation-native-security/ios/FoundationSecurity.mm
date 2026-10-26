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
  NSData *data=CFBridgingRelease(result); NSString *value=[self credentialText:data];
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
// ASCII wire transport bypasses RN's NUL-terminated native string conversion.
// Calls stay on the existing methodQueue and reuse the original operation bodies.
// Foundation treats a leading BOM as encoding metadata even in a JSON string.
// A temporary ASCII prefix keeps every original code unit as data. The prefix
// never reaches persisted bytes, native operation arguments or the public wire.
- (NSString *)credentialText:(NSData *)data {
  NSMutableData *prefixed=[NSMutableData dataWithBytes:"x" length:1];
  [prefixed appendData:data];
  NSString *text=[[NSString alloc]initWithData:prefixed encoding:NSUTF8StringEncoding];
  return text ? [text substringFromIndex:1] : nil;
}
- (NSDictionary *)wireDictionary:(NSDictionary *)object {
  NSMutableDictionary *result=[NSMutableDictionary new];
  for(NSString *key in object) {
    if(![key isKindOfClass:NSString.class] || ![key hasPrefix:@"x"])return nil;
    id value=object[key];
    if([value isKindOfClass:NSString.class]) {
      if(![value hasPrefix:@"x"])return nil;
      value=[value substringFromIndex:1];
    }
    result[[key substringFromIndex:1]]=value;
  }
  return result;
}
- (id)wireJSON:(NSString *)input {
  NSMutableString *prefixed=[NSMutableString new];
  BOOL quoted=NO,escaped=NO;
  for(NSUInteger i=0;i<input.length;i++) {
    unichar unit=[input characterAtIndex:i];
    if(!quoted && unit=='"') { [prefixed appendString:@"\"x"];quoted=YES;escaped=NO;continue; }
    [prefixed appendFormat:@"%C",unit];
    if(quoted) {
      if(escaped)escaped=NO;
      else if(unit=='\\')escaped=YES;
      else if(unit=='"')quoted=NO;
    }
  }
  // Foundation still owns all JSON grammar, type and escape validation.
  id parsed=[NSJSONSerialization JSONObjectWithData:[prefixed dataUsingEncoding:NSUTF8StringEncoding] options:NSJSONReadingFragmentsAllowed error:nil];
  if([parsed isKindOfClass:NSString.class])return [parsed hasPrefix:@"x"] ? [parsed substringFromIndex:1] : nil;
  if(![parsed isKindOfClass:NSDictionary.class])return parsed;
  NSMutableDictionary *frame=[[self wireDictionary:parsed]mutableCopy];
  if([frame[@"arguments"]isKindOfClass:NSDictionary.class]) {
    NSDictionary *arguments=[self wireDictionary:frame[@"arguments"]];
    if(!arguments)return nil;
    frame[@"arguments"]=arguments;
  }
  return frame;
}
- (BOOL)wireString:(NSString *)value {
  for (NSUInteger index=0;index<value.length;index++) {
    unichar unit=[value characterAtIndex:index];
    if (CFStringIsSurrogateHighCharacter(unit)) {
      if (++index>=value.length || !CFStringIsSurrogateLowCharacter([value characterAtIndex:index])) return NO;
    } else if (CFStringIsSurrogateLowCharacter(unit)) return NO;
  }
  return YES;
}
// Called after the Foundation parser and flat frame/schema validation.
// Track decoded key names, including escaped spellings, without parsing values twice.
- (BOOL)wireUniqueKeys:(NSString *)input {
  NSMutableArray<NSMutableSet *> *objects=[NSMutableArray new];
  NSMutableArray<NSNumber *> *expects=[NSMutableArray new];
  for(NSUInteger i=0;i<input.length;i++) {
    unichar unit=[input characterAtIndex:i];
    if(unit=='{'){[objects addObject:[NSMutableSet new]];[expects addObject:@YES];}
    else if(unit=='}'){if(objects.count==0)return NO;[objects removeLastObject];[expects removeLastObject];}
    else if(unit==',' && objects.count)expects[expects.count-1]=@YES;
    else if(unit==':' && objects.count)expects[expects.count-1]=@NO;
    else if(unit=='"') {
      NSUInteger start=i;BOOL ended=NO;
      while(++i<input.length){unichar next=[input characterAtIndex:i];if(next=='\\'){i++;continue;}if(next=='"'){ended=YES;break;}}
      if(!ended)return NO;
      if(objects.count && expects.lastObject.boolValue) {
        NSString *fragment=[input substringWithRange:NSMakeRange(start,i-start+1)];
        id key=[self wireJSON:fragment];
        if(![key isKindOfClass:NSString.class] || [objects.lastObject containsObject:key])return NO;
        [objects.lastObject addObject:key];
      }
    }
  }
  return objects.count==0;
}
- (NSString *)wireResponse:(id)value {
  NSData *data=[NSJSONSerialization dataWithJSONObject:@{@"protocolVersion":@1,@"value":value?:NSNull.null} options:0 error:nil];
  if(!data)return nil;
  NSString *json=[[NSString alloc]initWithData:data encoding:NSUTF8StringEncoding];
  NSMutableString *ascii=[NSMutableString new];
  for(NSUInteger i=0;i<json.length;i++){unichar unit=[json characterAtIndex:i];if(unit<32 || unit>126)[ascii appendFormat:@"\\u%04x",unit];else[ascii appendFormat:@"%C",unit];}
  return ascii;
}
RCT_EXPORT_METHOD(executeEncoded:(NSString *)input resolver:(RCTPromiseResolveBlock)resolve rejecter:(RCTPromiseRejectBlock)reject) {
  void(^invalid)(void)=^{reject(@"E_INVALID_REQUEST",@"Invalid encoded security request",nil);};
  if(![input isKindOfClass:NSString.class] || input.length>6*1048576+4096){invalid();return;}
  for(NSUInteger i=0;i<input.length;i++)if([input characterAtIndex:i]<32 || [input characterAtIndex:i]>126){invalid();return;}
  id frame=[self wireJSON:input];
  if(![frame isKindOfClass:NSDictionary.class] || ![[NSSet setWithArray:[frame allKeys]]isEqual:[NSSet setWithArray:@[@"protocolVersion",@"operation",@"arguments"]]]){invalid();return;}
  id version=frame[@"protocolVersion"],operation=frame[@"operation"],args=frame[@"arguments"];
  if(![version isKindOfClass:NSNumber.class] || CFGetTypeID((__bridge CFTypeRef)version)==CFBooleanGetTypeID() || [version doubleValue]!=1.0 || ![operation isKindOfClass:NSString.class] || ![args isKindOfClass:NSDictionary.class]){invalid();return;}
  NSDictionary *schemas=@{@"read":@[@"namespace",@"key"],@"delete":@[@"namespace",@"key"],@"write":@[@"namespace",@"key",@"value"],@"verify":@[@"algorithm",@"payload",@"signature",@"publicKey"],@"sha256":@[@"payload"],@"inspectFile":@[@"handle"],@"seal":@[@"scope",@"payload"],@"verifySeal":@[@"scope",@"payload",@"tag"]};
  NSArray *fields=schemas[operation];
  if(!fields || ![[NSSet setWithArray:[args allKeys]]isEqual:[NSSet setWithArray:fields]]){invalid();return;}
  for(NSString *field in fields)if(![args[field]isKindOfClass:NSString.class] || ![self wireString:args[field]]){invalid();return;}
  if(![self wireUniqueKeys:input]){invalid();return;}
  RCTPromiseResolveBlock response=^(id value){NSString *encoded=[self wireResponse:value];if(!encoded){reject(@"E_INVALID_REQUEST",@"Invalid encoded security response",nil);return;}resolve(encoded);};
  if([operation isEqual:@"read"])[self read:args[@"namespace"] key:args[@"key"] resolver:response rejecter:reject];
  else if([operation isEqual:@"write"])[self write:args[@"namespace"] key:args[@"key"] value:args[@"value"] resolver:response rejecter:reject];
  else if([operation isEqual:@"delete"])[self delete:args[@"namespace"] key:args[@"key"] resolver:response rejecter:reject];
  else if([operation isEqual:@"sha256"])[self sha256:args[@"payload"] resolver:response rejecter:reject];
  else if([operation isEqual:@"inspectFile"])[self inspectFile:args[@"handle"] resolver:response rejecter:reject];
  else if([operation isEqual:@"seal"])[self seal:args[@"scope"] payload:args[@"payload"] resolver:response rejecter:reject];
  else if([operation isEqual:@"verifySeal"])[self verifySeal:args[@"scope"] payload:args[@"payload"] tag:args[@"tag"] resolver:response rejecter:reject];
  else if([operation isEqual:@"verify"])[self verify:args resolver:response rejecter:reject];
}

@end
