import { UITurboModuleContext } from '@rnoh/react-native-openharmony';
/** Trusted native service. Never exposed through the RN method table. */
export interface TransferFilesAccess {
  target(handle: string, makeParent?: boolean): string;
  syncParent(path: string): void;
  uploadSnapshotRoot(): string;
}
export type TransferFilesFactory = (ctx: UITurboModuleContext) => TransferFilesAccess;
