package org.foundation.biometrics

import android.content.Context
import android.os.Build
import android.os.Debug
import androidx.biometric.BiometricManager
import androidx.biometric.BiometricPrompt
import androidx.core.content.ContextCompat
import androidx.fragment.app.FragmentActivity
import java.io.File
import java.util.concurrent.atomic.AtomicLong

data class BiometricAuthRequestPayload(
    val reason: String,
    val userId: String,
    val sessionEpoch: Long,
    val allowDevicePasscodeFallback: Boolean = false,
    val requireLowRisk: Boolean = false,
)

data class BiometricAuthResultPayload(
    val ok: Boolean,
    val kind: String? = null,
    val errorCode: String? = null,
    val message: String? = null,
)

/**
 * Android tri-platform biometrics & device risk bridge backed by AndroidX BiometricPrompt.
 * Enforces session-epoch isolation so an account switch cancels any in-flight biometric prompt.
 */
class FoundationBiometricsBridge(
    private val context: Context,
) {
    private val currentEpoch = AtomicLong(0L)

    @Volatile
    private var activePrompt: BiometricPrompt? = null

    fun getSessionEpoch(): Long = currentEpoch.get()

    fun onSessionChanged(epoch: Long) {
        currentEpoch.set(epoch)
        val prompt = activePrompt
        activePrompt = null
        prompt?.cancelAuthentication()
    }

    fun getAvailableBiometricKind(): String {
        val manager = BiometricManager.from(context)
        val status = manager.canAuthenticate(BiometricManager.Authenticators.BIOMETRIC_STRONG)
        return if (status == BiometricManager.BIOMETRIC_SUCCESS) {
            "fingerprint"
        } else {
            "none"
        }
    }

    fun collectRiskSignals(): List<String> {
        val signals = mutableListOf<String>()

        if (isDeviceRooted()) {
            signals.add("rooted")
        }
        if (isHookFrameworkDetected()) {
            signals.add("hook_detected")
        }
        if (Debug.isDebuggerConnected() || Debug.waitingForDebugger()) {
            signals.add("debugger_attached")
        }
        if (isRunningOnEmulator()) {
            signals.add("emulator")
        }

        return signals
    }

    fun authenticate(
        activity: FragmentActivity,
        request: BiometricAuthRequestPayload,
        callback: (BiometricAuthResultPayload) -> Unit,
    ) {
        val expectedEpoch = currentEpoch.get()
        if (request.sessionEpoch != expectedEpoch) {
            callback(
                BiometricAuthResultPayload(
                    ok = false,
                    errorCode = ERROR_EPOCH_STALE,
                    message = "Session epoch mismatch: expected $expectedEpoch, got ${request.sessionEpoch}",
                ),
            )
            return
        }

        if (request.requireLowRisk) {
            val signals = collectRiskSignals()
            if (signals.isNotEmpty()) {
                callback(
                    BiometricAuthResultPayload(
                        ok = false,
                        errorCode = ERROR_RISK_ENVIRONMENT_BLOCKED,
                        message = "Risk environment blocked: ${signals.joinToString(",")}",
                    ),
                )
                return
            }
        }

        val kind = getAvailableBiometricKind()
        if (kind == "none" && !request.allowDevicePasscodeFallback) {
            callback(
                BiometricAuthResultPayload(
                    ok = false,
                    errorCode = ERROR_UNAVAILABLE,
                    message = "Biometric authentication is unavailable on this device",
                ),
            )
            return
        }

        val executor = ContextCompat.getMainExecutor(activity)
        val prompt = BiometricPrompt(
            activity,
            executor,
            object : BiometricPrompt.AuthenticationCallback() {
                override fun onAuthenticationSucceeded(result: BiometricPrompt.AuthenticationResult) {
                    activePrompt = null
                    if (currentEpoch.get() != request.sessionEpoch) {
                        callback(
                            BiometricAuthResultPayload(
                                ok = false,
                                errorCode = ERROR_EPOCH_STALE,
                                message = "Session changed while biometric prompt was active",
                            ),
                        )
                        return
                    }
                    callback(BiometricAuthResultPayload(ok = true, kind = kind))
                }

                override fun onAuthenticationError(errorCode: Int, errString: CharSequence) {
                    activePrompt = null
                    if (currentEpoch.get() != request.sessionEpoch) {
                        callback(
                            BiometricAuthResultPayload(
                                ok = false,
                                errorCode = ERROR_EPOCH_STALE,
                                message = "Session changed while biometric prompt was active",
                            ),
                        )
                        return
                    }
                    val mapped = when (errorCode) {
                        BiometricPrompt.ERROR_LOCKOUT,
                        BiometricPrompt.ERROR_LOCKOUT_PERMANENT,
                        -> ERROR_LOCKED_OUT

                        BiometricPrompt.ERROR_USER_CANCELED,
                        BiometricPrompt.ERROR_NEGATIVE_BUTTON,
                        BiometricPrompt.ERROR_CANCELED,
                        -> ERROR_CANCELLED

                        else -> ERROR_UNAVAILABLE
                    }
                    callback(
                        BiometricAuthResultPayload(
                            ok = false,
                            errorCode = mapped,
                            message = errString.toString(),
                        ),
                    )
                }
            },
        )

        val authenticators = if (request.allowDevicePasscodeFallback) {
            BiometricManager.Authenticators.BIOMETRIC_STRONG or
                BiometricManager.Authenticators.DEVICE_CREDENTIAL
        } else {
            BiometricManager.Authenticators.BIOMETRIC_STRONG
        }

        val promptInfoBuilder = BiometricPrompt.PromptInfo.Builder()
            .setTitle(request.reason)
            .setAllowedAuthenticators(authenticators)

        if (!request.allowDevicePasscodeFallback) {
            promptInfoBuilder.setNegativeButtonText("Cancel")
        }

        activePrompt = prompt
        prompt.authenticate(promptInfoBuilder.build())
    }

    private fun isDeviceRooted(): Boolean {
        val buildTags = Build.TAGS
        if (buildTags != null && buildTags.contains("test-keys")) {
            return true
        }
        return SU_PATHS.any { path -> File(path).exists() }
    }

    private fun isHookFrameworkDetected(): Boolean {
        return try {
            val maps = File("/proc/self/maps")
            if (!maps.canRead()) {
                false
            } else {
                maps.useLines { lines ->
                    lines.any { line ->
                        HOOK_MARKERS.any { marker -> line.contains(marker, ignoreCase = true) }
                    }
                }
            }
        } catch (_: Throwable) {
            false
        }
    }

    private fun isRunningOnEmulator(): Boolean {
        val fingerprint = Build.FINGERPRINT.orEmpty()
        val model = Build.MODEL.orEmpty()
        val hardware = Build.HARDWARE.orEmpty()
        return fingerprint.startsWith("generic") ||
            fingerprint.contains("vbox") ||
            model.contains("Emulator") ||
            model.contains("Android SDK built for") ||
            hardware.contains("goldfish") ||
            hardware.contains("ranchu")
    }

    companion object {
        const val ERROR_UNAVAILABLE = "E_BIOMETRICS_UNAVAILABLE"
        const val ERROR_LOCKED_OUT = "E_BIOMETRICS_LOCKED_OUT"
        const val ERROR_CANCELLED = "E_BIOMETRICS_CANCELLED"
        const val ERROR_EPOCH_STALE = "E_BIOMETRICS_EPOCH_STALE"
        const val ERROR_RISK_ENVIRONMENT_BLOCKED = "E_RISK_ENVIRONMENT_BLOCKED"

        private val SU_PATHS = listOf(
            "/system/app/Superuser.apk",
            "/sbin/su",
            "/system/bin/su",
            "/system/xbin/su",
            "/data/local/xbin/su",
            "/data/local/bin/su",
            "/su/bin/su",
            "/sbin/.magisk",
        )

        private val HOOK_MARKERS = listOf(
            "frida",
            "xposed",
            "lsposed",
            "substrate",
        )
    }
}
