package org.foundation.http

import org.foundation.storage.ResourceFenceV3
import org.foundation.storage.ResourceIdentityV3
import org.foundation.storage.ResourceSessionAuthorityV3
import org.foundation.storage.ResourceSessionScopeV3

/**
 * NativeSession owns authorization and credentials; Network owns actual IO. The callback is
 * synchronous, once, on this thread under Boot -> Session. Dispatch/publication is allowed here;
 * waiting for network IO is forbidden.
 */
interface NativeHttpSessionServiceV3 : ResourceSessionAuthorityV3 {
  fun <T> withCurrentNetwork(
      identity: ResourceIdentityV3,
      fence: ResourceFenceV3,
      moduleId: String,
      authentication: String,
      work: (ResourceSessionScopeV3, authorization: String?) -> T,
  ): T

  /** Authenticated full head read for owner inspection. Never creates an empty head. */
  fun inspectNetworkHead(installation: String): String?
}
