package android.app
import android.os.Bundle
import android.content.ComponentCallbacks2
open class Activity {var isChangingConfigurations=false}
class ActivityManager {
 class RunningAppProcessInfo {var importance=IMPORTANCE_BACKGROUND;companion object {const val IMPORTANCE_VISIBLE=200;const val IMPORTANCE_BACKGROUND=400}}
 companion object {var importance=RunningAppProcessInfo.IMPORTANCE_BACKGROUND;fun getMyMemoryState(info:RunningAppProcessInfo){info.importance=importance}}
}
class Application {
 interface ActivityLifecycleCallbacks {
  fun onActivityStarted(activity:Activity);fun onActivityResumed(activity:Activity);fun onActivityPaused(activity:Activity);fun onActivityStopped(activity:Activity);fun onActivityDestroyed(activity:Activity);fun onActivityCreated(activity:Activity,state:Bundle?);fun onActivitySaveInstanceState(activity:Activity,state:Bundle)
 }
 val componentCallbacks=mutableListOf<ComponentCallbacks2>();val activityCallbacks=mutableListOf<ActivityLifecycleCallbacks>();var componentRemovals=0;var activityRemovals=0
 fun registerComponentCallbacks(callback:ComponentCallbacks2){componentCallbacks.add(callback)}
 fun unregisterComponentCallbacks(callback:ComponentCallbacks2){check(componentCallbacks.remove(callback));componentRemovals++}
 fun registerActivityLifecycleCallbacks(callback:ActivityLifecycleCallbacks){activityCallbacks.add(callback)}
 fun unregisterActivityLifecycleCallbacks(callback:ActivityLifecycleCallbacks){check(activityCallbacks.remove(callback));activityRemovals++}
}
