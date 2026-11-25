package com.boilerplate.playlet

import android.net.Uri
import java.net.URI
import java.net.URLDecoder

/**
 * Validated and normalized PlayletStore DeepLink target ready for RN routing consumption.
 */
data class PlayletDeepLinkTarget(
  val playletId: String,
  val episode: Int,
  val normalizedUri: String,
  val episodeClamped: Boolean = false,
)

/**
 * Validates and normalizes `playletstore://playlet/<id>?episode=<n>` URIs on Android
 * before forwarding to the React Native routing layer.
 *
 * Rules:
 * - Only accepts the `playletstore` scheme (case-insensitive) and `playlet` host.
 * - Requires a single safe `<id>` path segment matching `[A-Za-z0-9][A-Za-z0-9._-]{0,63}`.
 * - Clamps missing, non-numeric, or out-of-range (`< 1` or `> maxEpisodes`) `episode` values to `1`.
 */
object PlayletDeepLinkParser {
  const val SCHEME = "playletstore"
  const val HOST_PLAYLET = "playlet"
  const val QUERY_EPISODE = "episode"
  const val DEFAULT_EPISODE = 1
  const val DEFAULT_MAX_EPISODES = 20

  private val PLAYLET_ID_REGEX = Regex("^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$")

  fun parse(uri: Uri?, maxEpisodes: Int = DEFAULT_MAX_EPISODES): PlayletDeepLinkTarget? =
    parse(uri?.toString(), maxEpisodes)

  fun parse(rawUri: String?, maxEpisodes: Int = DEFAULT_MAX_EPISODES): PlayletDeepLinkTarget? {
    val trimmed = rawUri?.trim().orEmpty()
    if (trimmed.isEmpty()) return null

    val effectiveMax = if (maxEpisodes >= DEFAULT_EPISODE) maxEpisodes else DEFAULT_MAX_EPISODES
    val parsed =
      try {
        URI(trimmed)
      } catch (_: Exception) {
        return null
      }

    val scheme = parsed.scheme?.lowercase() ?: return null
    if (scheme != SCHEME) return null

    val host = parsed.host?.lowercase() ?: return null
    if (host != HOST_PLAYLET) return null

    val segments =
      parsed.rawPath
        ?.split('/')
        ?.filter { it.isNotEmpty() }
        .orEmpty()
    if (segments.size != 1) return null

    val playletId = decodeComponent(segments[0]).trim()
    if (!PLAYLET_ID_REGEX.matches(playletId)) return null

    val rawEpisode = extractQueryParam(parsed.rawQuery, QUERY_EPISODE)
    val (episode, clamped) = normalizeEpisode(rawEpisode, effectiveMax)
    val normalizedUri = "$SCHEME://$HOST_PLAYLET/$playletId?$QUERY_EPISODE=$episode"

    return PlayletDeepLinkTarget(
      playletId = playletId,
      episode = episode,
      normalizedUri = normalizedUri,
      episodeClamped = clamped,
    )
  }

  private fun normalizeEpisode(rawEpisode: String?, maxEpisodes: Int): Pair<Int, Boolean> {
    if (rawEpisode == null) return DEFAULT_EPISODE to false
    val trimmed = rawEpisode.trim()
    if (trimmed.isEmpty()) return DEFAULT_EPISODE to true
    val parsed = trimmed.toIntOrNull()
    if (parsed == null || parsed < DEFAULT_EPISODE || parsed > maxEpisodes) {
      return DEFAULT_EPISODE to true
    }
    return parsed to false
  }

  private fun extractQueryParam(rawQuery: String?, key: String): String? {
    if (rawQuery.isNullOrEmpty()) return null
    for (pair in rawQuery.split('&')) {
      if (pair.isEmpty()) continue
      val eq = pair.indexOf('=')
      val rawName = if (eq >= 0) pair.substring(0, eq) else pair
      if (decodeComponent(rawName) == key) {
        val rawValue = if (eq >= 0) pair.substring(eq + 1) else ""
        return decodeComponent(rawValue)
      }
    }
    return null
  }

  private fun decodeComponent(value: String): String =
    try {
      URLDecoder.decode(value, Charsets.UTF_8.name())
    } catch (_: Exception) {
      value
    }
}
