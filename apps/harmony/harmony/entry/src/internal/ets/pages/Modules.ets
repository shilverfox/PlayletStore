import BuildProfile from 'BuildProfile';
import { FOUNDATION_INTERNAL_HOST } from '../../../main/ets/foundation/InternalBuild';
import { FOUNDATION_PRE_JS_BOOT_FAULT } from '../../../main/ets/foundation/BootTestFlags';
import { BootCoordinator, FoundationBoot } from '../../../main/ets/foundation/FoundationBoot';
/**
 * Copyright (c) 2025 Huawei Technologies Co., Ltd.
 * Derived from RNOH template; MIT, see LICENSE-RNOH.
 */
import { RNApp, RNInstance, RNOHCoreContext, ResourceJSBundleProvider } from '@rnoh/react-native-openharmony';
import { FoundationBundleRuntime } from '../foundation/FoundationBundleRuntime';
import { getRNOHPackages } from '../../../main/ets/PackageProvider';
import { getDiagnosticFontResources } from '../foundation/DiagnosticResources';

@Entry
@Component
struct Modules {
  @StorageLink('RNOHCoreContext') private ctx: RNOHCoreContext | undefined = undefined;
  @State private bootAllowed: boolean = AppStorage.get<boolean>('FoundationBootAllowed') ?? false;
  @State private faultBypassed: boolean = false;
  private fault(): boolean { return BuildProfile.DEBUG && FOUNDATION_INTERNAL_HOST && FOUNDATION_PRE_JS_BOOT_FAULT && !this.faultBypassed; }
  private async retry(): Promise<void> { const state=await BootCoordinator.retry();this.faultBypassed=true;this.bootAllowed=!state.recoveryRequired; }
  build() {
    Column() {
      if (this.ctx && this.bootAllowed && !this.fault()) {
        RNApp({
          rnInstanceConfig: { name: 'foundation-modules', createRNPackages: getRNOHPackages, fontResourceByFontFamily: getDiagnosticFontResources(), enableDebugger: false, enablePromiseRejectErrorObject: true },
          appKey: 'FoundationHarmonyModules',
          // onSetUp is repeated by RNApp when its instance is reloaded.
          // Rejection prevents mounting; RNApp owns the instance and error handling.
          onSetUp: async (instance: RNInstance) => {
            instance.enableFeatureFlag('ENABLE_PROMISE_REJECT_ERROR_OBJECT');
            const boot=await (instance.getTurboModule('FoundationBoot') as FoundationBoot).getState();if(boot.recoveryRequired){this.bootAllowed=false;throw new Error('Native boot recovery required');}
            if (await FoundationBundleRuntime.loadFresh(instance)) return;
            if (!this.ctx) throw new Error('RNOH context unavailable');
            const manager = this.ctx.uiAbilityContext.resourceManager;
            await instance.runJSBundle(new ResourceJSBundleProvider(manager, 'modules/base.bundle.js'));
            await instance.runJSBundle(new ResourceJSBundleProvider(manager, 'modules/a.bundle.js'));
            await instance.runJSBundle(new ResourceJSBundleProvider(manager, 'modules/b.bundle.js'));
          }
        })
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
