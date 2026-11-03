// Shared synthetic backend fixture; all capture, approval and binding checks use real Session APIs.
export const source2EnrollmentFixture = String.raw`
// Explicit native oracle for this isolated synthetic source only. Backend IO
// runs outside FSLocked; ordinary login/refresh is never requested.
@interface ESourceProvider:NSObject<FoundationSessionSource2AuthenticationProvider>
@end
@implementation ESourceProvider
-(void)authenticate:(FoundationSessionAuthenticationRequest *)request completion:(FoundationSessionAuthenticationCompletion)completion {abort();}
-(void)validateExistingSource:(FoundationSessionSource2AuthenticationRequest *)request completion:(FoundationSessionAuthenticationCompletion)completion {
 if(getenv("SOURCE_PROVIDER_REJECT")){completion(nil);return;}
 NSString *pair=[NSString stringWithFormat:@"%C%C",(unichar)34,(unichar)92],*maximum=[@"" stringByPaddingToLength:16384 withString:pair startingAtIndex:0];
 BOOL standard=[request.accessToken isEqual:@"synthetic-access"] && [request.refreshToken isEqual:@"synthetic-refresh"];
 BOOL large=[request.accessToken isEqual:maximum] && [request.refreshToken isEqual:maximum];
 if(![request.accountId isEqual:@"synthetic-account"] || !(standard || large)){completion(nil);return;}
 completion([[FoundationSessionVerifiedAuthentication alloc]initWithAccountId:request.accountId accessToken:request.accessToken refreshToken:request.refreshToken expiresAt:request.expiresAt]);
}
@end
static FoundationSessionSource2Binding *ESourceBinding(void) {
 FoundationSessionSource2Capture *capture=FSLocked(^id(NSString *root) {
  NSData *key=FSRead([root stringByAppendingPathComponent:@"installation.secret"]),*raw=FSKeychainRead(FSHash(key));
  return [FoundationSessionSource2Capture captureApplicationId:NSBundle.mainBundle.bundleIdentifier cipher:raw source:FSDecodeCipher(raw,key,FSHash(key))];
 });
 dispatch_semaphore_t done=dispatch_semaphore_create(0);__block FoundationSessionSource2Approval *approval=nil;
 FoundationSessionSource2Authorize([ESourceProvider new],capture,^(FoundationSessionSource2Approval *value,NSString *){approval=value;dispatch_semaphore_signal(done);});
 FMCRequire(dispatch_semaphore_wait(done,dispatch_time(DISPATCH_TIME_NOW,5*NSEC_PER_SEC))==0 && approval);
 return FSLocked(^id(NSString *root) {
  NSData *key=FSRead([root stringByAppendingPathComponent:@"installation.secret"]),*raw=FSKeychainRead(FSHash(key));
  FoundationSessionSource2Capture *actual=[FoundationSessionSource2Capture captureApplicationId:NSBundle.mainBundle.bundleIdentifier cipher:raw source:FSDecodeCipher(raw,key,FSHash(key))];
  return [[approval claimCurrent:actual]normalized:actual];
 });
}
static FoundationSessionSource2Binding *ESourceBindingFor(NSString *action) {
 BOOL required=[action isEqual:@"prepare"] || [action isEqual:@"enroll-prepare"];
 if([action isEqual:@"enroll-resume"]) required=[FSLocked(^id(NSString *root){
   NSData *key=FSRead([root stringByAppendingPathComponent:@"installation.secret"]);
   FSCK1BuildContext context;context.appId=NSBundle.mainBundle.bundleIdentifier;context.installation=FSHash(key);context.accessGroup=[@"LOCALTEST." stringByAppendingString:context.appId];context.appIdentifierPrefix=@"LOCALTEST";context.signingPolicyHash=[@"1" stringByPaddingToLength:64 withString:@"1" startingAtIndex:0];context.configurationEnabled=YES;
   FSCK1Provider provider(context);return @(provider.discoverApp()[@"latch"]==NSNull.null);
 })boolValue];
 return required?ESourceBinding():nil;
}
`;
