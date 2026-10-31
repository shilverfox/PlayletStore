package org.foundation.session

import org.foundation.storage.FoundationResourceJsonV3
import org.json.JSONObject

/**
 * Only ancillary helpers required to compile the actual Network reducer. The unused Debug command
 * branch is deliberately unavailable in this fixture.
 */
internal object FoundationSessionLifecyclePolicyV3 {
  class Rejected(val code: String) : IllegalStateException(code)
}

internal object FoundationDebugIdentityRegistry {
  fun canonical(value: JSONObject) = FoundationResourceJsonV3.canonical(value)
}

internal object FoundationSessionDebugCommandsV3 {
  fun apply(head: JSONObject, command: JSONObject, context: JSONObject, row: JSONObject): Nothing =
      error("Debug is outside this network probe")
}
