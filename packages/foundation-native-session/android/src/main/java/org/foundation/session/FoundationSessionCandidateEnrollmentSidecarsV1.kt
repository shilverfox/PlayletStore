package org.foundation.session

import android.system.ErrnoException
import android.system.Os
import android.system.OsConstants
import java.io.File
import java.io.FileInputStream
import java.io.FileOutputStream
import java.security.MessageDigest
import org.json.JSONObject

/**
 * Fixed private P/R sidecars. Caller holds Boot -> Session locks. No key creation, OS latch, proof,
 * migration or automatic source normalization.
 */
internal class FoundationSessionCandidateEnrollmentSidecarsV1(
    private val root: File,
    private val appId: String,
    private val installation: String,
    private val crypto: ExistingInstallationCrypto,
    private val budget: NativeBudget,
    private val files: Files = AndroidFiles
) {
  interface ExistingInstallationCrypto {
    /** Implementations must use existing installation material load-only. */
    fun seal(aad: ByteArray, plain: ByteArray): ByteArray

    fun open(aad: ByteArray, cipher: ByteArray): ByteArray
  }

  fun interface NativeBudget {
    /** Native full-root/phase planner; never subtract unverified named files. */
    fun preflight(kind: FoundationSessionCandidateEnrollmentCodecV1.Kind, rawBytes: Int)
  }

  interface Files {
    fun guardRoot(root: File)

    fun read(file: File, limit: Int): ByteArray?

    fun writeExclusiveSynced(file: File, raw: ByteArray)

    /** Must be no-clobber under the already-held Session OS lock. */
    fun publish(temp: File, target: File)

    fun syncExisting(file: File, exactRaw: ByteArray)

    fun sync(root: File)
  }

  class Blocked : IllegalStateException("E_CANDIDATE_ENROLLMENT_BLOCKED")

  class Record internal constructor(body: ByteArray, raw: ByteArray, val durableTemp: Boolean) {
    private val bodyBytes = body.copyOf()
    private val rawBytes = raw.copyOf()
    val rawHash: String =
        MessageDigest.getInstance("SHA-256").digest(rawBytes).joinToString("") { "%02x".format(it) }

    fun body(): JSONObject = JSONObject(String(bodyBytes, Charsets.UTF_8))

    fun raw(): ByteArray = rawBytes.copyOf()
  }

  private fun name(kind: FoundationSessionCandidateEnrollmentCodecV1.Kind) =
      when (kind) {
        FoundationSessionCandidateEnrollmentCodecV1.Kind.INTENT -> "candidate-key-intent.enc"
        FoundationSessionCandidateEnrollmentCodecV1.Kind.BINDING -> "candidate-key-binding.enc"
      }

  private fun target(kind: FoundationSessionCandidateEnrollmentCodecV1.Kind) =
      File(root, name(kind))

  private fun temp(kind: FoundationSessionCandidateEnrollmentCodecV1.Kind) =
      File(root, "." + name(kind) + ".part")

  private inline fun <T> guarded(work: () -> T): T =
      try {
        work()
      } catch (e: FoundationSessionCandidateEnrollmentCodecV1.Rejected) {
        throw e
      } catch (_: Exception) {
        throw Blocked()
      }

  private fun decode(
      kind: FoundationSessionCandidateEnrollmentCodecV1.Kind,
      raw: ByteArray,
      temporary: Boolean
  ): Record {
    val envelope = FoundationSessionCandidateEnrollmentCodecV1.decodeEnvelope(kind, raw)
    val aad =
        FoundationSessionCandidateEnrollmentCodecV1.aad(
            kind, appId, installation, envelope.enrollmentTransactionId)
    val body = crypto.open(aad, envelope.cipherBytes())
    val value =
        FoundationSessionCandidateEnrollmentCodecV1.decodeBody(kind, body, appId, installation)
    check(value.getString("enrollmentTransactionId") == envelope.enrollmentTransactionId)
    return Record(body, raw, temporary)
  }

  /**
   * Read-only and includes a complete durable temp as PRESENT, never absent. It authenticates the
   * temp but does not promote or mint a replacement.
   */
  fun read(kind: FoundationSessionCandidateEnrollmentCodecV1.Kind): Record? = guarded {
    files.guardRoot(root)
    val raw = files.read(target(kind), kind.limit)
    val partial = files.read(temp(kind), kind.limit)
    check(raw == null || partial == null)
    if (raw != null) decode(kind, raw, false) else partial?.let { decode(kind, it, true) }
  }

  /**
   * Add-only; exact body replay returns the original encrypted raw bytes. An exception NEVER
   * deletes the sole possibly durable record.
   */
  fun persist(kind: FoundationSessionCandidateEnrollmentCodecV1.Kind, value: JSONObject): Record =
      guarded {
        // Validate original native values before any clone, IO or recover.
        val body =
            FoundationSessionCandidateEnrollmentCodecV1.encodeBody(kind, value, appId, installation)
        files.guardRoot(root)
        val previous = read(kind)
        if (previous != null) {
          check(
              FoundationSessionCandidateEnrollmentCodecV1.encodeBody(
                      kind, previous.body(), appId, installation)
                  .contentEquals(body))
          if (!previous.durableTemp) {
            files.syncExisting(target(kind), previous.raw())
            files.sync(root)
            val durable = read(kind) ?: throw Blocked()
            check(!durable.durableTemp && durable.raw().contentEquals(previous.raw()))
            return@guarded durable
          }
          budget.preflight(kind, previous.raw().size)
          check(files.read(target(kind), kind.limit) == null)
          files.syncExisting(temp(kind), previous.raw())
          files.sync(root)
          files.publish(temp(kind), target(kind))
          files.syncExisting(target(kind), previous.raw())
          files.sync(root)
          val final = read(kind) ?: throw Blocked()
          check(!final.durableTemp && final.raw().contentEquals(previous.raw()))
          return@guarded final
        }
        val tx = value.getString("enrollmentTransactionId")
        val aad = FoundationSessionCandidateEnrollmentCodecV1.aad(kind, appId, installation, tx)
        val raw =
            FoundationSessionCandidateEnrollmentCodecV1.encodeEnvelope(
                kind, tx, crypto.seal(aad, body))
        // Whole envelope and actual AEAD readback verified before the first write.
        val candidate = decode(kind, raw, true)
        check(
            FoundationSessionCandidateEnrollmentCodecV1.encodeBody(
                    kind, candidate.body(), appId, installation)
                .contentEquals(body))
        budget.preflight(kind, raw.size)
        files.writeExclusiveSynced(temp(kind), raw)
        check(files.read(temp(kind), kind.limit)?.contentEquals(raw) == true)
        files.sync(root) // make the sole temp name durable before rename
        files.publish(temp(kind), target(kind))
        files.syncExisting(target(kind), raw)
        files.sync(root)
        val final = read(kind) ?: throw Blocked()
        check(!final.durableTemp && final.raw().contentEquals(raw))
        final
      }

  /** Android native descriptor owner. Public streams(fd) do not own Android fd. */
  internal object AndroidFiles : Files {
    private fun permissions(mode: Int, wanted: Int) = (mode and 4095) == wanted

    override fun guardRoot(root: File) {
      check(root.isAbsolute && root.canonicalFile == root.absoluteFile)
      var parent: File? = root
      while (parent != null) {
        val stat = Os.lstat(parent.path)
        check(!OsConstants.S_ISLNK(stat.st_mode) && OsConstants.S_ISDIR(stat.st_mode))
        parent = parent.parentFile
      }
      val stat = Os.lstat(root.path)
      check(stat.st_uid == Os.getuid() && permissions(stat.st_mode, 448))
      val names = root.list() ?: throw Blocked()
      // Other Session files belong to their own validators. Private sidecar
      // siblings, however, have exactly one temp per purpose, no UUID orphans.
      val accepted =
          setOf(
              "candidate-key-intent.enc",
              "candidate-key-binding.enc",
              "candidate-key-composite.enc",
              ".candidate-key-intent.enc.part",
              ".candidate-key-binding.enc.part",
              ".candidate-key-composite.enc.part")
      check(
          names.none {
            (it.startsWith("candidate-key-") || it.startsWith(".candidate-key-")) && it !in accepted
          })
    }

    private fun regular(stat: android.system.StructStat, limit: Int) {
      check(OsConstants.S_ISREG(stat.st_mode) && stat.st_nlink == 1L && stat.st_uid == Os.getuid())
      check(permissions(stat.st_mode, 384) && stat.st_size in 1..limit.toLong())
    }

    override fun read(file: File, limit: Int): ByteArray? {
      val before =
          try {
            Os.lstat(file.path)
          } catch (e: ErrnoException) {
            if (e.errno == OsConstants.ENOENT) return null else throw e
          }
      regular(before, limit)
      val fd =
          Os.open(
              file.path,
              OsConstants.O_RDONLY or OsConstants.O_NOFOLLOW or OsConstants.O_NONBLOCK,
              0)
      try {
        val opened = Os.fstat(fd)
        regular(opened, limit)
        check(opened.st_dev == before.st_dev && opened.st_ino == before.st_ino)
        val out = java.io.ByteArrayOutputStream()
        FileInputStream(fd).use { stream ->
          val buffer = ByteArray(8192)
          while (true) {
            val n = stream.read(buffer)
            if (n < 0) break
            check(out.size().toLong() + n <= limit)
            out.write(buffer, 0, n)
          }
        }
        val after = Os.lstat(file.path)
        regular(after, limit)
        check(
            after.st_dev == opened.st_dev &&
                after.st_ino == opened.st_ino &&
                after.st_size == out.size().toLong())
        return out.toByteArray()
      } finally {
        Os.close(fd)
      }
    }

    override fun writeExclusiveSynced(file: File, raw: ByteArray) {
      val fd =
          Os.open(
              file.path,
              OsConstants.O_WRONLY or
                  OsConstants.O_CREAT or
                  OsConstants.O_EXCL or
                  OsConstants.O_NOFOLLOW,
              384)
      try {
        val stat = Os.fstat(fd)
        check(
            OsConstants.S_ISREG(stat.st_mode) &&
                stat.st_nlink == 1L &&
                stat.st_uid == Os.getuid() &&
                permissions(stat.st_mode, 384))
        FileOutputStream(fd).use {
          it.write(raw)
          Os.fsync(fd)
        }
      } finally {
        Os.close(fd)
      }
    }

    override fun publish(temp: File, target: File) = publishBounded(temp, target, 65536)

    /** Physical helper only; the owning typed witness supplies its frozen byte budget. */
    internal fun publishBounded(temp: File, target: File, limit: Int) {
      check(limit in setOf(65536, 2097152, 4194304))
      check(temp.parentFile == target.parentFile)
      val from = Os.lstat(temp.path)
      regular(from, limit)
      val to =
          try {
            Os.lstat(target.path)
          } catch (e: ErrnoException) {
            if (e.errno == OsConstants.ENOENT) null else throw e
          }
      check(to == null)
      // Cooperating processes are excluded by the required Session OS lock.
      Os.rename(temp.path, target.path)
      val after = Os.lstat(target.path)
      regular(after, limit)
      check(after.st_dev == from.st_dev && after.st_ino == from.st_ino)
    }

    override fun syncExisting(file: File, exactRaw: ByteArray) {
      check(read(file, exactRaw.size)?.contentEquals(exactRaw) == true)
      val before = Os.lstat(file.path)
      regular(before, exactRaw.size)
      val fd =
          Os.open(
              file.path,
              OsConstants.O_RDONLY or OsConstants.O_NOFOLLOW or OsConstants.O_NONBLOCK,
              0)
      try {
        val opened = Os.fstat(fd)
        regular(opened, exactRaw.size)
        check(opened.st_dev == before.st_dev && opened.st_ino == before.st_ino)
        Os.fsync(fd)
        val after = Os.lstat(file.path)
        regular(after, exactRaw.size)
        check(after.st_dev == opened.st_dev && after.st_ino == opened.st_ino)
      } finally {
        Os.close(fd)
      }
      check(read(file, exactRaw.size)?.contentEquals(exactRaw) == true)
    }

    override fun sync(root: File) {
      val fd = Os.open(root.path, OsConstants.O_RDONLY or OsConstants.O_NOFOLLOW, 0)
      try {
        check(OsConstants.S_ISDIR(Os.fstat(fd).st_mode))
        Os.fsync(fd)
      } finally {
        Os.close(fd)
      }
    }
  }
}
