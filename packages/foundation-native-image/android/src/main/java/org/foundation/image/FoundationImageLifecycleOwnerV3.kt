package org.foundation.image

import android.content.Context
import org.foundation.storage.ResourceIdentityV3
import org.foundation.storage.ResourceFenceV3
import org.foundation.storage.ResourceDomainOwnerV3
import org.foundation.storage.FoundationResourceJsonV3

/**
 * Native-only Session coordinator port. Constructor neither creates a head nor authorizes
 * producers. Every mutation independently enters the Session authority while holding the real Image
 * resource lock. No credentials cross this API.
 */
class FoundationImageLifecycleOwnerV3(context: Context, configuration: ImageHostConfiguration) :
    ResourceDomainOwnerV3 {
  override val domain: String
    get() = "image"

  private val owner = FoundationImageStore.forContext(context, configuration).lifecycleOwnerV3()

  override fun inspectHead(installation: String): String? =
      owner.inspectHead(installation)?.let(FoundationResourceJsonV3::canonical)

  override fun enrollCurrent(identity: ResourceIdentityV3, fence: ResourceFenceV3) {
    owner.enroll(identity, fence)
  }

  override fun admitCandidate(
      identity: ResourceIdentityV3,
      currentFence: ResourceFenceV3,
      transitionTicket: String
  ) {
    owner.admitCandidate(identity, currentFence, transitionTicket)
  }

  override fun closeAndConfirm(
      previousIdentity: ResourceIdentityV3,
      currentFence: ResourceFenceV3,
      cleanupTicket: String
  ) {
    val begin = owner.beginCleanup(previousIdentity, currentFence, cleanupTicket)
    if (begin.getString("status") != "completed")
        owner.completeCleanup(previousIdentity, currentFence, cleanupTicket)
  }

  fun beginCleanup(
      previousIdentity: ResourceIdentityV3,
      currentFence: ResourceFenceV3,
      cleanupTicket: String
  ): String =
      FoundationResourceJsonV3.canonical(
          owner.beginCleanup(previousIdentity, currentFence, cleanupTicket))

  fun completeCleanup(
      previousIdentity: ResourceIdentityV3,
      currentFence: ResourceFenceV3,
      cleanupTicket: String
  ): String =
      FoundationResourceJsonV3.canonical(
          owner.completeCleanup(previousIdentity, currentFence, cleanupTicket))
}
