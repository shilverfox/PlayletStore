#import "FoundationDeepLinkInboxKeychainV1.h"
#include <cstdio>
static NSUInteger forbidden=0;
extern "C" OSStatus SecItemCopyMatching(CFDictionaryRef,CFTypeRef*){forbidden++;return errSecInteractionNotAllowed;}
extern "C" OSStatus SecItemAdd(CFDictionaryRef,CFTypeRef*){forbidden++;return errSecInteractionNotAllowed;}
extern "C" OSStatus SecItemUpdate(CFDictionaryRef,CFDictionaryRef){forbidden++;return errSecInteractionNotAllowed;}
extern "C" OSStatus SecItemDelete(CFDictionaryRef){forbidden++;return errSecInteractionNotAllowed;}
extern "C" int SecRandomCopyBytes(SecRandomRef,size_t,void*){forbidden++;return errSecInteractionNotAllowed;}
static void Need(bool b){if(!b)@throw [NSException exceptionWithName:@"HOST_ASSERT" reason:@"assert" userInfo:nil];}
static void Rejected(const std::function<void()> &f){bool rejected=false;@try{f();}@catch(NSException*e){Need(![e.name isEqual:@"HOST_ASSERT"]);Need([@[@"E_INBOX_KEY_STATE_BLOCKED",@"E_INBOX_BOOTSTRAP_UNKNOWN",@"INJECTED_ADD_THROW"] containsObject:e.reason]);rejected=true;}Need(rejected);}
struct Fixture {
 int adds=0,randoms=0,creates=0; int mode=0;
 NSData *__strong retained=nil;
 SecAccessControlRef held=nullptr;
 CFIndex heldBaseline=0;
 NSError *__weak errorWatch=nil;
 Fixture(){held=SecAccessControlCreateWithFlags(kCFAllocatorDefault,kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly,(SecAccessControlCreateFlags)0,nullptr);Need(held);heldBaseline=CFGetRetainCount(held);}
 ~Fixture(){CFRelease(held);}
 FDIO2::Keychain::CreateAccessControlPort factory(){return [this](CFAllocatorRef a,CFTypeRef protection,SecAccessControlCreateFlags flags,CFErrorRef*out){creates++;Need(a==kCFAllocatorDefault&&CFEqual(protection,kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly)&&flags==0&&out&&!*out);if(mode==1)return (SecAccessControlRef)nullptr;if(mode==2||mode==3){@autoreleasepool{NSError *e=[[NSError alloc]initWithDomain:@"HOST_ONLY" code:17 userInfo:nil];errorWatch=e;*out=(CFErrorRef)CFBridgingRetain(e);}return mode==3?(SecAccessControlRef)CFRetain(held):(SecAccessControlRef)nullptr;}return (SecAccessControlRef)CFRetain(held);};}
 std::shared_ptr<FDIO2::Keychain> chain(bool injected=true){return FDIO2::Keychain::SyntheticForBootstrap(@"com.foundation.writer.host",[](CFDictionaryRef,CFTypeRef*){Need(false);return errSecInteractionNotAllowed;},[this](CFDictionaryRef raw){adds++;NSDictionary*q=(__bridge NSDictionary*)raw;Need(q.count==7&&q[(__bridge id)kSecAttrAccessible]==nil);id acl=q[(__bridge id)kSecAttrAccessControl];Need(acl&&CFGetTypeID((__bridge CFTypeRef)acl)==SecAccessControlGetTypeID()&&CFEqual((__bridge CFTypeRef)acl,held));Need([q[(__bridge id)kSecClass]isEqual:(__bridge id)kSecClassGenericPassword]&&[q[(__bridge id)kSecAttrService]isEqual:FDIO2::Service(@"com.foundation.writer.host")]&&[q[(__bridge id)kSecAttrAccount]isEqual:@"host.account"]);id sync=q[(__bridge id)kSecAttrSynchronizable];Need(CFGetTypeID((__bridge CFTypeRef)sync)==CFBooleanGetTypeID()&&!CFBooleanGetValue((CFBooleanRef)sync)&&[q[(__bridge id)kSecUseDataProtectionKeychain]isEqual:@YES]);retained=q[(__bridge id)kSecValueData];Need(retained.length==32);for(NSUInteger i=0;i<32;i++)Need(((const uint8_t*)retained.bytes)[i]==i+1);if(mode==5)return errSecDuplicateItem;if(mode==6)@throw [NSException exceptionWithName:@"INJECTED" reason:@"INJECTED_ADD_THROW" userInfo:nil];return errSecSuccess;},[this](void*b,size_t n){randoms++;Need(n==32);for(size_t i=0;i<n;i++)((uint8_t*)b)[i]=i+1;return mode==4?errSecNotAvailable:errSecSuccess;},injected?factory():FDIO2::Keychain::CreateAccessControlPort{});}
 void append(bool injected=true, NSString *account=@"host.account") { NSException *failure=nil; @autoreleasepool { @try { chain(injected)->SyntheticAppendIndependent(account); } @catch(NSException *e) { failure=e; } } if(failure) @throw failure; }
 void balanced(){Need(CFGetRetainCount(held)==heldBaseline&&errorWatch==nil);}
 void wiped(){Need(retained.length==32);for(NSUInteger i=0;i<32;i++)Need(((const uint8_t*)retained.bytes)[i]==0);}
};
int main(int argc,char**argv){@autoreleasepool{Need(argc==2);NSMutableArray *cases=[NSMutableArray array];auto test=[&](NSString*n,const std::function<void()>&f){@autoreleasepool{f();[cases addObject:n];fprintf(stderr,"CASE_PASS %s\n",n.UTF8String);}};
 test(@"public-default-writer-exact-ACL-no-accessible-and-finally-wipe",[]{Fixture f;f.append(false);Need(f.adds==1&&f.randoms==1&&f.creates==0);f.wiped();f.balanced();});
 test(@"injected-factory-exact-protection-zero-flags-and-release",[]{Fixture f;f.append();Need(f.creates==1&&f.adds==1);f.wiped();f.balanced();});
 for(int mode=1;mode<=3;mode++)test([NSString stringWithFormat:@"factory-failure-%d-no-add-error-and-ACL-balanced",mode],[=]{Fixture f;f.mode=mode;Rejected([&]{f.append();});Need(f.creates==1&&f.randoms==1&&f.adds==0);f.balanced();});
 test(@"random-failure-before-factory-no-add",[]{Fixture f;f.mode=4;Rejected([&]{f.append();});Need(f.randoms==1&&f.creates==0&&f.adds==0);f.balanced();});
 for(int mode=5;mode<=6;mode++)test([NSString stringWithFormat:@"add-failure-%d-finally-wipes-and-releases",mode],[=]{Fixture f;f.mode=mode;Rejected([&]{f.append();});Need(f.adds==1&&f.creates==1);f.wiped();f.balanced();});
 test(@"invalid-account-before-random-factory-add",[]{Fixture f;Rejected([&]{f.append(true,[@"x" stringByPaddingToLength:250 withString:@"x" startingAtIndex:0]);});Need(f.creates==0&&f.randoms==0&&f.adds==0);f.balanced();});
 Need(forbidden==0);NSDictionary*out=@{@"passed":@(cases.count),@"cases":cases,@"forbiddenCalls":@(forbidden),@"realKeychain":@NO,@"actualIOSSDK":@NO,@"device":@NO,@"roundtripProven":@NO,@"factoryFailureWipeObserved":@NO,@"addPathWipeObserved":@YES};Need([[NSJSONSerialization dataWithJSONObject:out options:NSJSONWritingSortedKeys error:nil]writeToFile:[NSString stringWithUTF8String:argv[1]] atomically:NO]);}}
