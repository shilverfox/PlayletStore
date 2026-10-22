import { CameraView, MyStorage } from '@ohos/zxing';
import { ScanSession } from '../foundation/FoundationDebug';
@Entry
@ComponentV2
struct Scanner {
  @Local allowed: boolean = false;
  @Local storage: MyStorage = MyStorage.instance();
  @Monitor('storage.qrCodeParseResult')
  onResult(): void {
    if (this.storage.qrCodeParseResult.length > 0) ScanSession.finish(this.storage.qrCodeParseResult);
  }
  aboutToAppear(): void { this.allowed = ScanSession.input !== undefined; ScanSession.pageVisible = this.allowed; }
  aboutToDisappear(): void { ScanSession.pageVisible = false; ScanSession.finish(); }
  onPageHide(): void { ScanSession.finish(undefined, 'E_BACKGROUND'); }
  build() {
    Column() {
      if (this.allowed) { CameraView().layoutWeight(1) }
      else { Text('Scanner is unavailable') }
      Button('Cancel scan').onClick(() => { ScanSession.finish(); })
    }.width('100%').height('100%')
  }
}
