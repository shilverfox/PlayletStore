#pragma once

#import <Foundation/Foundation.h>

NS_ASSUME_NONNULL_BEGIN

/// Default maximum episode count for PlayletStore playlets (PRD v1.0.0: 1..20).
FOUNDATION_EXPORT const NSInteger kPlayletDefaultMaxEpisode;

/// Validated route parsed from a `playletstore://playlet/<id>?episode=<n>` URL.
@interface PlayletDeepLinkRoute : NSObject <NSCopying>

@property(nonatomic, copy, readonly) NSString *playletId;
@property(nonatomic, assign, readonly) NSInteger episode;
@property(nonatomic, assign, readonly) BOOL episodeWasClamped;
@property(nonatomic, copy, readonly) NSURL *canonicalURL;

- (instancetype)init NS_UNAVAILABLE;
- (instancetype)initWithPlayletId:(NSString *)playletId
                          episode:(NSInteger)episode
                episodeWasClamped:(BOOL)episodeWasClamped
                     canonicalURL:(NSURL *)canonicalURL NS_DESIGNATED_INITIALIZER;

@end

/// Strict validator and parser for `playletstore://playlet/<id>?episode=<n>` deep links.
@interface PlayletDeepLinkParser : NSObject

+ (BOOL)isPlayletSchemeURL:(nullable NSURL *)url;

+ (nullable PlayletDeepLinkRoute *)parseURL:(nullable NSURL *)url;

+ (nullable PlayletDeepLinkRoute *)parseURL:(nullable NSURL *)url
                                 maxEpisode:(NSInteger)maxEpisode;

+ (nullable PlayletDeepLinkRoute *)parseURLString:(nullable NSString *)urlString;

+ (nullable PlayletDeepLinkRoute *)parseURLString:(nullable NSString *)urlString
                                       maxEpisode:(NSInteger)maxEpisode;

@end

NS_ASSUME_NONNULL_END
