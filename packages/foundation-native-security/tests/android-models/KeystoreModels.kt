package android.security.keystore
import java.security.spec.AlgorithmParameterSpec
class KeyGenParameterSpec:AlgorithmParameterSpec {
 class Builder(alias:String,purposes:Int){fun setBlockModes(vararg value:String)=this;fun setEncryptionPaddings(vararg value:String)=this;fun setKeySize(value:Int)=this;fun setRandomizedEncryptionRequired(value:Boolean)=this;fun setDigests(vararg value:String)=this;fun build()=KeyGenParameterSpec()}
}
object KeyProperties {const val KEY_ALGORITHM_AES="AES";const val PURPOSE_ENCRYPT=1;const val PURPOSE_DECRYPT=2;const val BLOCK_MODE_GCM="GCM";const val ENCRYPTION_PADDING_NONE="NoPadding";const val KEY_ALGORITHM_HMAC_SHA256="HmacSHA256";const val PURPOSE_SIGN=4;const val PURPOSE_VERIFY=8;const val DIGEST_SHA256="SHA-256"}
