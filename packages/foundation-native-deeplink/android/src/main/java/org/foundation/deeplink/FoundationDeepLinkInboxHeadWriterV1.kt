package org.foundation.deeplink

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import javax.crypto.KeyGenerator
import org.json.JSONObject

/**
 * Mutating OS adapter is separate from ordinary loader. Exact formal FDIP in a real private Files
 * lease is the only advance/GC authority. No general or caller-controlled publication, raw
 * tuple/alias/key API, durability predicates or JS. Journal operations retain this same private
 * lease from initial current read through final WAL clear.
 */
internal class FoundationDeepLinkInboxHeadWriterV1
private constructor(
    private val app: String,
    private val backend: Backend,
    private val provider: FoundationDeepLinkInboxHeadProviderV1,
    private val journalOuter: FoundationDeepLinkInboxBootstrapFilesV1? = null,
    private val filesFactory:
        (FoundationDeepLinkInboxCodecV1.Scope) -> FoundationDeepLinkInboxFilesV1
) {
  internal interface Backend : FoundationDeepLinkInboxKeyProviderV1.Backend {
    fun createHeadKey(alias: String)

    fun deleteHeadKey(alias: String)
  }

  class WriterContext
  private constructor(
      private val owner: FoundationDeepLinkInboxHeadWriterV1,
      private val lease: FoundationDeepLinkInboxFilesV1.ExistingLease
  ) {
    private var active = true
    private val thread = Thread.currentThread()

    private fun checkOwner() {
      FoundationDeepLinkInboxHeadProviderV1.need(active && thread === Thread.currentThread())
      lease.checkpoint()
      FoundationDeepLinkInboxHeadProviderV1.need(
          lease.access == FoundationDeepLinkInboxFilesV1.Access.READ_WRITE)
    }

    internal fun invalidate() {
      active = false
    }

    private var journalUncertain = false
    private var journalObservedPending = false

    private fun journalMutation() {
      checkOwner()
      journalUncertain = true
    }

    private fun legacyBarrier() {
      checkOwner()
      for (slot in FoundationDeepLinkInboxFilesV1.DataSlot.entries) {
        val raw = lease.read(slot)?.bytes() ?: continue
        if (FoundationDeepLinkInboxHeadProviderV1.isNonLegacyFrame(raw)) {
          if (slot != FoundationDeepLinkInboxFilesV1.DataSlot.ACTIVE) journalObservedPending = true
          throw FoundationDeepLinkInboxHeadProviderV1.RecoveryRequired()
        }
      }
    }

    private class Plan(
        val observation: FoundationDeepLinkInboxHeadProviderV1.Observation,
        val prepared: FoundationDeepLinkInboxPreparedCryptoV1.PreparedCandidate,
        val raw: ByteArray,
        val activeAfter: Boolean,
        val before: FoundationDeepLinkInboxNamespaceV1.Head?,
        val after: FoundationDeepLinkInboxNamespaceV1.Head
    )

    private fun plan(recoverTornActiveTemp: Boolean = false): Plan {
      checkOwner()
      val s = owner.provider.observeExisting()
      FoundationDeepLinkInboxHeadProviderV1.need(s.snapshot().headReady != null)
      val raw =
          lease.read(FoundationDeepLinkInboxFilesV1.DataSlot.PREPARE)?.bytes()
              ?: throw FoundationDeepLinkInboxHeadProviderV1.Blocked()
      FoundationDeepLinkInboxHeadProviderV1.need(
          lease.read(FoundationDeepLinkInboxFilesV1.DataSlot.PREPARE_TEMP) == null)
      val p = owner.provider.openPrepared(raw, s)
      val beforeRaw = p.beforeFrame()
      val afterRaw = p.candidateFrame()
      val oldHead = s.snapshot().heads().find { it.version == p.beforeVersion }
      val after =
          FoundationDeepLinkInboxNamespaceV1.Head(
              p.afterVersion,
              FoundationDeepLinkInboxBootstrapCodecV1.hash(afterRaw),
              p.transactionId)
      // Old transaction is already OS bound; it is not chosen by prepared body.
      val before = oldHead
      FoundationDeepLinkInboxHeadProviderV1.need(
          before == null ||
              before.digest == FoundationDeepLinkInboxBootstrapCodecV1.hash(beforeRaw))
      val heads = s.snapshot().heads()
      FoundationDeepLinkInboxHeadProviderV1.need(
          heads.isNotEmpty() && heads.all { it == before || it == after })
      val activeRaw =
          lease.read(FoundationDeepLinkInboxFilesV1.DataSlot.ACTIVE)?.bytes()
              ?: throw FoundationDeepLinkInboxHeadProviderV1.Blocked()
      val isAfter = activeRaw.contentEquals(afterRaw)
      FoundationDeepLinkInboxHeadProviderV1.need(isAfter || activeRaw.contentEquals(beforeRaw))
      FoundationDeepLinkInboxHeadProviderV1.need(!isAfter || heads.contains(after))
      val temp = lease.read(FoundationDeepLinkInboxFilesV1.DataSlot.ACTIVE_TEMP)?.bytes()
      FoundationDeepLinkInboxHeadProviderV1.need(
          temp == null ||
              (heads.contains(after) && (recoverTornActiveTemp || temp.contentEquals(afterRaw))))
      if (!isAfter && temp == null)
          lease.preflightTemp(FoundationDeepLinkInboxFilesV1.Temp.ACTIVE, afterRaw.size)
      lease.syncExact(FoundationDeepLinkInboxFilesV1.DataSlot.PREPARE, raw)
      lease.syncParent()
      FoundationDeepLinkInboxHeadProviderV1.need(s.same(owner.provider.observeExisting()))
      checkOwner()
      return Plan(s, p, raw, isAfter, before, after)
    }

    fun advancePrepared(): AdvanceObservation = FoundationDeepLinkInboxHeadProviderV1.guard {
      legacyBarrier()
      val p = plan()
      val heads = p.observation.snapshot().heads()
      var added: String? = null
      if (!heads.contains(p.after)) {
        FoundationDeepLinkInboxHeadProviderV1.need(
            heads.size == 1 && heads.single() == p.before && !p.activeAfter)
        if (p.observation.snapshot().total >= FoundationDeepLinkInboxNamespaceV1.LIMIT)
            throw FoundationDeepLinkInboxHeadProviderV1.Capacity()
        checkOwner()
        FoundationDeepLinkInboxHeadProviderV1.need(
            p.observation.same(owner.provider.observeExisting()))
        val alias =
            FoundationDeepLinkInboxNamespaceV1.headAlias(
                owner.app, owner.provider.scope(p.observation).inboxInstallation, p.after)
        try {
          owner.backend.createHeadKey(alias)
        } catch (_: Exception) {
          throw FoundationDeepLinkInboxHeadProviderV1.Unknown()
        }
        added = alias
      }
      val after = owner.provider.observeExisting()
      val expected = (heads + p.after).distinct().sortedBy { it.version }
      FoundationDeepLinkInboxHeadProviderV1.need(
          after.snapshot().heads() == expected && p.observation.transition(after, added = added))
      owner.provider.openPrepared(p.raw, after)
      FoundationDeepLinkInboxHeadProviderV1.need(
          lease
              .read(FoundationDeepLinkInboxFilesV1.DataSlot.PREPARE)
              ?.bytes()
              ?.contentEquals(p.raw) == true)
      checkOwner()
      AdvanceObservation.verified(p.after.version)
    }

    fun collectPredecessor(): AdvanceObservation = FoundationDeepLinkInboxHeadProviderV1.guard {
      legacyBarrier()
      val p = plan()
      var removed: String? = null
      FoundationDeepLinkInboxHeadProviderV1.need(
          p.activeAfter && p.observation.snapshot().heads().contains(p.after))
      FoundationDeepLinkInboxHeadProviderV1.need(
          lease.read(FoundationDeepLinkInboxFilesV1.DataSlot.ACTIVE_TEMP) == null)
      lease.syncExact(FoundationDeepLinkInboxFilesV1.DataSlot.ACTIVE, p.prepared.candidateFrame())
      lease.syncParent()
      FoundationDeepLinkInboxHeadProviderV1.need(
          p.observation.same(owner.provider.observeExisting()))
      checkOwner()
      if (p.observation.snapshot().heads().size == 2) {
        val alias =
            FoundationDeepLinkInboxNamespaceV1.headAlias(
                owner.app,
                owner.provider.scope(p.observation).inboxInstallation,
                p.before ?: throw FoundationDeepLinkInboxHeadProviderV1.Blocked())
        try {
          owner.backend.deleteHeadKey(alias)
        } catch (_: Exception) {
          throw FoundationDeepLinkInboxHeadProviderV1.Unknown()
        }
        removed = alias
      }
      val now = owner.provider.observeExisting()
      FoundationDeepLinkInboxHeadProviderV1.need(
          now.snapshot().heads() == listOf(p.after) &&
              p.observation.transition(now, removed = removed))
      owner.provider.openPrepared(p.raw, now)
      FoundationDeepLinkInboxHeadProviderV1.need(
          lease
              .read(FoundationDeepLinkInboxFilesV1.DataSlot.ACTIVE)
              ?.bytes()
              ?.contentEquals(p.prepared.candidateFrame()) == true &&
              lease
                  .read(FoundationDeepLinkInboxFilesV1.DataSlot.PREPARE)
                  ?.bytes()
                  ?.contentEquals(p.raw) == true)
      checkOwner()
      AdvanceObservation.verified(p.after.version)
    }

    private class Stable(
        val observation: FoundationDeepLinkInboxHeadProviderV1.Observation,
        val scope: FoundationDeepLinkInboxCodecV1.Scope,
        val head: FoundationDeepLinkInboxNamespaceV1.Head,
        val raw: ByteArray,
        val clear: ByteArray
    )

    private fun stable(allowUnpreparedTemp: Boolean = false): Stable {
      checkOwner()
      val s = owner.provider.observeExisting()
      if (s.stage() != FoundationDeepLinkInboxNamespaceV1.Stage.READY_SINGLE) {
        if (s.stage() == FoundationDeepLinkInboxNamespaceV1.Stage.READY_PAIR)
            journalObservedPending = true
        throw FoundationDeepLinkInboxHeadProviderV1.RecoveryRequired()
      }
      if (lease.read(FoundationDeepLinkInboxFilesV1.DataSlot.PREPARE) != null) {
        journalObservedPending = true
        throw FoundationDeepLinkInboxHeadProviderV1.RecoveryRequired()
      }
      if (lease.read(FoundationDeepLinkInboxFilesV1.DataSlot.ACTIVE_TEMP) != null ||
          (!allowUnpreparedTemp &&
              lease.read(FoundationDeepLinkInboxFilesV1.DataSlot.PREPARE_TEMP) != null))
          throw FoundationDeepLinkInboxHeadProviderV1.RecoveryRequired()
      val raw =
          lease.read(FoundationDeepLinkInboxFilesV1.DataSlot.ACTIVE)?.bytes()
              ?: throw FoundationDeepLinkInboxHeadProviderV1.Blocked()
      val a = owner.provider.openActive(raw, s)
      val b = owner.provider.openActive(raw, s)
      val head = s.snapshot().heads().single()
      FoundationDeepLinkInboxHeadProviderV1.need(
          a.frameHash() == head.digest &&
              a.ledger().getLong("version") == head.version &&
              a.canonicalBytes().contentEquals(b.canonicalBytes()))
      FoundationDeepLinkInboxHeadProviderV1.need(
          s.same(owner.provider.observeExisting()) &&
              lease
                  .read(FoundationDeepLinkInboxFilesV1.DataSlot.ACTIVE)
                  ?.bytes()
                  ?.contentEquals(raw) == true)
      checkOwner()
      return Stable(s, owner.provider.scope(s), head, raw, a.canonicalBytes())
    }

    private fun result(status: String): JournalState {
      val s = stable()
      return try {
        JournalState(status, s.scope, s.head.version, s.head.digest, s.clear)
      } finally {
        s.clear.fill(0)
      }
    }

    internal fun recoverJournal(): JournalState {
      checkOwner()
      val raw = lease.read(FoundationDeepLinkInboxFilesV1.DataSlot.PREPARE)?.bytes()
      if (raw == null) {
        val s = stable(true)
        try {
          val temp = lease.read(FoundationDeepLinkInboxFilesV1.DataSlot.PREPARE_TEMP)?.bytes()
          if (temp == null) return result("stable")
          FoundationDeepLinkInboxHeadProviderV1.need(
              s.observation.same(owner.provider.observeExisting()) &&
                  lease
                      .read(FoundationDeepLinkInboxFilesV1.DataSlot.ACTIVE)
                      ?.bytes()
                      ?.contentEquals(s.raw) == true)
          journalMutation()
          lease.removeExact(FoundationDeepLinkInboxFilesV1.Removable.PREPARE_TEMP, temp)
          return result("discardedUnprepared")
        } finally {
          s.clear.fill(0)
        }
      }
      // Even an authentication/read/close error with a formal WAL cannot be
      // reported as definite-not-committed. Retain this flag through FD close.
      journalUncertain = true
      var p = plan(true)
      val temp = lease.read(FoundationDeepLinkInboxFilesV1.DataSlot.ACTIVE_TEMP)?.bytes()
      if (temp != null && (p.activeAfter || !temp.contentEquals(p.prepared.candidateFrame()))) {
        // plan(true) requires a protected exact after head before any temp
        // discard. Before-only + temp is an impossible prefix and stays blocked.
        journalMutation()
        lease.removeExact(FoundationDeepLinkInboxFilesV1.Removable.ACTIVE_TEMP, temp)
      }
      journalMutation()
      advancePrepared()
      p = plan()
      val candidate = p.prepared.candidateFrame()
      val before = p.prepared.beforeFrame()
      if (!p.activeAfter) {
        if (lease.read(FoundationDeepLinkInboxFilesV1.DataSlot.ACTIVE_TEMP) == null) {
          journalMutation()
          lease.writeExclusiveTemp(FoundationDeepLinkInboxFilesV1.Temp.ACTIVE, candidate)
        }
        journalMutation()
        lease.publishExact(FoundationDeepLinkInboxFilesV1.Temp.ACTIVE, candidate, before)
      }
      journalMutation()
      collectPredecessor()
      p = plan()
      FoundationDeepLinkInboxHeadProviderV1.need(
          p.activeAfter &&
              p.observation.snapshot().heads() == listOf(p.after) &&
              p.raw.contentEquals(raw) &&
              lease.read(FoundationDeepLinkInboxFilesV1.DataSlot.ACTIVE_TEMP) == null)
      journalMutation()
      lease.removeExact(FoundationDeepLinkInboxFilesV1.Removable.PREPARE, raw)
      val done = result("committed")
      FoundationDeepLinkInboxHeadProviderV1.need(
          done.version == p.after.version && done.frameHash == p.after.digest)
      return done
    }

    internal fun commitJournal(candidate: JSONObject): JournalState {
      val s = stable()
      var clear: ByteArray? = null
      try {
        val frozen: JSONObject
        try {
          clear = FoundationDeepLinkInboxCodecV1.encode(candidate, s.scope)
          frozen = FoundationDeepLinkInboxCodecV1.decode(clear, s.scope)
          FoundationDeepLinkInboxCodecV1.validateSuccessor(
              FoundationDeepLinkInboxCodecV1.decode(s.clear, s.scope), frozen, s.scope)
        } catch (e: FoundationDeepLinkInboxCodecV1.Rejected) {
          if (e.code == "E_CAPACITY") throw FoundationDeepLinkInboxHeadProviderV1.Capacity()
          else throw JournalRejected()
        }
        val candidateSize = clear.size + 38
        val preparedSize =
            FoundationDeepLinkInboxPreparedCodecV1.FIXED_BYTES +
                s.scope.appId.length +
                s.raw.size +
                candidateSize +
                38
        if (s.observation.snapshot().total >= FoundationDeepLinkInboxNamespaceV1.LIMIT)
            throw FoundationDeepLinkInboxHeadProviderV1.Capacity()
        lease.preflightJournal(preparedSize, candidateSize)
        FoundationDeepLinkInboxHeadProviderV1.need(
            s.observation.same(owner.provider.observeExisting()) &&
                lease
                    .read(FoundationDeepLinkInboxFilesV1.DataSlot.ACTIVE)
                    ?.bytes()
                    ?.contentEquals(s.raw) == true)
        val alias =
            "${FoundationDeepLinkInboxNamespaceV1.base(owner.app)}.aes.${s.scope.inboxInstallation}"
        val key = FoundationDeepLinkInboxNamespaceV1.loaded(owner.backend, alias, true)
        val after = FoundationDeepLinkInboxCryptoV1.sealActive(frozen, s.scope, key)
        val transaction = java.util.UUID.randomUUID().toString()
        val prepared =
            FoundationDeepLinkInboxPreparedCryptoV1.sealPrepared(
                s.raw, after, s.scope, transaction, key)
        FoundationDeepLinkInboxHeadProviderV1.need(
            after.size == candidateSize && prepared.size == preparedSize)
        owner.provider.openPrepared(prepared, s.observation)
        FoundationDeepLinkInboxHeadProviderV1.need(
            s.observation.same(owner.provider.observeExisting()) &&
                lease
                    .read(FoundationDeepLinkInboxFilesV1.DataSlot.ACTIVE)
                    ?.bytes()
                    ?.contentEquals(s.raw) == true)
        journalMutation()
        lease.writeExclusiveTemp(FoundationDeepLinkInboxFilesV1.Temp.PREPARE, prepared)
        journalMutation()
        lease.publishExact(FoundationDeepLinkInboxFilesV1.Temp.PREPARE, prepared, null)
        val done = recoverJournal()
        FoundationDeepLinkInboxHeadProviderV1.need(
            done.status == "committed" &&
                done.version == s.head.version + 1 &&
                done.frameHash == FoundationDeepLinkInboxBootstrapCodecV1.hash(after))
        return done
      } finally {
        clear?.fill(0)
        s.clear.fill(0)
      }
    }

    private class StorePlan(
        val observation: FoundationDeepLinkInboxHeadProviderV1.Observation,
        val prepared: FoundationDeepLinkInboxStorePreparedCryptoV2.PreparedCandidate,
        val raw: ByteArray,
        val source: FoundationDeepLinkInboxFilesV1.ByteObservation,
        val active: FoundationDeepLinkInboxFilesV1.ByteObservation,
        val activeAfter: Boolean,
        val before: FoundationDeepLinkInboxNamespaceV1.Head?,
        val after: FoundationDeepLinkInboxNamespaceV1.Head
    )

    private fun storePlan(recoverTornActiveTemp: Boolean = false): StorePlan {
      checkOwner()
      val s = owner.provider.observeExisting()
      FoundationDeepLinkInboxHeadProviderV1.need(s.snapshot().headReady != null)
      val source =
          lease.read(FoundationDeepLinkInboxFilesV1.DataSlot.PREPARE)
              ?: throw FoundationDeepLinkInboxHeadProviderV1.Blocked()
      val raw = source.bytes()
      FoundationDeepLinkInboxHeadProviderV1.need(
          lease.read(FoundationDeepLinkInboxFilesV1.DataSlot.PREPARE_TEMP) == null)
      val p = owner.provider.openStorePrepared(raw, s)
      val beforeRaw = p.beforeFrame()
      val afterRaw = p.candidateFrame()
      val oldHead = s.snapshot().heads().find { it.version == p.beforeVersion }
      val after =
          FoundationDeepLinkInboxNamespaceV1.Head(
              p.afterVersion,
              FoundationDeepLinkInboxBootstrapCodecV1.hash(afterRaw),
              p.transactionId)
      // Old transaction is already OS bound; it is not chosen by prepared body.
      val before = oldHead
      FoundationDeepLinkInboxHeadProviderV1.need(
          before == null ||
              before.digest == FoundationDeepLinkInboxBootstrapCodecV1.hash(beforeRaw))
      val heads = s.snapshot().heads()
      FoundationDeepLinkInboxHeadProviderV1.need(
          heads.isNotEmpty() && heads.all { it == before || it == after })
      val active =
          lease.read(FoundationDeepLinkInboxFilesV1.DataSlot.ACTIVE)
              ?: throw FoundationDeepLinkInboxHeadProviderV1.Blocked()
      val activeRaw = active.bytes()
      val isAfter = activeRaw.contentEquals(afterRaw)
      FoundationDeepLinkInboxHeadProviderV1.need(isAfter || activeRaw.contentEquals(beforeRaw))
      FoundationDeepLinkInboxHeadProviderV1.need(!isAfter || heads.contains(after))
      val temp = lease.read(FoundationDeepLinkInboxFilesV1.DataSlot.ACTIVE_TEMP)?.bytes()
      FoundationDeepLinkInboxHeadProviderV1.need(
          temp == null ||
              (heads.contains(after) && (recoverTornActiveTemp || temp.contentEquals(afterRaw))))
      if (!isAfter && temp == null)
          lease.preflightTemp(FoundationDeepLinkInboxFilesV1.Temp.ACTIVE, afterRaw.size)
      lease.syncExact(FoundationDeepLinkInboxFilesV1.DataSlot.PREPARE, raw)
      lease.syncParent()
      FoundationDeepLinkInboxHeadProviderV1.need(s.same(owner.provider.observeExisting()))
      checkOwner()
      storeExact(FoundationDeepLinkInboxFilesV1.DataSlot.PREPARE, source)
      storeExact(FoundationDeepLinkInboxFilesV1.DataSlot.ACTIVE, active)
      return StorePlan(s, p, raw, source, active, isAfter, before, after)
    }

    private fun storeAdvancePrepared(): AdvanceObservation =
        FoundationDeepLinkInboxHeadProviderV1.guard {
          val p = storePlan()
          val heads = p.observation.snapshot().heads()
          var added: String? = null
          if (!heads.contains(p.after)) {
            FoundationDeepLinkInboxHeadProviderV1.need(
                heads.size == 1 && heads.single() == p.before && !p.activeAfter)
            if (p.observation.snapshot().total >= FoundationDeepLinkInboxNamespaceV1.LIMIT)
                throw FoundationDeepLinkInboxHeadProviderV1.Capacity()
            checkOwner()
            FoundationDeepLinkInboxHeadProviderV1.need(
                p.observation.same(owner.provider.observeExisting()))
            storeExact(FoundationDeepLinkInboxFilesV1.DataSlot.PREPARE, p.source)
            storeExact(FoundationDeepLinkInboxFilesV1.DataSlot.ACTIVE, p.active)
            val alias =
                FoundationDeepLinkInboxNamespaceV1.headAlias(
                    owner.app, owner.provider.storeScope(p.observation).inboxInstallation, p.after)
            try {
              owner.backend.createHeadKey(alias)
            } catch (_: Exception) {
              throw FoundationDeepLinkInboxHeadProviderV1.Unknown()
            }
            added = alias
          }
          val after = owner.provider.observeExisting()
          val expected = (heads + p.after).distinct().sortedBy { it.version }
          FoundationDeepLinkInboxHeadProviderV1.need(
              after.snapshot().heads() == expected &&
                  p.observation.transition(after, added = added))
          owner.provider.openStorePrepared(p.raw, after)
          storeExact(FoundationDeepLinkInboxFilesV1.DataSlot.PREPARE, p.source)
          storeExact(FoundationDeepLinkInboxFilesV1.DataSlot.ACTIVE, p.active)
          FoundationDeepLinkInboxHeadProviderV1.need(
              lease
                  .read(FoundationDeepLinkInboxFilesV1.DataSlot.PREPARE)
                  ?.bytes()
                  ?.contentEquals(p.raw) == true)
          checkOwner()
          AdvanceObservation.verified(p.after.version)
        }

    private fun storeCollectPredecessor(): AdvanceObservation =
        FoundationDeepLinkInboxHeadProviderV1.guard {
          val p = storePlan()
          var removed: String? = null
          FoundationDeepLinkInboxHeadProviderV1.need(
              p.activeAfter && p.observation.snapshot().heads().contains(p.after))
          FoundationDeepLinkInboxHeadProviderV1.need(
              lease.read(FoundationDeepLinkInboxFilesV1.DataSlot.ACTIVE_TEMP) == null)
          lease.syncExact(
              FoundationDeepLinkInboxFilesV1.DataSlot.ACTIVE, p.prepared.candidateFrame())
          lease.syncParent()
          FoundationDeepLinkInboxHeadProviderV1.need(
              p.observation.same(owner.provider.observeExisting()))
          checkOwner()
          if (p.observation.snapshot().heads().size == 2) {
            storeExact(FoundationDeepLinkInboxFilesV1.DataSlot.PREPARE, p.source)
            storeExact(FoundationDeepLinkInboxFilesV1.DataSlot.ACTIVE, p.active)
            val alias =
                FoundationDeepLinkInboxNamespaceV1.headAlias(
                    owner.app,
                    owner.provider.storeScope(p.observation).inboxInstallation,
                    p.before ?: throw FoundationDeepLinkInboxHeadProviderV1.Blocked())
            try {
              owner.backend.deleteHeadKey(alias)
            } catch (_: Exception) {
              throw FoundationDeepLinkInboxHeadProviderV1.Unknown()
            }
            removed = alias
          }
          val now = owner.provider.observeExisting()
          FoundationDeepLinkInboxHeadProviderV1.need(
              now.snapshot().heads() == listOf(p.after) &&
                  p.observation.transition(now, removed = removed))
          owner.provider.openStorePrepared(p.raw, now)
          storeExact(FoundationDeepLinkInboxFilesV1.DataSlot.PREPARE, p.source)
          storeExact(FoundationDeepLinkInboxFilesV1.DataSlot.ACTIVE, p.active)
          FoundationDeepLinkInboxHeadProviderV1.need(
              lease
                  .read(FoundationDeepLinkInboxFilesV1.DataSlot.ACTIVE)
                  ?.bytes()
                  ?.contentEquals(p.prepared.candidateFrame()) == true &&
                  lease
                      .read(FoundationDeepLinkInboxFilesV1.DataSlot.PREPARE)
                      ?.bytes()
                      ?.contentEquals(p.raw) == true)
          checkOwner()
          AdvanceObservation.verified(p.after.version)
        }

    private class StoreStable(
        val observation: FoundationDeepLinkInboxHeadProviderV1.Observation,
        val scope: FoundationDeepLinkInboxStoreCodecV2.Scope,
        val head: FoundationDeepLinkInboxNamespaceV1.Head,
        val raw: ByteArray,
        val clear: ByteArray,
        val active: FoundationDeepLinkInboxFilesV1.ByteObservation
    )

    private fun storeExact(
        slot: FoundationDeepLinkInboxFilesV1.DataSlot,
        original: FoundationDeepLinkInboxFilesV1.ByteObservation
    ) {
      val now = lease.read(slot)
      FoundationDeepLinkInboxHeadProviderV1.need(
          now != null && now.node == original.node && now.bytes().contentEquals(original.bytes()))
    }

    private fun storeStable(allowUnpreparedTemp: Boolean = false): StoreStable {
      checkOwner()
      val s = owner.provider.observeExisting()
      if (s.stage() != FoundationDeepLinkInboxNamespaceV1.Stage.READY_SINGLE) {
        if (s.stage() == FoundationDeepLinkInboxNamespaceV1.Stage.READY_PAIR)
            journalObservedPending = true
        throw FoundationDeepLinkInboxHeadProviderV1.RecoveryRequired()
      }
      if (lease.read(FoundationDeepLinkInboxFilesV1.DataSlot.PREPARE) != null) {
        journalObservedPending = true
        throw FoundationDeepLinkInboxHeadProviderV1.RecoveryRequired()
      }
      if (lease.read(FoundationDeepLinkInboxFilesV1.DataSlot.ACTIVE_TEMP) != null ||
          (!allowUnpreparedTemp &&
              lease.read(FoundationDeepLinkInboxFilesV1.DataSlot.PREPARE_TEMP) != null))
          throw FoundationDeepLinkInboxHeadProviderV1.RecoveryRequired()
      val active =
          lease.read(FoundationDeepLinkInboxFilesV1.DataSlot.ACTIVE)
              ?: throw FoundationDeepLinkInboxHeadProviderV1.Blocked()
      val raw = active.bytes()
      val a = owner.provider.openStoreActive(raw, s)
      val b = owner.provider.openStoreActive(raw, s)
      val head = s.snapshot().heads().single()
      FoundationDeepLinkInboxHeadProviderV1.need(
          a.frameHash() == head.digest &&
              a.ledger().getLong("version") == head.version &&
              a.canonicalBytes().contentEquals(b.canonicalBytes()))
      FoundationDeepLinkInboxHeadProviderV1.need(
          s.same(owner.provider.observeExisting()) &&
              lease
                  .read(FoundationDeepLinkInboxFilesV1.DataSlot.ACTIVE)
                  ?.bytes()
                  ?.contentEquals(raw) == true)
      checkOwner()
      storeExact(FoundationDeepLinkInboxFilesV1.DataSlot.ACTIVE, active)
      return StoreStable(s, owner.provider.storeScope(s), head, raw, a.canonicalBytes(), active)
    }

    private fun storeResult(status: String): StoreJournalState {
      val s = storeStable()
      return try {
        StoreJournalState(status, s.scope, s.head.version, s.head.digest, s.clear)
      } finally {
        s.clear.fill(0)
      }
    }

    internal fun recoverStoreJournal(): StoreJournalState {
      checkOwner()
      val raw = lease.read(FoundationDeepLinkInboxFilesV1.DataSlot.PREPARE)?.bytes()
      if (raw == null) {
        val s = storeStable(true)
        try {
          val temp = lease.read(FoundationDeepLinkInboxFilesV1.DataSlot.PREPARE_TEMP)?.bytes()
          if (temp == null) return storeResult("stable")
          FoundationDeepLinkInboxHeadProviderV1.need(
              s.observation.same(owner.provider.observeExisting()) &&
                  lease
                      .read(FoundationDeepLinkInboxFilesV1.DataSlot.ACTIVE)
                      ?.bytes()
                      ?.contentEquals(s.raw) == true)
          journalMutation()
          lease.removeExact(FoundationDeepLinkInboxFilesV1.Removable.PREPARE_TEMP, temp)
          return storeResult("discardedUnprepared")
        } finally {
          s.clear.fill(0)
        }
      }
      // Even an authentication/read/close error with a formal WAL cannot be
      // reported as definite-not-committed. Retain this flag through FD close.
      journalUncertain = true
      var p = storePlan(true)
      val temp = lease.read(FoundationDeepLinkInboxFilesV1.DataSlot.ACTIVE_TEMP)?.bytes()
      if (temp != null && (p.activeAfter || !temp.contentEquals(p.prepared.candidateFrame()))) {
        // plan(true) requires a protected exact after head before any temp
        // discard. Before-only + temp is an impossible prefix and stays blocked.
        journalMutation()
        lease.removeExact(FoundationDeepLinkInboxFilesV1.Removable.ACTIVE_TEMP, temp)
      }
      journalMutation()
      storeAdvancePrepared()
      p = storePlan()
      val candidate = p.prepared.candidateFrame()
      val before = p.prepared.beforeFrame()
      if (!p.activeAfter) {
        if (lease.read(FoundationDeepLinkInboxFilesV1.DataSlot.ACTIVE_TEMP) == null) {
          journalMutation()
          lease.writeExclusiveTemp(FoundationDeepLinkInboxFilesV1.Temp.ACTIVE, candidate)
        }
        journalMutation()
        lease.publishExact(FoundationDeepLinkInboxFilesV1.Temp.ACTIVE, candidate, before)
      }
      journalMutation()
      storeCollectPredecessor()
      p = storePlan()
      FoundationDeepLinkInboxHeadProviderV1.need(
          p.activeAfter &&
              p.observation.snapshot().heads() == listOf(p.after) &&
              p.raw.contentEquals(raw) &&
              lease.read(FoundationDeepLinkInboxFilesV1.DataSlot.ACTIVE_TEMP) == null)
      journalMutation()
      lease.removeExact(FoundationDeepLinkInboxFilesV1.Removable.PREPARE, raw)
      val done = storeResult("committed")
      FoundationDeepLinkInboxHeadProviderV1.need(
          done.version == p.after.version && done.frameHash == p.after.digest)
      return done
    }

    private fun writeStore(
        s: StoreStable,
        candidate: JSONObject,
        mode: Int,
        scratch: FoundationDeepLinkInboxFilesV1.ByteObservation? = null
    ): StoreJournalState {
      var clear: ByteArray? = null
      try {
        val frozen: JSONObject
        try {
          clear = FoundationDeepLinkInboxStoreCodecV2.encodeProjection(candidate, s.scope)
          frozen = FoundationDeepLinkInboxStoreCodecV2.decodeProjection(clear, s.scope)
        } catch (e: FoundationDeepLinkInboxStoreCodecV2.Rejected) {
          if (e.code == "E_CAPACITY") throw FoundationDeepLinkInboxHeadProviderV1.Capacity()
          else throw JournalRejected()
        }
        val candidateSize = clear.size + 38
        val preparedSize =
            FoundationDeepLinkInboxStorePreparedCodecV2.FIXED_BYTES +
                s.scope.appId.length +
                s.raw.size +
                candidateSize +
                38
        if (s.observation.snapshot().total >= FoundationDeepLinkInboxNamespaceV1.LIMIT)
            throw FoundationDeepLinkInboxHeadProviderV1.Capacity()
        if (scratch == null) lease.preflightJournal(preparedSize, candidateSize)
        else lease.preflightJournalAfterUnpreparedDiscard(scratch, preparedSize, candidateSize)
        FoundationDeepLinkInboxHeadProviderV1.need(
            s.observation.same(owner.provider.observeExisting()) &&
                lease
                    .read(FoundationDeepLinkInboxFilesV1.DataSlot.ACTIVE)
                    ?.bytes()
                    ?.contentEquals(s.raw) == true)
        storeExact(FoundationDeepLinkInboxFilesV1.DataSlot.ACTIVE, s.active)
        val alias =
            "${FoundationDeepLinkInboxNamespaceV1.base(owner.app)}.aes.${s.scope.inboxInstallation}"
        val key = FoundationDeepLinkInboxNamespaceV1.loaded(owner.backend, alias, true)
        val after = FoundationDeepLinkInboxStoreCryptoV2.sealActive(frozen, s.scope, key)
        val transaction = java.util.UUID.randomUUID().toString()
        val prepared =
            FoundationDeepLinkInboxStorePreparedCryptoV2.sealPrepared(
                s.raw,
                after,
                s.scope,
                transaction,
                key,
                FoundationDeepLinkInboxStorePreparedCodecV2.Reference(mode, 0, ByteArray(32)))
        FoundationDeepLinkInboxHeadProviderV1.need(
            after.size == candidateSize && prepared.size == preparedSize)
        owner.provider.openStorePrepared(prepared, s.observation)
        FoundationDeepLinkInboxHeadProviderV1.need(
            s.observation.same(owner.provider.observeExisting()) &&
                lease
                    .read(FoundationDeepLinkInboxFilesV1.DataSlot.ACTIVE)
                    ?.bytes()
                    ?.contentEquals(s.raw) == true)
        storeExact(FoundationDeepLinkInboxFilesV1.DataSlot.ACTIVE, s.active)
        if (scratch != null) {
          lease.preflightJournalAfterUnpreparedDiscard(scratch, prepared.size, after.size)
          storeExact(FoundationDeepLinkInboxFilesV1.DataSlot.ACTIVE, s.active)
          journalMutation()
          lease.removeExactScratch(scratch)
        }
        lease.preflightJournal(prepared.size, after.size)
        FoundationDeepLinkInboxHeadProviderV1.need(
            s.observation.same(owner.provider.observeExisting()))
        storeExact(FoundationDeepLinkInboxFilesV1.DataSlot.ACTIVE, s.active)
        journalMutation()
        lease.writeExclusiveTemp(FoundationDeepLinkInboxFilesV1.Temp.PREPARE, prepared)
        journalMutation()
        lease.publishExact(FoundationDeepLinkInboxFilesV1.Temp.PREPARE, prepared, null)
        val done = recoverStoreJournal()
        FoundationDeepLinkInboxHeadProviderV1.need(
            done.status == "committed" &&
                done.version == s.head.version + 1 &&
                done.frameHash == FoundationDeepLinkInboxBootstrapCodecV1.hash(after))
        return done
      } finally {
        clear?.fill(0)
        s.clear.fill(0)
      }
    }

    internal fun commitStoreJournal(candidate: JSONObject): StoreJournalState =
        writeStore(storeStable(), candidate, 0)

    internal fun migrateStoreJournal(): StoreJournalState {
      checkOwner()
      val raw = lease.read(FoundationDeepLinkInboxFilesV1.DataSlot.PREPARE)?.bytes()
      if (raw != null) {
        if (FoundationDeepLinkInboxHeadProviderV1.isNonLegacyFrame(raw))
            return recoverStoreJournal()
        FoundationDeepLinkInboxHeadProviderV1.need(raw.size >= 5 && raw[4] == 1.toByte())
        recoverJournal()
      }
      val active =
          lease.read(FoundationDeepLinkInboxFilesV1.DataSlot.ACTIVE)?.bytes()
              ?: throw FoundationDeepLinkInboxHeadProviderV1.Blocked()
      if (FoundationDeepLinkInboxHeadProviderV1.isNonLegacyFrame(active))
          return recoverStoreJournal()
      // Explicit V1 source branch, never a failed-V2 decrypt fallback.
      FoundationDeepLinkInboxHeadProviderV1.need(active.size >= 5 && active[4] == 1.toByte())
      val sourceActive =
          lease.read(FoundationDeepLinkInboxFilesV1.DataSlot.ACTIVE)
              ?: throw FoundationDeepLinkInboxHeadProviderV1.Blocked()
      val old = stable(true)
      storeExact(FoundationDeepLinkInboxFilesV1.DataSlot.ACTIVE, sourceActive)
      try {
        val temp = lease.read(FoundationDeepLinkInboxFilesV1.DataSlot.PREPARE_TEMP)
        val ledger = FoundationDeepLinkInboxCodecV1.decode(old.clear, old.scope)
        FoundationDeepLinkInboxHeadProviderV1.need(old.head.version < 9007199254740991L)
        ledger
            .put("formatVersion", 2)
            .put("purpose", FoundationDeepLinkInboxStoreCodecV2.PURPOSE)
            .put("version", old.head.version + 1)
            .put("projection", JSONObject.NULL)
        val records = ledger.getJSONArray("records")
        for (i in 0 until records.length()) records
            .getJSONObject(i)
            .put("envelope", JSONObject.NULL)
        val source =
            StoreStable(
                old.observation,
                owner.provider.storeScope(old.observation),
                old.head,
                old.raw,
                old.clear.copyOf(),
                sourceActive)
        return writeStore(source, ledger, 1, temp)
      } finally {
        old.clear.fill(0)
      }
    }

    override fun toString() = "InboxHeadWriterContext(private)"

    internal companion object {
      fun journal(
          owner: FoundationDeepLinkInboxHeadWriterV1,
          candidate: JSONObject?
      ): JournalState {
        var context: WriterContext? = null
        var leaseFinalized = false
        var observedPair = false
        try {
          val observed = owner.provider.observeExisting()
          observedPair = observed.stage() == FoundationDeepLinkInboxNamespaceV1.Stage.READY_PAIR
          FoundationDeepLinkInboxHeadProviderV1.need(observed.snapshot().headReady != null)
          var outcome: Result<JournalState>? = null
          owner.filesFactory(owner.provider.scope(observed)).withExistingLease { lease ->
            try {
              FoundationDeepLinkInboxHeadProviderV1.need(
                  lease.access == FoundationDeepLinkInboxFilesV1.Access.READ_WRITE &&
                      observed.same(owner.provider.observeExisting()))
              val c = WriterContext(owner, lease)
              context = c
              try {
                c.legacyBarrier()
                outcome =
                    Result.success(
                        if (candidate == null) c.recoverJournal() else c.commitJournal(candidate))
              } finally {
                c.invalidate()
              }
            } catch (e: Exception) {
              outcome = Result.failure(e)
            }
          }
          leaseFinalized = true
          return (outcome ?: throw FoundationDeepLinkInboxHeadProviderV1.Blocked()).getOrThrow()
        } catch (e: Exception) {
          // context lives past the Files final checkpoint, kernel unlock and
          // physical descriptor close; invalidating it must not erase uncertainty.
          if (context?.journalUncertain == true ||
              ((context?.journalObservedPending == true || observedPair) && !leaseFinalized))
              throw JournalUnknown()
          if (e is JournalRejected) throw e
          return FoundationDeepLinkInboxHeadProviderV1.guard { throw e }
        }
      }

      fun store(
          owner: FoundationDeepLinkInboxHeadWriterV1,
          candidate: JSONObject?,
          migrate: Boolean
      ): StoreJournalState {
        var context: WriterContext? = null
        var finalized = false
        var entered = false
        var observedPair = false
        try {
          val observed = owner.provider.observeExisting()
          observedPair = observed.stage() == FoundationDeepLinkInboxNamespaceV1.Stage.READY_PAIR
          FoundationDeepLinkInboxHeadProviderV1.need(observed.snapshot().headReady != null)
          var outcome: Result<StoreJournalState>? = null
          (owner.journalOuter ?: throw FoundationDeepLinkInboxHeadProviderV1.Blocked())
              .withExistingJournalOwner { outer ->
                entered = true
                owner.filesFactory(owner.provider.scope(observed)).withBorrowedJournalLease(
                    outer) { lease ->
                      entered = true
                      try {
                        FoundationDeepLinkInboxHeadProviderV1.need(
                            lease.access == FoundationDeepLinkInboxFilesV1.Access.READ_WRITE &&
                                observed.same(owner.provider.observeExisting()))
                        val c = WriterContext(owner, lease)
                        context = c
                        try {
                          outcome =
                              Result.success(
                                  if (migrate) c.migrateStoreJournal()
                                  else if (candidate == null) c.recoverStoreJournal()
                                  else c.commitStoreJournal(candidate))
                        } finally {
                          c.invalidate()
                        }
                      } catch (e: Exception) {
                        outcome = Result.failure(e)
                      }
                    }
              }
          finalized = true
          return (outcome ?: throw FoundationDeepLinkInboxHeadProviderV1.Blocked()).getOrThrow()
        } catch (e: Exception) {
          if (e is FoundationDeepLinkInboxBootstrapFilesV1.JournalUncertain ||
              context?.journalUncertain == true ||
              (entered && !finalized) ||
              (observedPair && !finalized))
              throw JournalUnknown()
          if (e is JournalRejected) throw e
          if (e is FoundationDeepLinkInboxStorePreparedCryptoV2.InvalidInput ||
              e is FoundationDeepLinkInboxStoreCryptoV2.InvalidInput)
              throw JournalRejected()
          return FoundationDeepLinkInboxHeadProviderV1.guard { throw e }
        }
      }

      fun <T> run(owner: FoundationDeepLinkInboxHeadWriterV1, work: (WriterContext) -> T): T =
          FoundationDeepLinkInboxHeadProviderV1.guard {
            val observed = owner.provider.observeExisting()
            FoundationDeepLinkInboxHeadProviderV1.need(observed.snapshot().headReady != null)
            var outcome: Result<T>? = null
            owner.filesFactory(owner.provider.scope(observed)).withExistingLease { lease ->
              // Files normalizes unknown callback exceptions. Retain the private
              // outcome until its actual FD close/final checkpoint has succeeded.
              try {
                FoundationDeepLinkInboxHeadProviderV1.need(
                    lease.access == FoundationDeepLinkInboxFilesV1.Access.READ_WRITE &&
                        observed.same(owner.provider.observeExisting()))
                val c = WriterContext(owner, lease)
                try {
                  c.legacyBarrier()
                  outcome = Result.success(work(c))
                } finally {
                  c.invalidate()
                }
              } catch (e: Exception) {
                outcome = Result.failure(e)
              }
            }
            val result = outcome ?: throw FoundationDeepLinkInboxHeadProviderV1.Blocked()
            result.getOrThrow()
          }
    }
  }

  class JournalUnknown : IllegalStateException("E_INBOX_JOURNAL_UNKNOWN")

  class JournalRejected : IllegalArgumentException("E_INVALID_REQUEST")

  internal class JournalState(
      val status: String,
      val scope: FoundationDeepLinkInboxCodecV1.Scope,
      val version: Long,
      val frameHash: String,
      clear: ByteArray
  ) {
    private val captured = clear.copyOf()

    fun canonicalBytes() = captured.copyOf()

    override fun toString() = "InboxJournalState(private-at-operation)"
  }

  internal class StoreJournalState(
      val status: String,
      val scope: FoundationDeepLinkInboxStoreCodecV2.Scope,
      val version: Long,
      val frameHash: String,
      clear: ByteArray
  ) {
    private val captured = clear.copyOf()

    fun canonicalBytes() = captured.copyOf()
  }

  internal fun commitStoreJournal(candidate: JSONObject) =
      WriterContext.store(this, candidate, false)

  internal fun recoverStoreJournal() = WriterContext.store(this, null, false)

  internal fun migrateStoreJournal() = WriterContext.store(this, null, true)

  internal fun commitJournal(candidate: JSONObject) = WriterContext.journal(this, candidate)

  internal fun recoverJournal() = WriterContext.journal(this, null)

  class AdvanceObservation private constructor(val version: Long) {
    override fun toString() = "InboxHeadAdvance(private-not-current)"

    internal companion object {
      fun verified(version: Long) = AdvanceObservation(version)
    }
  }

  fun <T> withExistingWritable(work: (WriterContext) -> T): T = WriterContext.run(this, work)

  internal class AndroidBackend(context: Context) :
      FoundationDeepLinkInboxNamespaceV1.AndroidBackend(), Backend {
    private val app =
        context.applicationContext.packageName.also { FoundationDeepLinkInboxCodecV1.app(it) }

    private fun checkCreate(alias: String) {
      val s = FoundationDeepLinkInboxNamespaceV1.observe(app, this)
      check(s.complete != null && s.total < 4096)
      val b = FoundationDeepLinkInboxNamespaceV1.base(app)
      check(alias.startsWith("$b.") && alias.length <= 249)
      val p = alias.substring(b.length + 1).split('.')
      fun hex(v: String) = v.length == 64 && v.all { it in '0'..'9' || it in 'a'..'f' }
      when (p[0]) {
        "head-intent" ->
            check(p.size == 3 && p[1] == s.installation && hex(p[2]) && !s.hasHeadEvidence())
        "head-ready" ->
            check(
                p.size == 2 &&
                    p[1] == s.headIntent &&
                    s.stage() == FoundationDeepLinkInboxNamespaceV1.Stage.SEED_HEAD)
        "head" -> {
          check(p.size == 5 && p[1] == s.installation && hex(p[3]))
          val v = p[2].toLongOrNull() ?: error("invalid")
          val head = FoundationDeepLinkInboxNamespaceV1.Head(v, p[3], p[4])
          check(FoundationDeepLinkInboxNamespaceV1.headAlias(app, p[1], head) == alias)
          if (s.headReady == null)
              check(
                  s.stage() == FoundationDeepLinkInboxNamespaceV1.Stage.SEED_INTENT &&
                      v == 1L &&
                      p[3] == s.headIntent &&
                      p[4] == s.installation)
          else
              check(
                  s.heads().size == 1 &&
                      s.heads().single().version < 9007199254740991L &&
                      v == s.heads().single().version + 1)
        }
        else -> error("invalid")
      }
    }

    override fun createHeadKey(alias: String) {
      checkCreate(alias)
      check(!store().containsAlias(alias))
      val spec =
          KeyGenParameterSpec.Builder(
                  alias, KeyProperties.PURPOSE_SIGN or KeyProperties.PURPOSE_VERIFY)
              .setKeySize(256)
              .setDigests(KeyProperties.DIGEST_SHA256)
              .setUserAuthenticationRequired(false)
              .build()
      KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_HMAC_SHA256, "AndroidKeyStore").apply {
        init(spec)
        generateKey()
      }
    }

    override fun deleteHeadKey(alias: String) {
      val s = FoundationDeepLinkInboxNamespaceV1.observe(app, this)
      check(s.headReady != null && s.heads().size == 2)
      check(
          alias ==
              FoundationDeepLinkInboxNamespaceV1.headAlias(
                  app, s.installation!!, s.heads().first()))
      check(store().containsAlias(alias))
      store().deleteEntry(alias)
    }
  }

  companion object {
    fun forNativeContext(context: Context): FoundationDeepLinkInboxHeadWriterV1 =
        FoundationDeepLinkInboxHeadProviderV1.guard {
          val actual = context.applicationContext
          val app = actual.packageName
          FoundationDeepLinkInboxCodecV1.app(app)
          val b = AndroidBackend(actual)
          FoundationDeepLinkInboxHeadWriterV1(
              app, b, FoundationDeepLinkInboxHeadProviderV1.forNativeContext(actual)) { s ->
                FoundationDeepLinkInboxFilesV1.forExistingNativeContext(actual, s)
              }
        }

    internal fun forJournalNativeContext(context: Context): FoundationDeepLinkInboxHeadWriterV1 =
        FoundationDeepLinkInboxHeadProviderV1.guard {
          val actual = context.applicationContext
          val app = actual.packageName
          FoundationDeepLinkInboxCodecV1.app(app)
          val b = AndroidBackend(actual)
          FoundationDeepLinkInboxHeadWriterV1(
              app,
              b,
              FoundationDeepLinkInboxHeadProviderV1.forNativeContext(actual),
              FoundationDeepLinkInboxBootstrapFilesV1.forNativeContext(actual)) { s ->
                FoundationDeepLinkInboxFilesV1.forJournalNativeContext(actual, s)
              }
        }

    internal fun forJournalNativeTesting(
        app: String,
        keys: Backend,
        files: FoundationDeepLinkInboxFilesV1.Backend
    ): FoundationDeepLinkInboxHeadWriterV1 {
      FoundationDeepLinkInboxHeadProviderV1.need(files.appId == app)
      return FoundationDeepLinkInboxHeadWriterV1(
          app, keys, FoundationDeepLinkInboxHeadProviderV1.forNativeTesting(app, keys)) { s ->
            FoundationDeepLinkInboxFilesV1.forJournalNativeTesting(s, files)
          }
    }

    internal fun forStoreNativeTesting(
        app: String,
        keys: Backend,
        files: FoundationDeepLinkInboxFilesV1.Backend,
        bootstrap: FoundationDeepLinkInboxBootstrapFilesV1.Backend
    ): FoundationDeepLinkInboxHeadWriterV1 {
      FoundationDeepLinkInboxHeadProviderV1.need(files.appId == app && bootstrap.appId == app)
      return FoundationDeepLinkInboxHeadWriterV1(
          app,
          keys,
          FoundationDeepLinkInboxHeadProviderV1.forNativeTesting(app, keys),
          FoundationDeepLinkInboxBootstrapFilesV1.forNativeTesting(bootstrap)) { s ->
            FoundationDeepLinkInboxFilesV1.forJournalNativeTesting(s, files)
          }
    }

    internal fun forNativeTesting(
        app: String,
        keys: Backend,
        files: FoundationDeepLinkInboxFilesV1.Backend
    ): FoundationDeepLinkInboxHeadWriterV1 {
      FoundationDeepLinkInboxHeadProviderV1.need(files.appId == app)
      return FoundationDeepLinkInboxHeadWriterV1(
          app, keys, FoundationDeepLinkInboxHeadProviderV1.forNativeTesting(app, keys)) { s ->
            FoundationDeepLinkInboxFilesV1.forNativeTesting(s, files)
          }
    }
  }
}
