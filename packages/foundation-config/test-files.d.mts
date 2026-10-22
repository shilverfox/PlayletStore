import type { ConfigWatermarkProvider } from "./src/native-storage.ts";
export class TestFiles {
  constructor(root: string);
  readonly watermark: ConfigWatermarkProvider;
  readText(handle: string): Promise<string | null>;
  writeTextAtomic(handle: string, text: string): Promise<void>;
  isEnrolled(key: string, installationId: string): Promise<boolean>;
  enroll(key: string, installationId: string): Promise<void>;
  withExclusiveLock<T>(work: () => Promise<T>): Promise<T>;
}
