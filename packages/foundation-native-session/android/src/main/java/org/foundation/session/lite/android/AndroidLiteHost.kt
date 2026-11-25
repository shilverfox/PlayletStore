package org.foundation.session.lite

import android.content.Context
import android.system.Os
import android.system.OsConstants
import java.io.File
import java.security.MessageDigest
import org.foundation.http.lite.*
import org.foundation.storage.lite.*
import okhttp3.HttpUrl.Companion.toHttpUrl

/** Native-only installation. No disk reads, Keystore calls or open in install/module init. */
object AndroidLiteHost {
  @Volatile private var configuration: Configuration? = null

  class Configuration(
      val context: Context,
      val provider: LiteAuthenticationProvider?,
      val origin: String,
      val internalHost: Boolean = false,
      val release: LiteReleaseHostConfiguration? = null,
      val imageTransport: (okhttp3.HttpUrl) -> Boolean = { it.isHttps },
      val networkTransport: (okhttp3.HttpUrl) -> Boolean = { it.isHttps },
  )

  fun install(configuration: Configuration) {
    synchronized(this) {
      check(this.configuration == null)
      this.configuration = configuration
    }
  }

  fun isInstalled() = configuration != null
  fun networkOrigin(): String = (configuration ?: error("E_LITE_NOT_CONFIGURED")).origin

  @Volatile private var instance: Services? = null

  @Synchronized
  fun services(environment: String): Services {
    instance?.let {
      return it
    }
    val c = configuration ?: error("E_LITE_NOT_CONFIGURED")
    return Services(c, environment).also { instance = it }
  }

  class Services internal constructor(private val c: Configuration, environment: String) {
    lateinit var authority: LiteIdentityAuthority
      private set

    val storage by lazy {
      LiteStorageDomain(
          File(c.context.noBackupFilesDir, "foundation-lite-storage"),
          ::sync,
          { AndroidLiteKeys("foundation.storage.lite.aes.v1").key() },
      )
    }
    val network by lazy {
      LiteNetworkDomain(
          File(c.context.noBackupFilesDir, "foundation-lite-transfers"),
          c.origin,
          c.networkTransport,
          sync = ::sync,
      )
    }
    val image: org.foundation.session.lite.image.LiteImageDomain by lazy {
      org.foundation.session.lite.image.AndroidPortableImages.create(
          c.context,
          c.imageTransport,
          { ticket, url ->
            val expected = c.origin.toHttpUrl()
            check(
                url.scheme == expected.scheme &&
                    url.host == expected.host &&
                    url.port == expected.port) {
                  "E_IMAGE_AUTH_ORIGIN"
                }
            check((runtime.owner.snapshot().expiresAt ?: 0) > System.currentTimeMillis()) {
              "E_AUTHENTICATION_EXPIRED"
            }
            "Bearer " + authority.credentials(ticket).accessToken
          },
          { authority.assertCurrent(it) })
    }
    val debug: org.foundation.session.lite.debug.LiteDebugDomain by lazy {
      org.foundation.session.lite.debug.LiteDebugDomain(c.context, c.internalHost)
    }
    val release: LiteReleaseDomain? by lazy { c.release?.let { LiteReleaseDomain(c.context, it) } }

    fun authorizeModule(moduleId: String) =
        (c.release ?: error("E_MODULE_POLICY_UNAVAILABLE"))
            .policy()
            .authorizeInstalledModule(moduleId)

    fun controlPolicy() = (c.release ?: error("E_MODULE_POLICY_UNAVAILABLE")).policy()

    val runtime: LiteRuntime =
        LiteRuntime(
            {
              val domains =
                  listOf(
                      object : LiteCleanupDomain {
                        override val name = "authority"

                        override fun cleanup(targetIdentity: LiteIdentity) =
                            authority.revokeAndDrain()
                      },
                      object : LiteCleanupDomain {
                        override val name = "network"

                        override fun cleanup(targetIdentity: LiteIdentity) =
                            network.cleanup(namespace(targetIdentity))
                      },
                      object : LiteCleanupDomain {
                        override val name = "storage"

                        override fun cleanup(targetIdentity: LiteIdentity) =
                            storage.cleanup(namespace(targetIdentity))
                      },
                  )
              val allDomains = domains + listOf(image, debug) + listOfNotNull(release)
              LiteOwner(
                      AndroidLiteStore.create(c.context),
                      environment,
                      allDomains.map { domain ->
                        object : LiteCleanupDomain {
                          override val name = domain.name

                          override fun cleanup(targetIdentity: LiteIdentity) {
                            domain.cleanup(targetIdentity)
                            android.util.Log.i(
                                "FoundationSessionLite",
                                "domain=" +
                                    name +
                                    " cleanup=complete generation=" +
                                    targetIdentity.generation)
                          }
                        }
                      })
                  .also {
                    authority = LiteIdentityAuthority(it)
                    android.util.Log.i(
                        "FoundationSessionLite",
                        "registered=" +
                            allDomains.joinToString(",") { it.name } +
                            " storage=files,kv,scoped",
                    )
                  }
            },
            c.provider,
        )

    fun access(capture: LiteCapture) =
        object : LiteStorageAccess {
          override val namespace = namespace(capture.identity)

          override fun <T> withCurrent(work: () -> T) = authority.withCurrent(capture, work)
        }

    fun http(capture: LiteCapture, authenticated: Boolean): LiteHttpScope {
      // Must precede enter(): a worker draining under the owner monitor never waits for
      // credentials.
      val bearer =
          if (authenticated) {
            check((runtime.owner.snapshot().expiresAt ?: 0) > System.currentTimeMillis()) {
              "E_AUTHENTICATION_EXPIRED"
            }
            authority.credentials(capture).accessToken
          } else null
      return LiteHttpScope(
          namespace(capture.identity),
          bearer,
          { authority.assertCurrent(capture) },
          { cancel -> authority.enter(capture, cancel) },
      )
    }
  }

  fun namespace(identity: LiteIdentity): String {
    val raw =
        listOf(identity.installation, identity.environment, identity.generation.toString())
            .joinToString("\n")
            .toByteArray()
    return MessageDigest.getInstance("SHA-256").digest(raw).joinToString("") {
      "%02x".format(it.toInt() and 255)
    }
  }

  fun sync(directory: File) {
    val fd = Os.open(directory.absolutePath, OsConstants.O_RDONLY, 0)
    try {
      check(OsConstants.S_ISDIR(Os.fstat(fd).st_mode))
      Os.fsync(fd)
    } finally {
      Os.close(fd)
    }
  }
}
