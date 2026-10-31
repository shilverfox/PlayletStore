import image from '@ohos.multimedia.image';
import util from '@ohos.util';
import { FoundationImageError } from './FoundationImageError';

export interface ImageTokenBinding {
  token: string;
  moduleId: string;
  sessionId: string;
  appId: string;
  environment: string;
  accountId: string | null;
  accountGeneration: number;
}
export interface ImageTokenRecord {
  binding: ImageTokenBinding;
  pixels: image.PixelMap;
  identityKey: string;
  instance: object;
  rnInstanceId: number;
  privacy: string;
  decodedBytes: number;
}
/** Process-native capabilities. A JS binding never contains a filesystem path. */
export class ImageTokenRegistry {
  private static records: Map<string, ImageTokenRecord> = new Map();
  private static listeners: Set<() => void> = new Set();
  static create(record: ImageTokenRecord): string {
    let bytes = 0;
    for (const entry of ImageTokenRegistry.records.values()) bytes += entry.decodedBytes;
    if (bytes + record.decodedBytes > 33554432 || ImageTokenRegistry.records.size >= 64)
      throw new FoundationImageError('E_BUSY', 'Image token capacity');
    const token = util.generateRandomUUID(false);
    record.binding.token = token;
    ImageTokenRegistry.records.set(token, record);
    return token;
  }
  static subscribe(listener: () => void): () => void {
    ImageTokenRegistry.listeners.add(listener);
    return () => {
      ImageTokenRegistry.listeners.delete(listener);
    };
  }
  static read(binding: ImageTokenBinding | null, rnInstanceId: number): image.PixelMap | undefined {
    if (!binding) return undefined;
    const value = ImageTokenRegistry.records.get(binding.token);
    if (!value || value.rnInstanceId !== rnInstanceId) return undefined;
    const b = value.binding;
    if (
      b.moduleId !== binding.moduleId ||
      b.sessionId !== binding.sessionId ||
      b.appId !== binding.appId ||
      b.environment !== binding.environment ||
      b.accountId !== binding.accountId ||
      b.accountGeneration !== binding.accountGeneration
    )
      return undefined;
    return value.pixels;
  }
  static release(token: string, moduleId: string, sessionId: string, instance: object): boolean {
    const value = ImageTokenRegistry.records.get(token);
    if (!value) return false;
    if (
      value.instance !== instance ||
      value.binding.moduleId !== moduleId ||
      value.binding.sessionId !== sessionId
    )
      throw new FoundationImageError('E_OWNER', 'Image token owner mismatch');
    ImageTokenRegistry.revoke((entry: ImageTokenRecord) => entry === value);
    return true;
  }
  static revoke(predicate: (entry: ImageTokenRecord) => boolean): void {
    const retired: ImageTokenRecord[] = [];
    for (const pair of ImageTokenRegistry.records)
      if (predicate(pair[1])) {
        ImageTokenRegistry.records.delete(pair[0]);
        retired.push(pair[1]);
      }
    if (!retired.length) return;
    for (const listener of Array.from(ImageTokenRegistry.listeners)) listener();
    for (const value of retired) void value.pixels.release();
  }
}
