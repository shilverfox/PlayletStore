package org.foundation.realtime

import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import java.net.URI
import java.util.concurrent.atomic.AtomicLong

class RealtimeSocketException(
  val errorCode: String,
  message: String,
) : IllegalArgumentException(message)

interface RealtimeSocketCallbacks {
  fun onOpen()
  fun onMessage(raw: String)
  fun onClose(code: Int, reason: String)
  fun onError(error: Throwable)
}

/**
 * Android OkHttp WebSocket adapter for @foundation/realtime.
 *
 * Security invariants:
 * - Enforces wss:// or https:// (optional loopback ws://127.0.0.1 / localhost only when explicitly allowed).
 * - Rejects insecure remote ws:// with E_REALTIME_INSECURE_URL.
 * - Atomically tears down active sockets on account/session switch via closeOnSessionChange(epoch),
 *   discarding any late callbacks from previous epochs.
 */
class FoundationRealtimeSocket(
  private val client: OkHttpClient = OkHttpClient(),
) {
  companion object {
    const val ERROR_INSECURE_URL = "E_REALTIME_INSECURE_URL"
    const val ERROR_INVALID_URL = "E_REALTIME_INVALID_URL"
    const val CLOSE_CODE_SESSION_CHANGED = 4001

    private val LOOPBACK_HOSTS = setOf("localhost", "127.0.0.1", "::1", "[::1]")

    fun validateUrl(rawUrl: String, allowLoopback: Boolean = false): URI {
      val trimmed = rawUrl.trim()
      if (trimmed.isEmpty()) {
        throw RealtimeSocketException(ERROR_INVALID_URL, "Realtime URL must not be empty")
      }

      val uri = try {
        URI(trimmed)
      } catch (err: Exception) {
        throw RealtimeSocketException(ERROR_INVALID_URL, "Invalid realtime URL: $rawUrl")
      }

      val scheme = uri.scheme?.lowercase()
        ?: throw RealtimeSocketException(ERROR_INVALID_URL, "Missing URL scheme: $rawUrl")

      if (scheme == "wss" || scheme == "https") {
        return uri
      }

      if (scheme == "ws" || scheme == "http") {
        val host = uri.host?.lowercase() ?: ""
        if (allowLoopback && host in LOOPBACK_HOSTS) {
          return uri
        }
        throw RealtimeSocketException(
          ERROR_INSECURE_URL,
          "Insecure realtime URL \"$rawUrl\" rejected; use wss:// or https://",
        )
      }

      throw RealtimeSocketException(
        ERROR_INSECURE_URL,
        "Unsupported realtime URL scheme \"$scheme\"",
      )
    }
  }

  private val epochCounter = AtomicLong(0L)
  private val connectionToken = AtomicLong(0L)

  @Volatile
  private var activeSocket: WebSocket? = null

  @Volatile
  private var callbacks: RealtimeSocketCallbacks? = null

  val sessionEpoch: Long
    get() = epochCounter.get()

  fun setCallbacks(listener: RealtimeSocketCallbacks?) {
    callbacks = listener
  }

  fun connect(
    url: String,
    headers: Map<String, String> = emptyMap(),
    allowLoopback: Boolean = false,
  ) {
    validateUrl(url, allowLoopback)

    val token = connectionToken.incrementAndGet()
    val previous = activeSocket
    activeSocket = null
    previous?.close(1000, "replaced")

    val requestBuilder = Request.Builder().url(url)
    for ((name, value) in headers) {
      requestBuilder.header(name, value)
    }
    requestBuilder.header("X-Session-Epoch", epochCounter.get().toString())

    val socket = client.newWebSocket(
      requestBuilder.build(),
      object : WebSocketListener() {
        override fun onOpen(webSocket: WebSocket, response: Response) {
          if (connectionToken.get() != token) return
          callbacks?.onOpen()
        }

        override fun onMessage(webSocket: WebSocket, text: String) {
          if (connectionToken.get() != token) return
          callbacks?.onMessage(text)
        }

        override fun onClosing(webSocket: WebSocket, code: Int, reason: String) {
          if (connectionToken.get() != token) return
          webSocket.close(code, reason)
        }

        override fun onClosed(webSocket: WebSocket, code: Int, reason: String) {
          if (connectionToken.get() != token) return
          if (activeSocket === webSocket) {
            activeSocket = null
          }
          callbacks?.onClose(code, reason)
        }

        override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) {
          if (connectionToken.get() != token) return
          if (activeSocket === webSocket) {
            activeSocket = null
          }
          callbacks?.onError(t)
        }
      },
    )

    activeSocket = socket
  }

  fun send(raw: String): Boolean {
    val socket = activeSocket ?: return false
    return socket.send(raw)
  }

  fun close(code: Int = 1000, reason: String = "normal") {
    connectionToken.incrementAndGet()
    val socket = activeSocket
    activeSocket = null
    socket?.close(code, reason)
  }

  /**
   * Atomically updates the session epoch and closes any active socket so
   * stale messages or credentials cannot leak across account transitions.
   */
  fun closeOnSessionChange(epoch: Long) {
    epochCounter.set(epoch)
    connectionToken.incrementAndGet()
    val socket = activeSocket
    activeSocket = null
    socket?.close(CLOSE_CODE_SESSION_CHANGED, "session_changed")
  }
}
