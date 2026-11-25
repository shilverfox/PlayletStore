#import "PlayletDeepLinkParser.h"

#include <climits>
#include <cstdlib>

const NSInteger kPlayletDefaultMaxEpisode = 20;

static NSString *const kPlayletDeepLinkScheme = @"playletstore";
static NSString *const kPlayletDeepLinkHost = @"playlet";
static const NSUInteger kPlayletMaxIdLength = 64U;

static BOOL PlayletIsValidId(NSString *_Nullable playletId) {
  if (playletId.length == 0 || playletId.length > kPlayletMaxIdLength) {
    return NO;
  }
  for (NSUInteger i = 0; i < playletId.length; i++) {
    unichar c = [playletId characterAtIndex:i];
    BOOL ok = (c >= 'A' && c <= 'Z') || (c >= 'a' && c <= 'z') || (c >= '0' && c <= '9') ||
              c == '-' || c == '_';
    if (!ok) {
      return NO;
    }
  }
  return YES;
}

static BOOL PlayletParseStrictInteger(NSString *_Nullable raw, NSInteger *outValue) {
  if (raw.length == 0) {
    return NO;
  }
  const char *cstr = raw.UTF8String;
  if (cstr == NULL || cstr[0] == '\0') {
    return NO;
  }
  // Reject leading whitespace or '+' signs for strictness.
  if (cstr[0] != '-' && (cstr[0] < '0' || cstr[0] > '9')) {
    return NO;
  }
  char *endPtr = NULL;
  errno = 0;
  long long parsed = strtoll(cstr, &endPtr, 10);
  if (errno == ERANGE || endPtr == cstr || *endPtr != '\0') {
    return NO;
  }
  if (parsed < NSIntegerMin || parsed > NSIntegerMax) {
    return NO;
  }
  if (outValue != NULL) {
    *outValue = (NSInteger)parsed;
  }
  return YES;
}

@implementation PlayletDeepLinkRoute

- (instancetype)initWithPlayletId:(NSString *)playletId
                          episode:(NSInteger)episode
                episodeWasClamped:(BOOL)episodeWasClamped
                     canonicalURL:(NSURL *)canonicalURL {
  self = [super init];
  if (self != nil) {
    _playletId = [playletId copy];
    _episode = episode;
    _episodeWasClamped = episodeWasClamped;
    _canonicalURL = [canonicalURL copy];
  }
  return self;
}

- (id)copyWithZone:(nullable NSZone *)zone {
  (void)zone;
  return self;
}

- (BOOL)isEqual:(id)object {
  if (self == object) {
    return YES;
  }
  if (![object isKindOfClass:PlayletDeepLinkRoute.class]) {
    return NO;
  }
  PlayletDeepLinkRoute *other = (PlayletDeepLinkRoute *)object;
  return [_playletId isEqualToString:other.playletId] && _episode == other.episode &&
         _episodeWasClamped == other.episodeWasClamped &&
         [_canonicalURL isEqual:other.canonicalURL];
}

- (NSUInteger)hash {
  return _playletId.hash ^ (NSUInteger)_episode ^ (_episodeWasClamped ? 1U : 0U);
}

- (NSString *)description {
  return [NSString stringWithFormat:@"PlayletDeepLinkRoute(playletId=%@, episode=%ld, clamped=%@)",
                                    _playletId, (long)_episode, _episodeWasClamped ? @"YES" : @"NO"];
}

@end

@implementation PlayletDeepLinkParser

+ (BOOL)isPlayletSchemeURL:(nullable NSURL *)url {
  if (url == nil || url.scheme.length == 0) {
    return NO;
  }
  return [url.scheme.lowercaseString isEqualToString:kPlayletDeepLinkScheme];
}

+ (nullable PlayletDeepLinkRoute *)parseURL:(nullable NSURL *)url {
  return [self parseURL:url maxEpisode:kPlayletDefaultMaxEpisode];
}

+ (nullable PlayletDeepLinkRoute *)parseURL:(nullable NSURL *)url
                                 maxEpisode:(NSInteger)maxEpisode {
  if (url == nil) {
    return nil;
  }
  NSURLComponents *components = [NSURLComponents componentsWithURL:url
                                           resolvingAgainstBaseURL:NO];
  if (components == nil) {
    return nil;
  }
  if (![components.scheme.lowercaseString isEqualToString:kPlayletDeepLinkScheme]) {
    return nil;
  }
  if (components.user != nil || components.password != nil || components.port != nil) {
    return nil;
  }
  if (![components.host.lowercaseString isEqualToString:kPlayletDeepLinkHost]) {
    return nil;
  }

  NSString *rawPath = components.path;
  if (rawPath.length == 0 || ![rawPath hasPrefix:@"/"]) {
    return nil;
  }
  NSString *trimmedPath = [rawPath substringFromIndex:1];
  if ([trimmedPath hasSuffix:@"/"]) {
    trimmedPath = [trimmedPath substringToIndex:trimmedPath.length - 1];
  }
  // Reject multi-segment paths or invalid characters.
  if ([trimmedPath containsString:@"/"] || !PlayletIsValidId(trimmedPath)) {
    return nil;
  }

  NSInteger effectiveMax = maxEpisode >= 1 ? maxEpisode : kPlayletDefaultMaxEpisode;
  NSInteger episode = 1;
  BOOL episodeWasClamped = NO;

  for (NSURLQueryItem *item in components.queryItems ?: @[]) {
    if ([item.name isEqualToString:@"episode"]) {
      NSInteger parsedEpisode = 0;
      if (!PlayletParseStrictInteger(item.value, &parsedEpisode) || parsedEpisode < 1 ||
          parsedEpisode > effectiveMax) {
        episode = 1;
        episodeWasClamped = YES;
      } else {
        episode = parsedEpisode;
        episodeWasClamped = NO;
      }
      break;
    }
  }

  NSString *canonicalString =
      [NSString stringWithFormat:@"%@://%@/%@?episode=%ld", kPlayletDeepLinkScheme,
                                 kPlayletDeepLinkHost, trimmedPath, (long)episode];
  NSURL *canonicalURL = [NSURL URLWithString:canonicalString];
  if (canonicalURL == nil) {
    return nil;
  }
  return [[PlayletDeepLinkRoute alloc] initWithPlayletId:trimmedPath
                                                 episode:episode
                                       episodeWasClamped:episodeWasClamped
                                            canonicalURL:canonicalURL];
}

+ (nullable PlayletDeepLinkRoute *)parseURLString:(nullable NSString *)urlString {
  return [self parseURLString:urlString maxEpisode:kPlayletDefaultMaxEpisode];
}

+ (nullable PlayletDeepLinkRoute *)parseURLString:(nullable NSString *)urlString
                                       maxEpisode:(NSInteger)maxEpisode {
  if (![urlString isKindOfClass:NSString.class] || urlString.length == 0) {
    return nil;
  }
  NSURL *url = [NSURL URLWithString:urlString];
  if (url == nil) {
    return nil;
  }
  return [self parseURL:url maxEpisode:maxEpisode];
}

@end
