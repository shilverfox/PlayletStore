#import <Foundation/Foundation.h>
#import "FoundationSessionDeepLinkCommitV1.h"
@interface PoisonKey:NSData
@property(nonatomic)NSUInteger touches;
@end
@implementation PoisonKey
-(NSUInteger)length{self.touches++;@throw [NSException exceptionWithName:@"Poison" reason:@"poison" userInfo:nil];}
-(const void*)bytes{self.touches++;@throw [NSException exceptionWithName:@"Poison" reason:@"poison" userInfo:nil];}
@end
int main(int argc,char **argv){@autoreleasepool{if(argc!=2)return 2;NSDictionary *input=[NSJSONSerialization JSONObjectWithData:[NSData dataWithContentsOfFile:@(argv[1])] options:NSJSONReadingMutableContainers error:nil];NSMutableArray *out=[NSMutableArray new];for(NSDictionary*c in input[@"cases"]){NSMutableDictionary *o=[@{@"id":c[@"id"]}mutableCopy];PoisonKey *poison=[PoisonKey new];@try{id s=c[@"scope"];FSDLF1::Scope scope(s[@"appId"],s[@"sessionInstallation"],s[@"inboxInstallation"]);NSMutableData *kb=[NSMutableData new];NSString *hex=c[@"keyHex"];for(NSUInteger i=0;i<hex.length;i+=2){unsigned int n=0;[[NSScanner scannerWithString:[hex substringWithRange:NSMakeRange(i,2)]]scanHexInt:&n];uint8_t b=n;[kb appendBytes:&b length:1];}NSData *key=[c[@"poisonKey"]boolValue]?poison:kb;
 if([c[@"op"]isEqual:@"namespace"])o[@"namespace"]=FSDLF1::Namespace(scope);
 else{FSDLC1::Candidate p;NSData *frame;if([c[@"op"]isEqual:@"seal"]){frame=FSDLC1::Seal(c[@"plan"],scope,key);p=FSDLC1::Open(frame,scope,key);o[@"frameBase64"]=[frame base64EncodedStringWithOptions:0];}else{frame=[[NSData alloc]initWithBase64EncodedString:c[@"frameBase64"] options:0];p=FSDLC1::Open(frame,scope,key);}
 o[@"canonicalBase64"]=[p->canonicalBytes()base64EncodedStringWithOptions:0];NSMutableData *b=[p->canonicalBytes()mutableCopy];memset(b.mutableBytes,0,b.length);NSMutableDictionary *j=[p->plan()mutableCopy];j[@"purpose"]=@"mutated";NSMutableData *cipher=[p->candidateCipher()mutableCopy];memset(cipher.mutableBytes,0,cipher.length);o[@"defensiveCopies"]=@([p->plan()[@"purpose"]isEqual:@"session-deep-link-commit-v1"]&&![p->canonicalBytes()isEqualToData:b]&&![p->candidateCipher()isEqualToData:cipher]);
 if(c[@"observation"]){auto d=p->assess(c[@"observation"]);o[@"publishRequired"]=@(d->publishRequired());o[@"enrollmentRequired"]=@(d->enrollmentRequired());o[@"remainingFloors"]=d->remainingFloors();}}
 o[@"ok"]=@YES;
 }@catch(NSException*e){o[@"ok"]=@NO;o[@"error"]=e.reason?:e.name;}o[@"keyTouches"]=@(poison.touches);[out addObject:o];}NSData *raw=[NSJSONSerialization dataWithJSONObject:@{@"target":@"macOS ObjC++/CryptoKit pure commit",@"observations":out} options:NSJSONWritingSortedKeys error:nil];fwrite(raw.bytes,1,raw.length,stdout);fputc('\n',stdout);return 0;}}
