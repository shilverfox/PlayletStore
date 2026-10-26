package androidx.core.app
object ActivityCompat {fun requestPermissions(activity:android.app.Activity,permissions:Array<String>,code:Int){if(android.content.NativeOs.requestFail)error("permission API failed");android.content.NativeOs.requested++;activity.pendingCode=code}}
