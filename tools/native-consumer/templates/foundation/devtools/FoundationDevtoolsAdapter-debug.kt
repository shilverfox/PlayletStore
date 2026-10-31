package __IDENTITY__
import android.content.Context
import com.facebook.react.ReactPackage
import org.foundation.debugtools.FoundationDebugHost
import org.foundation.debugtools.FoundationDebugHostConfiguration
import org.foundation.debugtools.FoundationDebugTransportPolicy
import org.foundation.permissions.FoundationPermissionBroker
import org.foundation.permissions.PermissionsHostConfiguration
import org.foundation.permissions.CameraAvailability
import org.foundation.session.FoundationInstalledModulePolicyV3
internal object FoundationDevtoolsAdapter {
  fun reactPackage(): ReactPackage = org.foundation.debugtools.FoundationDebugPackage()
  fun transport(context: Context): org.foundation.http.HttpTransportPolicy = FoundationDebugTransportPolicy(context)
  fun configure(context: Context, policy: FoundationInstalledModulePolicyV3) {
    FoundationPermissionBroker.configure(PermissionsHostConfiguration(CameraAvailability.SYSTEM_FEATURE_CAMERA_ANY))
    FoundationDebugHost.configure(FoundationDebugHostConfiguration(context,true,policy) { snapshot ->
      (context.applicationContext as MainApplication).bootSnapshot = snapshot
    })
  }
}
