__LIFECYCLE_PAGE_IMPORTS__import { RNApp, RNOHCoreContext, ResourceJSBundleProvider } from '@rnoh/react-native-openharmony';
import { getRNOHPackages } from '../PackageProvider';

@Entry
@Component
struct Index {
  @StorageLink('RNOHCoreContext') __LIFECYCLE_CONTEXT_WATCH__private ctx: RNOHCoreContext | undefined = undefined;
__LIFECYCLE_PAGE_METHODS__  build() {
    Column() {
      if (this.ctx) {
        RNApp({
          rnInstanceConfig: { name: '__APP_NAME__', createRNPackages: getRNOHPackages, enableDebugger: false, enablePromiseRejectErrorObject: true },
          appKey: '__APP_NAME__',
          jsBundleProvider: new ResourceJSBundleProvider(this.ctx.uiAbilityContext.resourceManager, 'bundle.harmony.js')
        })
      }
    }.width('100%').height('100%')
  }
}
