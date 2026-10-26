import { UITurboModuleContext } from '@rnoh/react-native-openharmony';
import { TransferFilesAccess, FoundationHttpError } from '@foundation/native-http';
import { FoundationFiles } from '@foundation/native-files';
/** Host owns the installation filesystem; HTTP sees only validated staging paths. */
export class FoundationHttpHostAdapter implements TransferFilesAccess {
  private readonly files: FoundationFiles;
  private readonly snapshotRoot: string;
  constructor(ctx: UITurboModuleContext) { this.files = new FoundationFiles(ctx); this.snapshotRoot = ctx.uiAbilityContext.filesDir + '/foundation-upload'; }
  target(handle: string, makeParent: boolean = false): string {
    if (!handle.startsWith('staging/')) throw new FoundationHttpError('E_FILE','Only staging transfers allowed');
    return this.files.target(handle, makeParent);
  }
  syncParent(path: string): void { this.files.syncParent(path); }
  uploadSnapshotRoot(): string { return this.snapshotRoot; }
}
