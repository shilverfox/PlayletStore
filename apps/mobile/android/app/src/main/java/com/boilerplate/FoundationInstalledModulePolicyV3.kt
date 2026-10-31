package com.boilerplate

/** Thin compiled host configuration; all verification lives in the reusable SDK. */
internal object FoundationInstalledModulePolicyV3 {
  fun forContext(context: android.content.Context) =
      org.foundation.session.FoundationInstalledModulePolicyV3.forContext(
          context, BuildConfig.FOUNDATION_INTERNAL_HOST, BuildConfig.BUILD_TYPE == "production")
}
