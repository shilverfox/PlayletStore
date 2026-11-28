import BuildProfile from 'BuildProfile';
import AbilityConstant from '@ohos.app.ability.AbilityConstant';
import Want from '@ohos.app.ability.Want';
import { HarmonyNativeReleaseHealth } from '../foundation/HarmonyNativeReleaseHealth';
import { initializeHostSession, initializeHostLiteSession } from '../foundation/HostSessionService';
import { PlayletAuthProvider } from '../playlet/PlayletAuthProvider';
import window from '@ohos.window';
import { HostLifecycle } from '../foundation/FoundationHostServices';
import { BootCoordinator } from '@foundation/native-boot';
import { hostSecurityErrorFactory } from '../foundation/HostSecurityErrorFactory';
import { RNOHCoreContext } from '@rnoh/react-native-openharmony';
import { ScanSession } from '../foundation/FoundationDebug';
import { PlayletWantDeepLink } from '../playlet/PlayletWantDeepLink';
import { installPlayletCrashHook } from '../playlet/PlayletNativeCapabilities';
/**
 * Copyright (c) 2025 Huawei Technologies Co., Ltd.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import {RNAbility} from '@rnoh/react-native-openharmony';

export default class FoundationBaseAbility extends RNAbility {
  private foundationStage: window.WindowStage | undefined=undefined;
  private foundationWindowListener: ((event:window.WindowStageEventType)=>void) | undefined=undefined;
  override onCreate(want: Want, launchParam: AbilityConstant.LaunchParam): void {
    installPlayletCrashHook();
    PlayletWantDeepLink.captureWant(want, 'cold');
    super.onCreate(want, launchParam);
  }
  override onNewWant(want: Want, launchParam: AbilityConstant.LaunchParam): void {
    PlayletWantDeepLink.captureWant(want, 'warm');
    super.onNewWant(want, launchParam);
  }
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
    HarmonyNativeReleaseHealth.configureHost();
    const state = await BootCoordinator.begin(this.context,hostSecurityErrorFactory);
    initializeHostSession(this.context,BuildProfile.FOUNDATION_PRODUCTION);
    initializeHostLiteSession(this.context, { provider: new PlayletAuthProvider() });
    AppStorage.setOrCreate('FoundationBootAllowed',!state.recoveryRequired);
  }
  override onForeground(): void { HostLifecycle.ability(this.context,true);super.onForeground(); }
  override onMemoryLevel(level: number): void { super.onMemoryLevel(level);HostLifecycle.emit('lowMemory'); }
  override onBackground(): void { HostLifecycle.ability(this.context,false); ScanSession.finish(undefined, 'E_BACKGROUND'); super.onBackground(); }
  override getPagePath() {
    return 'pages/ProductionIndex';
  }

  override getRNOHWorkerScriptUrl() {
    return "entry/ets/workers/RNOHWorker.ets"
  }
}
