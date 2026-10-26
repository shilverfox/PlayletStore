import Want from '@ohos.app.ability.Want';
import AbilityConstant from '@ohos.app.ability.AbilityConstant';
import { installInternalModules } from '../foundation/InternalRegistration';
import window from '@ohos.window';
import { HostLifecycle } from '../../../main/ets/foundation/FoundationHostServices';
import { BootCoordinator } from '../../../main/ets/foundation/FoundationBoot';
import { RNOHCoreContext } from '@rnoh/react-native-openharmony';
import { ScanSession } from '../foundation/FoundationDebug';
/** H04 experimental entry; single-bundle EntryAbility remains unchanged. */
import { RNAbility } from '@rnoh/react-native-openharmony';
export default class ModulesAbility extends RNAbility {
  override onCreate(want:Want,launchParam?:AbilityConstant.LaunchParam):void {installInternalModules();super.onCreate(want,launchParam);}
  private foundationStage: window.WindowStage | undefined=undefined;
  private foundationWindowListener: ((event:window.WindowStageEventType)=>void) | undefined=undefined;
  override onWindowStageCreate(stage:window.WindowStage):void {
    this.releaseFoundationStage();this.foundationStage=stage;HostLifecycle.registerStage(this.context,stage);
    this.foundationWindowListener=(event:window.WindowStageEventType):void=>{HostLifecycle.stageEvent(this.context,stage,event);};
    stage.on('windowStageEvent',this.foundationWindowListener);
    // Subscribe first, then read the actual main window so an already-active
    // stage does not wait forever for a transition that happened before attach.
    try{const main=stage.getMainWindowSync(),shown=main.isWindowShowing();HostLifecycle.stageEvent(this.context,stage,shown?window.WindowStageEventType.SHOWN:window.WindowStageEventType.HIDDEN);if(shown)HostLifecycle.stageEvent(this.context,stage,main.isFocused()?window.WindowStageEventType.ACTIVE:window.WindowStageEventType.INACTIVE);}catch(error){/* Unknown native window state stays inadmissible. */}
    super.onWindowStageCreate(stage);
  }
  private releaseFoundationStage():void {const stage=this.foundationStage,listener=this.foundationWindowListener;this.foundationStage=undefined;this.foundationWindowListener=undefined;if(stage){HostLifecycle.unregisterStage(this.context,stage);if(listener)stage.off('windowStageEvent',listener);}}
  override onWindowStageWillDestroy():void {this.releaseFoundationStage();super.onWindowStageWillDestroy();}
  protected override async onPrepareRNInstance(ctx: RNOHCoreContext): Promise<void> {
    const state = await BootCoordinator.begin(this.context);
    AppStorage.setOrCreate('FoundationBootAllowed',!state.recoveryRequired);
  }
  override onForeground(): void { HostLifecycle.ability(this.context,true);super.onForeground(); }
  override onMemoryLevel(level: number): void { super.onMemoryLevel(level);HostLifecycle.emit('lowMemory'); }
  override onBackground(): void { HostLifecycle.ability(this.context,false); ScanSession.finish(undefined, 'E_BACKGROUND'); super.onBackground(); }
  override getPagePath() { return '../../internal/ets/pages/Modules'; }
  override getRNOHWorkerScriptUrl() { return 'entry/ets/workers/RNOHWorker.ets'; }
}
