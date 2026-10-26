package android.os
/** Explicit monotonic clock port; same unit and ordering, no wall-clock substitution. */
object SystemClock { fun elapsedRealtime(): Long = System.nanoTime() / 1000000L }
