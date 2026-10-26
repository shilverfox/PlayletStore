import { FoundationPermissionBroker, FoundationPermissionsConfiguration, PermissionCameraAvailability } from '@foundation/native-permissions';
import { FoundationDebug as FoundationDebugBase } from '../../../main/ets/foundation/FoundationDebug';
import { DebugOwner } from '../../../main/ets/foundation/FoundationDebugIdentityFiles';
import BuildProfile from 'BuildProfile';
import abilityAccessCtrl from '@ohos.abilityAccessCtrl';
import bundleManager from '@ohos.bundle.bundleManager';
import camera from '@ohos.multimedia.camera';
import router from '@ohos.router';
import display from '@ohos.display';
import { GlobalContext, MyStorage } from '@ohos/zxing';
import { FOUNDATION_INTERNAL_HOST } from '../../../main/ets/foundation/InternalBuild';
import { FoundationError } from '../../../main/ets/foundation/FoundationNetwork';
interface Owner { moduleId: string; sessionId: string; }
interface ScanInput extends Owner { requestId: string; }
interface Capabilities { internalHost: boolean; scan: boolean; reload: boolean; cameraPermission: string; }
interface ReloadAck { accepted: boolean; }
export class ScanSession {
  static input: ScanInput | undefined = undefined;
  static resolve: ((value: string) => void) | undefined = undefined;
  static reject: ((error: FoundationError) => void) | undefined = undefined;
  static pageVisible: boolean = false;
  static timer: number = -1;
  static finish(text?: string, code: string = 'E_CANCELLED'): boolean {
    if (!ScanSession.input) return false;
    const resolve = ScanSession.resolve; const reject = ScanSession.reject;
    ScanSession.input = undefined; ScanSession.resolve = undefined; ScanSession.reject = undefined;
    clearTimeout(ScanSession.timer);
    if (ScanSession.pageVisible) { ScanSession.pageVisible = false; router.back(); }
    if (text !== undefined) resolve?.(text); else reject?.(new FoundationError(code, 'Scan session ended'));
    return true;
  }
}
export class FoundationDebug extends FoundationDebugBase {
  protected override identityInternal():boolean{return BuildProfile.DEBUG&&FOUNDATION_INTERNAL_HOST;}
  protected override async cancelIdentityOwner(owner:DebugOwner):Promise<void>{const active=ScanSession.input;if(active&&active.moduleId===owner.moduleId&&active.sessionId===owner.sessionId)ScanSession.finish(undefined,'E_CANCELLED');}
  private owned: ScanInput | undefined = undefined;
  private history: Set<string> = new Set();
  private ids: string[] = [];
  private internal(): boolean { return BuildProfile.DEBUG && FOUNDATION_INTERNAL_HOST; }
  private guard(): void { if (!this.internal()) throw new FoundationError('E_NOT_INTERNAL', 'Internal host disabled'); }
  private validate(input: ScanInput): void {
    if (![input.requestId, input.moduleId, input.sessionId].every((v: string) => typeof v === 'string' && v.length > 0 && v.length <= 256 && !/[\x00-\x1f]/.test(v))) throw new FoundationError('E_INVALID_REQUEST', 'Invalid scan owner');
  }
  private remember(id: string): void {
    if (this.history.has(id)) throw new FoundationError('E_DUPLICATE', 'Request reused');
    this.history.add(id); this.ids.push(id); if (this.ids.length > 10000) this.history.delete(this.ids.shift()!);
  }
  override async getCapabilities(): Promise<Capabilities> {
    const enabled = this.internal();
    // Native initialization precedes internal registration. Disabled debug paths
    // short-circuit before reading availability or touching the access manager.
    if (!enabled || FoundationPermissionsConfiguration.cameraAvailability() !== PermissionCameraAvailability.SYSTEM_CAMERA)
      return { internalHost: enabled, scan: false, reload: enabled, cameraPermission: 'unavailable' };
    const info = await bundleManager.getBundleInfoForSelf(bundleManager.BundleFlag.GET_BUNDLE_INFO_WITH_APPLICATION);
    const status = abilityAccessCtrl.createAtManager().checkAccessTokenSync(info.appInfo.accessTokenId, 'ohos.permission.CAMERA');
    return { internalHost: enabled, scan: true, reload: enabled, cameraPermission: status === abilityAccessCtrl.GrantStatus.PERMISSION_GRANTED ? 'granted' : 'denied' };
  }
  override async scan(input: ScanInput): Promise<string> {
    this.guard(); this.validate(input); this.remember(input.requestId);
    if (ScanSession.input) throw new FoundationError('E_BUSY', 'Scanner already active');
    const promise = new Promise<string>((resolve, reject) => { ScanSession.input = input; this.owned = input; ScanSession.resolve = resolve; ScanSession.reject = reject; });
    // Permission setup runs independently so cancel can settle the stored promise.
    this.openScanner(input).catch(() => { if (ScanSession.input === input) ScanSession.finish(undefined, 'E_SCAN'); });
    return promise;
  }
  private async openScanner(input: ScanInput): Promise<void> {
    try { await FoundationPermissionBroker.request(this.ctx.uiAbilityContext); } catch(error) { if(ScanSession.input === input)ScanSession.finish(undefined,(error as Error).message); return; }
    if (ScanSession.input !== input) return;
    if (camera.getCameraManager(this.ctx.uiAbilityContext).getSupportedCameras().length === 0) { ScanSession.finish(undefined, 'E_NO_CAMERA'); return; }
    GlobalContext.getContext().setObject('display', display.getDefaultDisplaySync());
    GlobalContext.getContext().setObject('cameraContext', this.ctx.uiAbilityContext);
    GlobalContext.getContext().setObject('context', this.ctx.uiAbilityContext);
    MyStorage.instance().qrCodeParseResult = '';
    ScanSession.timer = setTimeout(() => { if (ScanSession.input === input) ScanSession.finish(undefined, 'E_SCAN'); }, 60000);
    await router.pushUrl({ url: '../../internal/ets/pages/Scanner' });
  }
  override async cancel(input: ScanInput): Promise<boolean> {
    this.guard(); this.validate(input); const active = ScanSession.input;
    if (!active || active.requestId !== input.requestId) return false;
    if (active.moduleId !== input.moduleId || active.sessionId !== input.sessionId) throw new FoundationError('E_OWNER', 'Owner mismatch');
    return ScanSession.finish();
  }
  override async cancelScope(owner: Owner): Promise<number> {
    this.guard(); const active = ScanSession.input;
    if (active && active.moduleId === owner.moduleId && active.sessionId === owner.sessionId) return ScanSession.finish() ? 1 : 0;
    return 0;
  }
  override async reload(input: ScanInput): Promise<ReloadAck> {
    this.guard(); this.validate(input); this.remember(input.requestId);
    setTimeout(() => { this.ctx.devToolsController.reload('FoundationDebug'); }, 100);
    return { accepted: true };
  }
  override __onDestroy__(): void { if (ScanSession.input === this.owned) ScanSession.finish(undefined, 'E_CANCELLED'); }
}
