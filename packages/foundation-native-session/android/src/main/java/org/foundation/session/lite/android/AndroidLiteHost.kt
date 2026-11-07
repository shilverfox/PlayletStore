package org.foundation.session.lite

import android.content.Context
import android.system.Os
import android.system.OsConstants
import java.io.File
import java.security.MessageDigest
import org.foundation.http.lite.*
import org.foundation.storage.lite.*

/** Native-only installation. No disk reads, Keystore calls or open in install/module init. */
object AndroidLiteHost {
  @Volatile private var configuration: Configuration? = null

  class Configuration(
    val context: Context,
    val provider: LiteAuthenticationProvider?,
    val origin: String,
  )

  fun install(configuration: Configuration) {
    synchronized(this) {
      check(this.configuration == null)
      this.configuration = configuration
    }
  }

  fun isInstalled() = configuration != null

  @Volatile private var instance: Services? = null

  @Synchronized
  fun services(environment: String): Services {
    instance?.let {
      return it
    }
    val c = configuration ?: error("E_LITE_NOT_CONFIGURED")
    return Services(c, environment).also { instance = it }
  }

  class Services internal constructor(c: Configuration, environment: String) {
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
        { it.isHttps },
        sync = ::sync,
      )
    }
    val runtime =
      LiteRuntime(
        {
          val domains =
            listOf(
              object : LiteCleanupDomain {
                override val name = "authority"

                override fun cleanup(targetIdentity: LiteIdentity) = authority.revokeAndDrain()
              },
              object : LiteCleanupDomain {
                override val name = "network"

                override fun cleanup(targetIdentity: LiteIdentity) =
                  network.cleanup(namespace(targetIdentity)).also {
                    android.util.Log.i(
                      "FoundationSessionLite",
                      "domain=network cleanup=complete generation=" + targetIdentity.generation,
                    )
                  }
              },
              object : LiteCleanupDomain {
                override val name = "storage"

                override fun cleanup(targetIdentity: LiteIdentity) =
                  storage.cleanup(namespace(targetIdentity)).also {
                    android.util.Log.i(
                      "FoundationSessionLite",
                      "domain=storage(files,kv,scoped) cleanup=complete generation=" +
                        targetIdentity.generation,
                    )
                  }
              },
            )
          LiteOwner(AndroidLiteStore.create(c.context), environment, domains).also {
            authority = LiteIdentityAuthority(it)
            android.util.Log.i(
              "FoundationSessionLite",
              "registered=authority,network,storage(files,kv,scoped)",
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
