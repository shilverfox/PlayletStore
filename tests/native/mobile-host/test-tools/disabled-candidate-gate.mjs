// Compile isolation for OLD primitive harnesses only. This is deliberately NOT
// evidence for the real early gate: every call rejects unless compiled disabled.
export const disabledCandidateGateKotlin = String.raw`
internal object FoundationCandidateEnrollmentGateV1 {
 private fun disabled(){check(!BuildConfig.FOUNDATION_CANDIDATE_KEY_PROVIDER_ENABLED){"Real native gate required"}}
 fun preBootCheck(context:android.content.Context){disabled()}
 fun beforeSessionLock(context:android.content.Context){disabled()}
 fun beforeLegacyAccess(context:android.content.Context){disabled()}
 fun beforeFreshMaterial(context:android.content.Context){disabled()}
 fun hasSchema3(context:android.content.Context,store:FoundationSessionStore):Boolean{disabled();return false}
}
`;
