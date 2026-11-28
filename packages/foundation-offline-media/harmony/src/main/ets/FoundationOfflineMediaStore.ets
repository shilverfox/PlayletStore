import { huks } from '@kit.UniversalKeystoreKit';

export const E_OFFLINE_AUTH_REQUIRED = 'E_OFFLINE_AUTH_REQUIRED';
export const E_OFFLINE_USER_MISMATCH = 'E_OFFLINE_USER_MISMATCH';
export const E_OFFLINE_KEY_REVOKED = 'E_OFFLINE_KEY_REVOKED';
export const E_OFFLINE_VIP_REQUIRED = 'E_OFFLINE_VIP_REQUIRED';
export const E_OFFLINE_NOT_FOUND = 'E_OFFLINE_NOT_FOUND';

export interface OfflineRangeResumeMetadata {
  mediaId: string;
  userId: string;
  sessionEpoch: number;
  requiresVip: boolean;
  bytesDownloaded: number;
  totalBytes: number;
  state: 'downloading' | 'paused' | 'completed' | 'revoked';
  encrypted: boolean;
}

interface StoredMediaEntry {
  mediaId: string;
  userId: string;
  sessionEpoch: number;
  requiresVip: boolean;
  bytesDownloaded: number;
  totalBytes: number;
  state: 'downloading' | 'paused' | 'completed' | 'revoked';
  chunks: Uint8Array[];
}

/**
 * HarmonyOS HUKS-compatible scoped encrypted offline media store with Range resume
 * metadata and session epoch key revocation.
 */
export class FoundationOfflineMediaStore {
  private readonly records: Map<string, StoredMediaEntry> = new Map();
  private readonly activeKeyAliasesByEpoch: Map<number, Set<string>> = new Map();
  private readonly revokedEpochs: Set<number> = new Set();

  private keyAliasFor(userId: string, sessionEpoch: number): string {
    return `foundation_offline_media_${userId}_epoch_${sessionEpoch}`;
  }

  private buildAesKeyProperties(): Array<huks.HuksParam> {
    return [
      { tag: huks.HuksTag.HUKS_TAG_ALGORITHM, value: huks.HuksKeyAlg.HUKS_ALG_AES },
      { tag: huks.HuksTag.HUKS_TAG_KEY_SIZE, value: huks.HuksKeySize.HUKS_AES_KEY_SIZE_256 },
      {
        tag: huks.HuksTag.HUKS_TAG_PURPOSE,
        value: huks.HuksKeyPurpose.HUKS_KEY_PURPOSE_ENCRYPT |
          huks.HuksKeyPurpose.HUKS_KEY_PURPOSE_DECRYPT,
      },
      { tag: huks.HuksTag.HUKS_TAG_BLOCK_MODE, value: huks.HuksCipherMode.HUKS_MODE_GCM },
      { tag: huks.HuksTag.HUKS_TAG_PADDING, value: huks.HuksKeyPadding.HUKS_PADDING_NONE },
    ];
  }

  private async ensureHuksKey(userId: string, sessionEpoch: number): Promise<string> {
    if (this.revokedEpochs.has(sessionEpoch)) {
      throw new Error(`${E_OFFLINE_KEY_REVOKED}: session epoch ${sessionEpoch} is revoked`);
    }
    const alias = this.keyAliasFor(userId, sessionEpoch);
    const exists = await huks.isKeyItemExist(alias, { properties: [] });
    if (!exists) {
      await huks.generateKeyItem(alias, {
        properties: this.buildAesKeyProperties(),
      });
    }
    let aliases = this.activeKeyAliasesByEpoch.get(sessionEpoch);
    if (!aliases) {
      aliases = new Set<string>();
      this.activeKeyAliasesByEpoch.set(sessionEpoch, aliases);
    }
    aliases.add(alias);
    return alias;
  }

