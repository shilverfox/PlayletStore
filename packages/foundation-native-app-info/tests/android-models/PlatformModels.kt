package android.os
object SystemClock {fun elapsedRealtime()=System.nanoTime()/1000000}
object Build {object VERSION {var SDK_INT=34;const val RELEASE="modeled-android"}}
