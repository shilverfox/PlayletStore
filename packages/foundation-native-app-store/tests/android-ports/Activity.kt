package android.app
open class Activity:android.content.Context(){var isFinishing=false;var isDestroyed=false;fun startActivity(intent:android.content.Intent){android.content.NativeOs.attempts++;android.content.NativeOs.last=intent;android.content.NativeOs.failure?.let{throw it};android.content.NativeOs.onStart?.invoke()}}
