import BackupExtensionAbility, { BundleVersion } from '@ohos.application.BackupExtensionAbility';
/** No backup/restore support until installation/credential migration is separately designed. */
export default class FoundationBackup extends BackupExtensionAbility {
  override onBackup(): void { throw new Error('Foundation backup is disabled'); }
  override onRestore(version: BundleVersion): void { throw new Error('Foundation restore is disabled'); }
}
