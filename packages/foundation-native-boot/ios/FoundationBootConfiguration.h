#pragma once
#import <Foundation/Foundation.h>

NS_ASSUME_NONNULL_BEGIN
/** Trusted synchronous native policy. Executed under every original Boot OS
 * lock, before ledger/key/service work. It must not reenter Boot or reverse the
 * Boot -> Session lock order. No React/JS setter exists. */
typedef void (^FoundationNativeBootPreflight)(void);

/** Install once before early native beginHostBoot. A different callback is
 * rejected; first use with no configuration freezes unavailable. Missing policy
 * is never silently replaced with a no-op. The host may explicitly opt into its
 * own native policy, but must preserve its enrollment checks on every call. */
FOUNDATION_EXPORT void
FoundationConfigureNativeBootPreflight(FoundationNativeBootPreflight preflight);
/** Native-only opt-in for durable scoped release failures. Configure before
 * host initialization; subsequent configuration must select the same value. */
FOUNDATION_EXPORT void FoundationConfigureReleaseFailureJournal(BOOL enabled);
NS_ASSUME_NONNULL_END
