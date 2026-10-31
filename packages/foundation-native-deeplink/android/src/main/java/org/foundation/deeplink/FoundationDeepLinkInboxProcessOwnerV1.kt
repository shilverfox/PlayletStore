package org.foundation.deeplink

/** Process coordination ONLY, never scope/crypto/installation authority.
 * Acquire atomically before any same lock inode descriptor can be opened.
 * POSIX process locks can be dropped by closing an unrelated descriptor to
 * that inode; a Java FileLock token alone cannot safely coordinate owners.
 * Existing owners on ANY thread cause immediate closed failure, no fd open. */
internal object FoundationDeepLinkInboxProcessOwnerV1 {
  class Busy : IllegalStateException("E_INBOX_OWNER_BUSY")
  private val owners = mutableMapOf<String, Any>()
  /** Coordination lease only. Constructor is confined to the actual acquire
   * closure; it does not establish bootstrap/scope/material authority. */
  class SharedOwner private constructor(private val key:String) {
    private val thread=Thread.currentThread()
    private var active=true
    internal fun checkpoint(expectedKey:String) {
      if(!active || thread!==Thread.currentThread() || key!=expectedKey)throw Busy()
      synchronized(owners){if(owners[key]!==this)throw Busy()}
    }
    internal companion object {
      fun <T> acquired(key:String,work:(SharedOwner)->T):T {
        if(key.isEmpty())throw Busy()
        val lease=SharedOwner(key)
        synchronized(owners){if(owners.containsKey(key))throw Busy();owners[key]=lease}
        try{return work(lease)}finally{
          lease.active=false
          synchronized(owners){if(owners[key]!==lease)throw Busy();owners.remove(key)}
        }
      }
    }
  }
  fun <T> withOwner(canonicalInboxLockKey:String,work:()->T):T = withSharedOwner(canonicalInboxLockKey){work()}
  internal fun <T> withSharedOwner(canonicalInboxLockKey:String,work:(SharedOwner)->T):T = SharedOwner.acquired(canonicalInboxLockKey,work)
}
