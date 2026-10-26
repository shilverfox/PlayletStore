package org.foundation.storage

data class FoundationCommitFloor(val version:Long,val digest:String)
interface FoundationCommitAnchors {
 fun current(name:String):FoundationCommitFloor?
 fun advance(name:String,target:FoundationCommitFloor)
 fun prune(name:String)
}
enum class FoundationPreparedCommitResult { COMMITTED, RECOVERED, ALREADY_COMMITTED }

