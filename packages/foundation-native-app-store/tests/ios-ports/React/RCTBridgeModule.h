#pragma once
#import <Foundation/Foundation.h>
#import <dispatch/dispatch.h>
typedef void(^RCTPromiseResolveBlock)(id);
typedef void(^RCTPromiseRejectBlock)(NSString*,NSString*,NSError*);
@protocol RCTBridgeModule @end
#define RCT_EXPORT_MODULE(name)
#define RCT_EXPORT_METHOD(method) - (void)method
