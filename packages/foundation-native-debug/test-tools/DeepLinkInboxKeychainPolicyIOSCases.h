#pragma once
#ifndef FOUNDATION_INBOX_KEYS_TEST_PORTS
#error "Host-only injected KeyProvider policy cases; never a production API"
#endif
#include <cmath>
#include <limits>
#include <cstring>
// Fail before any real SecItem or key generation call. These executable
// definitions resolve every default adapter symbol in this host runner.
static NSUInteger forbiddenSecItemCalls = 0, forbiddenRandomCalls = 0;
extern "C" OSStatus SecItemCopyMatching(CFDictionaryRef, CFTypeRef *) {
  forbiddenSecItemCalls++; return errSecInteractionNotAllowed;
}
extern "C" OSStatus SecItemAdd(CFDictionaryRef, CFTypeRef *) {
  forbiddenSecItemCalls++; return errSecInteractionNotAllowed;
}
extern "C" OSStatus SecItemUpdate(CFDictionaryRef, CFDictionaryRef) {
  forbiddenSecItemCalls++; return errSecInteractionNotAllowed;
}
extern "C" OSStatus SecItemDelete(CFDictionaryRef) {
  forbiddenSecItemCalls++; return errSecInteractionNotAllowed;
}
extern "C" int SecRandomCopyBytes(SecRandomRef, size_t, void *) {
  forbiddenRandomCalls++; return errSecInteractionNotAllowed;
}
static id PolicyNumber(CFNumberType type, const void *value) {
  return CFBridgingRelease(CFNumberCreate(kCFAllocatorDefault, type, value));
}
static id PolicyControl(CFTypeRef protection, SecAccessControlCreateFlags flags) {
  CFErrorRef error = nullptr;
  SecAccessControlRef control = SecAccessControlCreateWithFlags(
      kCFAllocatorDefault, protection, flags, &error);
  BOOL valid = control && !error;
  if (error) CFRelease(error);
  Need(valid);
  return CFBridgingRelease(control);
}
static void PolicySet(Model &m, id sync, id control) {
  for (NSMutableDictionary *row in m.rows) {
    if (sync) row[(__bridge id)kSecAttrSynchronizable] = sync;
    else [row removeObjectForKey:(__bridge id)kSecAttrSynchronizable];
    if (control) row[(__bridge id)kSecAttrAccessControl] = control;
    else [row removeObjectForKey:(__bridge id)kSecAttrAccessControl];
  }
}
static void PolicyAccept(Model &m) {
  NSUInteger count = m.rows.count;
  Need(m.provider()->observeExisting().phase() == Phase::Completed);
  Need(m.discover == 2 && m.loads == (int)(count * 2));
}
static void PolicyReject(Model &m) {
  Reject([&] { m.provider()->observeExisting(); });
  Need(m.discover == 1 && m.loads == 0);
}
static void PolicyMetadata(NSDictionary *v, NSDictionary *fixture,
                           id sync, id control, BOOL accept) {
  auto m = Complete(v, fixture);
  PolicySet(*m, sync, control);
  if (accept) PolicyAccept(*m); else PolicyReject(*m);
}
static void PolicyTransition(NSDictionary *v, NSDictionary *fixture,
                             id firstSync, id firstControl,
                             id secondSync, id secondControl) {
  auto m = Complete(v, fixture);
  PolicySet(*m, firstSync, firstControl);
  m->before = [=](Model &current) {
    if (current.calls == 7) PolicySet(current, secondSync, secondControl);
  };
  // Actual private snapshots compare canonical attributes and 32B materials.
  // Without normalization, changing the raw representation breaks this proof.
  PolicyAccept(*m);
}
static void RunAttributePolicyCases(NSDictionary *v, NSDictionary *fixture) {
  auto check = [=](id sync, id control, BOOL accept) {
    PolicyMetadata(v, fixture, sync, control, accept);
  };
  auto named = [](NSString *name, const std::function<void()> &body) {
    Case([@"attrs-policy-" stringByAppendingString:name], body);
  };
  named(@"bool-false-supported", [&] { check(@NO,nil,YES); });
  named(@"bool-true-rejected", [&] { check(@YES,nil,NO); });
  named(@"number-zero-supported", [&] { check(@0,nil,YES); });
  named(@"number-one-rejected", [&] { check(@1,nil,NO); });
  named(@"number-negative-rejected", [&] { check(@(-1),nil,NO); });
  named(@"unsigned-max-rejected", [&] { check(@(UINT64_MAX),nil,NO); });
  named(@"missing-sync-rejected", [&] { check(nil,nil,NO); });
  NSArray *wrongSync = @[@"0",@"false",NSNull.null,[NSData data],@{},@[]];
  for (NSUInteger n=0;n<wrongSync.count;n++)
    named([NSString stringWithFormat:@"sync-nonnumeric-%lu-rejected",(unsigned long)n], [=] { check(wrongSync[n],nil,NO); });
  named(@"decimal-zero-rejected", [&] { check([NSDecimalNumber decimalNumberWithString:@"0"],nil,NO); });
  named(@"decimal-nan-rejected", [&] { check(NSDecimalNumber.notANumber,nil,NO); });
  int8_t i8=0; int16_t i16=0; int32_t i32=0; int64_t i64=0; CFIndex index=0;
  NSArray *zeros = @[PolicyNumber(kCFNumberSInt8Type,&i8),PolicyNumber(kCFNumberSInt16Type,&i16),PolicyNumber(kCFNumberSInt32Type,&i32),PolicyNumber(kCFNumberSInt64Type,&i64),PolicyNumber(kCFNumberCFIndexType,&index)];
  for (NSUInteger n=0;n<zeros.count;n++)
    named([NSString stringWithFormat:@"integer-width-%lu-zero-supported",(unsigned long)n], [=] { check(zeros[n],nil,YES); });
  double floats[] = {0.0,-0.0,0.25,INFINITY,-INFINITY,NAN,std::numeric_limits<double>::denorm_min()};
  for (NSUInteger n=0;n<sizeof(floats)/sizeof(double);n++) {
    id value=PolicyNumber(kCFNumberDoubleType,&floats[n]);
    named([NSString stringWithFormat:@"floating-%lu-rejected",(unsigned long)n], [=] { Need(CFNumberIsFloatType((__bridge CFNumberRef)value)); check(value,nil,NO); });
  }
  id expected = PolicyControl(kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly,(SecAccessControlCreateFlags)0);
  named(@"missing-control-retains-prior-support", [&] { check(@NO,nil,YES); });
  named(@"public-expected-type", [&] { Need(CFGetTypeID((__bridge CFTypeRef)expected)==SecAccessControlGetTypeID()); check(@0,expected,YES); });
  named(@"public-default-equals-reconstructed", [&] { id second=PolicyControl(kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly,(SecAccessControlCreateFlags)0); Need(CFEqual((__bridge CFTypeRef)expected,(__bridge CFTypeRef)second)); PolicyTransition(v,fixture,@0,expected,@0,second); });
  NSArray *protections = @[(__bridge id)kSecAttrAccessibleAfterFirstUnlock,(__bridge id)kSecAttrAccessibleWhenUnlockedThisDeviceOnly,(__bridge id)kSecAttrAccessibleWhenUnlocked,(__bridge id)kSecAttrAccessibleWhenPasscodeSetThisDeviceOnly];
  for (NSUInteger n=0;n<protections.count;n++) {
    id control=PolicyControl((__bridge CFTypeRef)protections[n],(SecAccessControlCreateFlags)0);
    named([NSString stringWithFormat:@"different-protection-%lu-rejected",(unsigned long)n], [=] { check(@0,control,NO); });
  }
  SecAccessControlCreateFlags flags[] = {kSecAccessControlUserPresence,kSecAccessControlDevicePasscode,kSecAccessControlBiometryAny,kSecAccessControlBiometryCurrentSet,kSecAccessControlApplicationPassword,kSecAccessControlPrivateKeyUsage,(SecAccessControlCreateFlags)(kSecAccessControlBiometryAny|kSecAccessControlDevicePasscode|kSecAccessControlOr)};
  for (NSUInteger n=0;n<sizeof(flags)/sizeof(flags[0]);n++) {
    id control=PolicyControl(kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly,flags[n]);
    named([NSString stringWithFormat:@"nondefault-constraint-%lu-rejected",(unsigned long)n], [=] { check(@0,control,NO); });
  }
  NSArray *wrongControls = @[@"value",@0,@NO,NSNull.null,@{},@[],[NSData data]];
  for (NSUInteger n=0;n<wrongControls.count;n++)
    named([NSString stringWithFormat:@"control-wrong-type-%lu-rejected",(unsigned long)n], [=] { check(@0,wrongControls[n],NO); });
  named(@"equivalent-representations-across-two-observations", [&] { PolicyTransition(v,fixture,@NO,nil,@0,expected); });
  named(@"canonical-integer-default-equals-legacy", [&] { PolicyTransition(v,fixture,@0,expected,@NO,nil); });
  named(@"canonical-integer-missing-equals-legacy", [&] { PolicyTransition(v,fixture,@0,nil,@NO,nil); });
  named(@"canonical-boolean-default-equals-legacy", [&] { PolicyTransition(v,fixture,@NO,expected,@NO,nil); });
  for (NSString *field in @[(__bridge id)kSecAttrAccount,(__bridge id)kSecAttrService,(__bridge id)kSecAttrAccessible,(__bridge id)kSecAttrAccessGroup,(__bridge id)kSecClass]) {
    named([@"unrelated-guard-preserved-" stringByAppendingString:field], [=] { auto m=Complete(v,fixture); PolicySet(*m,@0,expected); m->rows[0][field]=[field isEqual:(__bridge id)kSecAttrAccessGroup]?@"":@"wrong"; if([field isEqual:(__bridge id)kSecAttrAccount])m->rows[0][field]=@0; PolicyReject(*m); });
  }
  named(@"account249-boundary-supported", [&] {
    auto m=Complete(v,fixture); NSString*b=FDIO2::Base(m->app);
    m->add([b stringByAppendingFormat:@".head-intent.%@.%@",v[@"installation"],v[@"frameHash"]],Hex(fixture[@"authKey"]));
    AddHead(*m,v,FDIC1::Max,v[@"frameHash"]);
    m->add([b stringByAppendingFormat:@".head-ready.%@",v[@"frameHash"]],Hex(fixture[@"authKey"]));
    Need([m->rows[6][(__bridge id)kSecAttrAccount]length]==249);
    PolicySet(*m,@0,expected); PolicyAccept(*m);
  });
  named(@"account250-rejected", [&] { auto m=Complete(v,fixture); PolicySet(*m,@0,expected); m->rows[0][(__bridge id)kSecAttrAccount]=[@"a" stringByPaddingToLength:250 withString:@"a" startingAtIndex:0]; PolicyReject(*m); });
  named(@"missing-sync-still-rejected", [&] { check(nil,expected,NO); });
  named(@"both-extra-constraints-and-sync-true-rejected", [&] { check(@YES,PolicyControl(kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly,kSecAccessControlUserPresence),NO); });
}