  async storeEncryptedChunk(
    mediaId: string,
    plaintextChunk: Uint8Array,
    userId: string,
    sessionEpoch: number,
    requiresVip: boolean = false,
    totalBytes: number = 0
  ): Promise<OfflineRangeResumeMetadata> {
    if (this.revokedEpochs.has(sessionEpoch)) {
      throw new Error(`${E_OFFLINE_KEY_REVOKED}: session epoch ${sessionEpoch} is revoked`);
    }

    const alias = await this.ensureHuksKey(userId, sessionEpoch);
    const initResult = await huks.initSession(alias, {
      properties: this.buildAesKeyProperties(),
    });
    const finishResult = await huks.finishSession(initResult.handle, {
      properties: this.buildAesKeyProperties(),
      inData: plaintextChunk,
    });
    const encryptedChunk = finishResult.outData ?? new Uint8Array(0);

    let entry = this.records.get(mediaId);
    if (!entry) {
      entry = {
        mediaId,
        userId,
        sessionEpoch,
        requiresVip,
        bytesDownloaded: 0,
        totalBytes,
        state: 'downloading',
        chunks: [],
      };
      this.records.set(mediaId, entry);
    } else {
      if (entry.userId !== userId) {
        throw new Error(`${E_OFFLINE_USER_MISMATCH}: media ${mediaId} belongs to another user`);
      }
      if (entry.state === 'revoked') {
        throw new Error(`${E_OFFLINE_KEY_REVOKED}: media ${mediaId} has been revoked`);
      }
    }

    entry.chunks.push(encryptedChunk);
    entry.bytesDownloaded += plaintextChunk.byteLength;
    if (totalBytes > 0) {
      entry.totalBytes = totalBytes;
    }
    entry.state =
      entry.totalBytes > 0 && entry.bytesDownloaded >= entry.totalBytes
        ? 'completed'
        : 'downloading';

    return {
      mediaId: entry.mediaId,
      userId: entry.userId,
      sessionEpoch: entry.sessionEpoch,
      requiresVip: entry.requiresVip,
      bytesDownloaded: entry.bytesDownloaded,
      totalBytes: entry.totalBytes,
      state: entry.state,
      encrypted: true,
    };
  }

  async openMedia(
    mediaId: string,
    userId: string,
    sessionEpoch: number,
    isVip: boolean
  ): Promise<Uint8Array> {
    const entry = this.records.get(mediaId);
    if (!entry) {
      throw new Error(`${E_OFFLINE_NOT_FOUND}: offline media ${mediaId} not found`);
    }
    if (entry.userId !== userId) {
      throw new Error(`${E_OFFLINE_USER_MISMATCH}: offline media ${mediaId} belongs to another user`);
    }
    if (
      entry.state === 'revoked' ||
      this.revokedEpochs.has(entry.sessionEpoch) ||
      entry.sessionEpoch !== sessionEpoch
    ) {
      throw new Error(`${E_OFFLINE_KEY_REVOKED}: encryption key for ${mediaId} has been revoked`);
    }
    if (entry.requiresVip && !isVip) {
      throw new Error(`${E_OFFLINE_VIP_REQUIRED}: VIP entitlement required for ${mediaId}`);
    }

    const alias = this.keyAliasFor(entry.userId, entry.sessionEpoch);
    const decryptedParts: Uint8Array[] = [];
    let totalLen = 0;

    for (const chunk of entry.chunks) {
      const initResult = await huks.initSession(alias, {
        properties: this.buildAesKeyProperties(),
      });
      const finishResult = await huks.finishSession(initResult.handle, {
        properties: this.buildAesKeyProperties(),
        inData: chunk,
      });
      const part = finishResult.outData ?? new Uint8Array(0);
      decryptedParts.push(part);
      totalLen += part.byteLength;
    }

    const output = new Uint8Array(totalLen);
    let offset = 0;
    for (const part of decryptedParts) {
      output.set(part, offset);
      offset += part.byteLength;
    }
    return output;
  }

  async revokeEpoch(epoch: number): Promise<number> {
    this.revokedEpochs.add(epoch);

    const aliases = this.activeKeyAliasesByEpoch.get(epoch);
    if (aliases) {
      for (const alias of aliases) {
        const exists = await huks.isKeyItemExist(alias, { properties: [] });
        if (exists) {
          await huks.deleteKeyItem(alias, { properties: [] });
        }
      }
      this.activeKeyAliasesByEpoch.delete(epoch);
    }

    let revokedCount = 0;
    for (const entry of this.records.values()) {
      if (entry.sessionEpoch === epoch) {
        entry.state = 'revoked';
        entry.chunks = [];
        revokedCount += 1;
      }
    }
    return revokedCount;
  }
}
