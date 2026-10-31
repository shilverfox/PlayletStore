#import <UIKit/UIKit.h>
#import <AVFoundation/AVFoundation.h>
@interface FoundationNativeScannerViewController
    : UIViewController <AVCaptureMetadataOutputObjectsDelegate>
- (instancetype)initWithCompletion:(void (^)(NSString *value, NSString *errorCode))completion;
- (void)cancelAndDrainWithCode:(NSString *)code;
- (void)cancelWithCode:(NSString *)code;
@end
