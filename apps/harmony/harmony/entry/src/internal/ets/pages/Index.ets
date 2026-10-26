import BuildProfile from 'BuildProfile';
import { FOUNDATION_INTERNAL_HOST } from '../../../main/ets/foundation/InternalBuild';
import { FOUNDATION_PRE_JS_BOOT_FAULT } from '../../../main/ets/foundation/BootTestFlags';
import { BootCoordinator, FoundationBoot } from '../../../main/ets/foundation/FoundationBoot';
/**
 * Copyright (c) 2025 Huawei Technologies Co., Ltd.
 * Derived from RNOH template; MIT, see LICENSE-RNOH.
 */
import { RNApp, RNInstance, RNOHCoreContext, ResourceJSBundleProvider } from '@rnoh/react-native-openharmony';
import { HarmonyReleasePageOwner, releasePresentationKey } from '../../../main/ets/foundation/HarmonyReleaseRealm';
import { getRNOHPackages } from '../../../main/ets/PackageProvider';
import { getDiagnosticFontResources } from '../foundation/DiagnosticResources';
@Entry
@Component
struct Index {
  @StorageLink('RNOHCoreContext') private ctx: RNOHCoreContext | undefined = undefined;
  @State private bootAllowed: boolean = AppStorage.get<boolean>('FoundationBootAllowed') ?? false;
  @State private faultBypassed: boolean = false;
  private instance: RNInstance | undefined = undefined;
  @State private presentationEpoch: string = '';
  private owner: HarmonyReleasePageOwner | undefined = undefined;
  private retrying: Promise<void> | undefined = undefined;
  private pageVisible: boolean = false;
  aboutToAppear(): void { this.pageVisible=true;this.initialize(); }
  private initialize(): void {
    if(!this.pageVisible || this.retrying || !this.ctx || !this.bootAllowed || this.fault())return;
    if(!this.owner){const context=this.ctx;this.owner=new HarmonyReleasePageOwner(context,
      ()=>context.createAndRegisterRNInstance({name:'foundation-release',createRNPackages:getRNOHPackages,fontResourceByFontFamily:getDiagnosticFontResources(),enableDebugger:false,enablePromiseRejectErrorObject:true}),
      (instance:RNInstance|undefined,epoch:string):void=>{this.instance=instance;this.presentationEpoch=epoch;},
      (_error:Error):void=>{this.bootAllowed=false;});}
    this.owner.attach();
  }
  aboutToDisappear():void {this.pageVisible=false;void this.owner?.detach();}
  private fault(): boolean { return BuildProfile.DEBUG && FOUNDATION_INTERNAL_HOST && FOUNDATION_PRE_JS_BOOT_FAULT && !this.faultBypassed; }
  private retry(): Promise<void> {
    if(this.retrying)return this.retrying;
    const previous=this.owner;
    this.retrying=(async():Promise<void>=>{await previous?.detach();await previous?.settle();if(this.owner===previous)this.owner=undefined;if(!this.pageVisible)return;const state=await BootCoordinator.retry();this.faultBypassed=true;this.bootAllowed=!state.recoveryRequired;})().finally(()=>{this.retrying=undefined;this.initialize();});
    return this.retrying;
  }
  build() {
    Column() {
      if (this.ctx && this.bootAllowed && !this.fault()) {
        if(this.presentationEpoch) { ForEach([this.presentationEpoch], (epoch:string) => { RNApp({
          rnInstanceConfig: { rnInstance: this.instance! },
          appKey: 'FoundationHarmony',
          onSetUp: async (instance) => { instance.enableFeatureFlag('ENABLE_PROMISE_REJECT_ERROR_OBJECT'); const boot=await (instance.getTurboModule('FoundationBoot') as FoundationBoot).getState(); if(boot.recoveryRequired){this.bootAllowed=false;throw new Error('Native boot recovery required');} },
          jsBundleProvider: new ResourceJSBundleProvider(this.ctx!.uiAbilityContext.resourceManager, 'release/base.bundle.js')
        }) }, releasePresentationKey) } else { Column({space:16}) {Text('Native release realm starting or recovering');Button('Retry native startup').onClick(()=>{void this.retry();});}.padding(24) }
      } else {
        Column({space:16}) {
          Text('Foundation native recovery').fontSize(24)
          Text('Startup did not complete, or secure boot storage is unavailable. No RN bundle has been started on this recovery page.')
          Button('Retry startup — preserve application data').onClick(() => { void this.retry(); })
        }.padding(24)
      }
    }.width('100%').height('100%')
  }
}
