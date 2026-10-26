#pragma once
#import <Foundation/Foundation.h>
// Capture opaque task OBJECTS at retirement, never defer an owner/request-id lookup.
// An identical owner string/request id may legitimately belong to a later identity.
static inline NSArray *FDCaptureOwnerObjects(NSArray *objects, NSArray *owners, NSDictionary *(^ownerOf)(id object)) {
  NSMutableArray *captured=[NSMutableArray new];for(id object in objects)if([owners containsObject:ownerOf(object)])[captured addObject:object];return captured;
}
static inline BOOL FDRemoveExactObject(NSMutableDictionary *objects, NSString *key, id captured) {
  if(objects[key]!=captured)return NO;[objects removeObjectForKey:key];return YES;
}
