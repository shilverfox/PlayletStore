package android.content
import android.content.res.Configuration
interface ComponentCallbacks2 {
 fun onLowMemory();fun onTrimMemory(level:Int);fun onConfigurationChanged(config:Configuration)
 companion object {const val TRIM_MEMORY_RUNNING_LOW=10;const val TRIM_MEMORY_UI_HIDDEN=20;const val TRIM_MEMORY_BACKGROUND=40}
}
