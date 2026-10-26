package android.content
open class Context{var packageName="org.example.storefixture"}
class ActivityNotFoundException:RuntimeException()
class Intent(val action:String,val data:android.net.Uri){val categories=mutableSetOf<String>();var packageTarget:String?=null;fun addCategory(category:String):Intent{categories.add(category);return this};fun setPackage(value:String):Intent{packageTarget=value;return this};companion object{const val ACTION_VIEW="android.intent.action.VIEW";const val CATEGORY_BROWSABLE="android.intent.category.BROWSABLE"}}
object NativeOs{var attempts=0;var last:Intent?=null;var failure:Exception?=null;var onStart:(()->Unit)?=null}
