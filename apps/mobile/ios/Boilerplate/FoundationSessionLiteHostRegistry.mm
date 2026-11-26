#import "FoundationSessionLiteHostRegistry.h"

#include <mutex>

namespace {

std::mutex &RegistryMutex() {
  static std::mutex mutex;
  return mutex;
}

id<FSLAuthenticationProvider> gRegisteredProvider = nil;
FSLAuthenticationProviderFactory gRegisteredFactory = nil;
NSString *gRegisteredNetworkOrigin = nil;
BOOL gHasRegistration = NO;

}  // namespace

@implementation FoundationSessionLiteHostRegistry

+ (void)registerAuthenticationProvider:(nullable id<FSLAuthenticationProvider>)provider
                         networkOrigin:(nullable NSString *)networkOrigin {
  std::lock_guard<std::mutex> lock(RegistryMutex());
  gRegisteredProvider = provider;
  gRegisteredFactory = nil;
  gRegisteredNetworkOrigin = [networkOrigin copy];
  gHasRegistration = (provider != nil || gRegisteredNetworkOrigin.length > 0);
}

+ (void)registerAuthenticationProviderFactory:(nullable FSLAuthenticationProviderFactory)factory
                                networkOrigin:(nullable NSString *)networkOrigin {
  std::lock_guard<std::mutex> lock(RegistryMutex());
  gRegisteredProvider = nil;
  gRegisteredFactory = [factory copy];
  gRegisteredNetworkOrigin = [networkOrigin copy];
  gHasRegistration = (gRegisteredFactory != nil || gRegisteredNetworkOrigin.length > 0);
}

+ (nullable id<FSLAuthenticationProvider>)resolveAuthenticationProvider {
  FSLAuthenticationProviderFactory factoryToInvoke = nil;
  {
    std::lock_guard<std::mutex> lock(RegistryMutex());
    if (gRegisteredProvider != nil) {
      return gRegisteredProvider;
    }
    factoryToInvoke = gRegisteredFactory;
  }

  if (factoryToInvoke == nil) {
    return nil;
  }

  id<FSLAuthenticationProvider> created = factoryToInvoke();
  std::lock_guard<std::mutex> lock(RegistryMutex());
  if (gRegisteredProvider == nil && gRegisteredFactory == factoryToInvoke) {
    gRegisteredProvider = created;
  }
  return gRegisteredProvider ?: created;
}

+ (nullable NSString *)registeredNetworkOrigin {
  std::lock_guard<std::mutex> lock(RegistryMutex());
  return [gRegisteredNetworkOrigin copy];
}

+ (BOOL)hasRegistration {
  std::lock_guard<std::mutex> lock(RegistryMutex());
  return gHasRegistration;
}

+ (void)resetForTesting {
  std::lock_guard<std::mutex> lock(RegistryMutex());
  gRegisteredProvider = nil;
  gRegisteredFactory = nil;
  gRegisteredNetworkOrigin = nil;
  gHasRegistration = NO;
}

@end
