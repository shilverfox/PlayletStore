package __IDENTITY__
import android.content.Context
import com.facebook.react.ReactPackage
import org.foundation.session.FoundationInstalledModulePolicyV3
internal object FoundationDevtoolsAdapter {
  fun reactPackage(): ReactPackage = FoundationDebugPackage()
  fun transport(context: Context): org.foundation.http.HttpTransportPolicy = org.foundation.http.HttpsOnlyHttpTransportPolicy
  fun configure(context: Context, policy: FoundationInstalledModulePolicyV3) { }
}
