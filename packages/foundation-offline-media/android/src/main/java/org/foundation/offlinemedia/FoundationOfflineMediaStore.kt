package org.foundation.offlinemedia

import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import java.io.ByteArrayOutputStream
import java.security.KeyStore
import java.util.concurrent.ConcurrentHashMap
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/**
 * Android Keystore-backed scoped encrypted offline media store with Range resume metadata
 * and session epoch key revocation.
 */
class FoundationOfflineMediaStore(
    private val keyStoreProvider: String = ANDROID_KEYSTORE_PROVIDER
) {
    companion object {
        const val ANDROID_KEYSTORE_PROVIDER = "AndroidKeyStore"
        const val KEY_ALIAS_PREFIX = "foundation_offline_media_key_"
        const val CIPHER_TRANSFORMATION = "AES/GCM/NoPadding"
        const val GCM_TAG_LENGTH_BITS = 128

        const val E_OFFLINE_AUTH_REQUIRED = "E_OFFLINE_AUTH_REQUIRED"
        const val E_OFFLINE_USER_MISMATCH = "E_OFFLINE_USER_MISMATCH"
        const val E_OFFLINE_KEY_REVOKED = "E_OFFLINE_KEY_REVOKED"
        const val E_OFFLINE_VIP_REQUIRED = "E_OFFLINE_VIP_REQUIRED"
        const val E_OFFLINE_NOT_FOUND = "E_OFFLINE_NOT_FOUND"
    }

    class OfflineMediaException(
        val errorCode: String,
        message: String
    ) : RuntimeException("$errorCode: $message")

    data class RangeResumeMetadata(
        val mediaId: String,
        val userId: String,
        val sessionEpoch: Long,
        val requiresVip: Boolean,
        val bytesDownloaded: Long,
        val totalBytes: Long,
        val state: String,
        val encrypted: Boolean
    )

    private data class EncryptedChunk(
        val iv: ByteArray,
        val ciphertext: ByteArray
    )

    private data class StoredRecord(
        val mediaId: String,
        val userId: String,
        val sessionEpoch: Long,
        val requiresVip: Boolean,
        var bytesDownloaded: Long,
        var totalBytes: Long,
        var state: String,
        val chunks: MutableList<EncryptedChunk> = mutableListOf()
    )

    private val records = ConcurrentHashMap<String, StoredRecord>()
    private val revokedEpochs = ConcurrentHashMap.newKeySet<Long>()
    private val activeAliasesByEpoch = ConcurrentHashMap<Long, MutableSet<String>>()

    private fun keyAliasFor(userId: String, sessionEpoch: Long): String {
        return "${KEY_ALIAS_PREFIX}${userId}_epoch_${sessionEpoch}"
    }

    private fun getOrCreateSecretKey(userId: String, sessionEpoch: Long): SecretKey {
        if (revokedEpochs.contains(sessionEpoch)) {
            throw OfflineMediaException(
                E_OFFLINE_KEY_REVOKED,
                "Session epoch $sessionEpoch has been revoked"
            )
        }
        val alias = keyAliasFor(userId, sessionEpoch)
        val keyStore = KeyStore.getInstance(keyStoreProvider).apply { load(null) }
        val existing = keyStore.getKey(alias, null) as? SecretKey
        if (existing != null) {
            return existing
        }

        val keyGenerator = KeyGenerator.getInstance(
            KeyProperties.KEY_ALGORITHM_AES,
            keyStoreProvider
        )
        val spec = KeyGenParameterSpec.Builder(
            alias,
            KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT
        )
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
            .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
            .setKeySize(256)
            .build()
        keyGenerator.init(spec)
        val secretKey = keyGenerator.generateKey()
        activeAliasesByEpoch.computeIfAbsent(sessionEpoch) {
            ConcurrentHashMap.newKeySet()
        }.add(alias)
        return secretKey
    }

    @Synchronized
    fun storeEncryptedChunk(
        mediaId: String,
        plaintextChunk: ByteArray,
        userId: String,
        sessionEpoch: Long,
        requiresVip: Boolean = false,
        totalBytes: Long = 0L
    ): RangeResumeMetadata {
        if (revokedEpochs.contains(sessionEpoch)) {
            throw OfflineMediaException(
                E_OFFLINE_KEY_REVOKED,
                "Cannot store chunk for revoked session epoch $sessionEpoch"
            )
        }

        val secretKey = getOrCreateSecretKey(userId, sessionEpoch)
        val cipher = Cipher.getInstance(CIPHER_TRANSFORMATION)
        cipher.init(Cipher.ENCRYPT_MODE, secretKey)
        val encryptedBytes = cipher.doFinal(plaintextChunk)
        val iv = cipher.iv

        val record = records.computeIfAbsent(mediaId) {
            StoredRecord(
                mediaId = mediaId,
                userId = userId,
                sessionEpoch = sessionEpoch,
                requiresVip = requiresVip,
                bytesDownloaded = 0L,
                totalBytes = totalBytes,
                state = "downloading"
            )
        }

        if (record.userId != userId) {
            throw OfflineMediaException(
                E_OFFLINE_USER_MISMATCH,
                "Media $mediaId belongs to another user"
            )
        }
        if (record.state == "revoked") {
            throw OfflineMediaException(
                E_OFFLINE_KEY_REVOKED,
                "Media $mediaId has been revoked"
            )
        }

        record.chunks.add(EncryptedChunk(iv = iv, ciphertext = encryptedBytes))
        record.bytesDownloaded += plaintextChunk.size.toLong()
        if (totalBytes > 0L) {
            record.totalBytes = totalBytes
        }
        record.state = if (record.totalBytes > 0L && record.bytesDownloaded >= record.totalBytes) {
            "completed"
        } else {
            "downloading"
        }

        return RangeResumeMetadata(
            mediaId = record.mediaId,
            userId = record.userId,
            sessionEpoch = record.sessionEpoch,
            requiresVip = record.requiresVip,
            bytesDownloaded = record.bytesDownloaded,
            totalBytes = record.totalBytes,
            state = record.state,
            encrypted = true
        )
    }

    @Synchronized
    fun getResumeMetadata(mediaId: String): RangeResumeMetadata? {
        val record = records[mediaId] ?: return null
        return RangeResumeMetadata(
            mediaId = record.mediaId,
            userId = record.userId,
            sessionEpoch = record.sessionEpoch,
            requiresVip = record.requiresVip,
            bytesDownloaded = record.bytesDownloaded,
            totalBytes = record.totalBytes,
            state = record.state,
            encrypted = true
        )
    }

    @Synchronized
    fun openMedia(
        mediaId: String,
        userId: String,
        sessionEpoch: Long,
        isVip: Boolean
    ): ByteArray {
        val record = records[mediaId] ?: throw OfflineMediaException(
            E_OFFLINE_NOT_FOUND,
            "Offline media $mediaId not found"
        )
        if (record.userId != userId) {
            throw OfflineMediaException(
                E_OFFLINE_USER_MISMATCH,
                "Offline media $mediaId belongs to another user"
            )
        }
        if (record.state == "revoked" ||
            revokedEpochs.contains(record.sessionEpoch) ||
            record.sessionEpoch != sessionEpoch
        ) {
            throw OfflineMediaException(
                E_OFFLINE_KEY_REVOKED,
                "Encryption key for offline media $mediaId has been revoked"
            )
        }
        if (record.requiresVip && !isVip) {
            throw OfflineMediaException(
                E_OFFLINE_VIP_REQUIRED,
                "VIP entitlement required for offline media $mediaId"
            )
        }

        val alias = keyAliasFor(record.userId, record.sessionEpoch)
        val keyStore = KeyStore.getInstance(keyStoreProvider).apply { load(null) }
        val secretKey = (keyStore.getKey(alias, null) as? SecretKey)
            ?: throw OfflineMediaException(
                E_OFFLINE_KEY_REVOKED,
                "Keystore key $alias no longer exists"
            )

        val output = ByteArrayOutputStream()
        for (chunk in record.chunks) {
            val cipher = Cipher.getInstance(CIPHER_TRANSFORMATION)
            cipher.init(Cipher.DECRYPT_MODE, secretKey, GCMParameterSpec(GCM_TAG_LENGTH_BITS, chunk.iv))
            output.write(cipher.doFinal(chunk.ciphertext))
        }
        return output.toByteArray()
    }

    @Synchronized
    fun revokeEpoch(epoch: Long): Int {
        revokedEpochs.add(epoch)

        val aliases = activeAliasesByEpoch.remove(epoch).orEmpty()
        if (aliases.isNotEmpty()) {
            val keyStore = KeyStore.getInstance(keyStoreProvider).apply { load(null) }
            for (alias in aliases) {
                if (keyStore.containsAlias(alias)) {
                    keyStore.deleteEntry(alias)
                }
            }
        }

        var revokedCount = 0
        for (record in records.values) {
            if (record.sessionEpoch == epoch) {
                record.state = "revoked"
                record.chunks.clear()
                revokedCount += 1
            }
        }
        return revokedCount
    }
}
