// Included after the actual consumer policy in one native Foundation translation unit.
static void MustReject(void (^work)(void)) {
  BOOL rejected = NO;
  @try { work(); } @catch(NSException *error) { rejected = [error.reason isEqual:@"E_FRESH_BOOT_POLICY"]; }
  if (!rejected) abort();
}
int main(void) { @autoreleasepool {
  NSString *base = [NSTemporaryDirectory() stringByAppendingPathComponent:NSUUID.UUID.UUIDString];
  if (![NSFileManager.defaultManager createDirectoryAtPath:base withIntermediateDirectories:YES attributes:nil error:nil]) abort();
  @try {
    FreshCheckFilesystem(base);
    for (NSString *name in @[@"foundation-session-v2", @"foundation-candidate-keys-v1"]) {
      NSString *path = [base stringByAppendingPathComponent:name];
      [NSFileManager.defaultManager createDirectoryAtPath:path withIntermediateDirectories:NO attributes:nil error:nil];
      MustReject(^{FreshCheckFilesystem(base);}); [NSFileManager.defaultManager removeItemAtPath:path error:nil];
      [@"retained" writeToFile:path atomically:NO encoding:NSUTF8StringEncoding error:nil];
      MustReject(^{FreshCheckFilesystem(base);});
      if (![[NSString stringWithContentsOfFile:path encoding:NSUTF8StringEncoding error:nil] isEqual:@"retained"]) abort();
      [NSFileManager.defaultManager removeItemAtPath:path error:nil];
      if (symlink("missing", path.fileSystemRepresentation) != 0) abort();
      MustReject(^{FreshCheckFilesystem(base);}); unlink(path.fileSystemRepresentation);
      if (mkfifo(path.fileSystemRepresentation,0600) != 0) abort();
      MustReject(^{FreshCheckFilesystem(base);}); unlink(path.fileSystemRepresentation);
    }
    NSString *unknown = [base stringByAppendingPathComponent:@"foundation-session-future"];
    [NSFileManager.defaultManager createDirectoryAtPath:unknown withIntermediateDirectories:NO attributes:nil error:nil];
    MustReject(^{FreshCheckFilesystem(base);}); [NSFileManager.defaultManager removeItemAtPath:unknown error:nil];
    NSString *app=@"org.example.nativebootconsumer", *group=[@"LOCALTEST." stringByAppendingString:app];
    FreshCheckRows(@[], app, group);
    NSDictionary *row=@{(__bridge id)kSecAttrService:[@"foundation.native.boot.hmac.v1.org.example.nativebootconsumer." stringByAppendingString:[@"a" stringByPaddingToLength:64 withString:@"a" startingAtIndex:0]],(__bridge id)kSecAttrAccount:@"state",(__bridge id)kSecAttrAccessGroup:group,(__bridge id)kSecAttrSynchronizable:@NO};
    FreshCheckRows(@[row],app,group);
    MustReject(^{FreshCheckRows(@[row,row],app,group);});
    for(id key in @[(__bridge id)kSecAttrService,(__bridge id)kSecAttrAccount,(__bridge id)kSecAttrAccessGroup,(__bridge id)kSecAttrSynchronizable]) {
      NSMutableDictionary *bad=[row mutableCopy];[bad removeObjectForKey:key];MustReject(^{FreshCheckRows(@[bad],app,group);});
      bad=[row mutableCopy];bad[key]=@"unexpected";MustReject(^{FreshCheckRows(@[bad],app,group);});
    }
    puts("PASS actual Foundation/POSIX fresh-policy filesystem (directory/file/broken-symlink/FIFO/future root) and Keychain-attribute schema checks; no SecItem user-keychain query or Simulator claim");
  } @finally { [NSFileManager.defaultManager removeItemAtPath:base error:nil]; }
} return 0; }
