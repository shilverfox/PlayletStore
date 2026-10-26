import { UITurboModule } from '@rnoh/react-native-openharmony';
import bundleManager from '@ohos.bundle.bundleManager';
import deviceInfo from '@ohos.deviceInfo';
import display from '@ohos.display';
import i18n from '@ohos.i18n';
import util from '@ohos.util';
import fs from '@ohos.file.fs';
import systemDateTime from '@ohos.systemDateTime';
import { BusinessError } from '@kit.BasicServicesKit';
export interface Protocol {
  protocolVersion: number;
}
export interface Screen {
  width: number;
  height: number;
  scale: number;
}
export interface AppInformation {
  schemaVersion: number;
  appId: string;
  hostVersion: string;
  buildId: string;
  platform: string;
  systemVersion: string;
  apiVersion: string;
  language: string;
  timeZone: string;
  screen: Screen;
  installationId: string;
}
function protocol(input: Protocol): void {
  if (!input || Object.keys(input).join(',') !== 'protocolVersion' || input.protocolVersion !== 1)
    throw new Error('E_UNSUPPORTED');
}
export class FoundationAppInfo extends UITurboModule {
  private async installationId(): Promise<string> {
    const root = this.ctx.uiAbilityContext.filesDir + '/foundation-app-info';
    if (!fs.accessSync(root)) fs.mkdirSync(root);
    const stat = fs.lstatSync(root);
    if (stat.isSymbolicLink() || !stat.isDirectory()) throw new Error('E_APP_INFO');
    const lock = fs.openSync(
      root + '/identity.lock',
      fs.OpenMode.CREATE | fs.OpenMode.READ_WRITE | fs.OpenMode.NOFOLLOW
    );
    let held = false;
    let workFailed = false;
    try {
      const started = systemDateTime.getUptime(systemDateTime.TimeType.STARTUP);
      if (!Number.isSafeInteger(started) || started < 0) throw new Error('E_APP_INFO');
      let previous = started;
      const elapsed = (): number => {
        const now = systemDateTime.getUptime(systemDateTime.TimeType.STARTUP);
        if (!Number.isSafeInteger(now) || now < previous) throw new Error('E_APP_INFO');
        previous = now;
        return now - started;
      };
      while (!held) {
        if (elapsed() >= 3000) throw new Error('E_APP_INFO');
        try {
          lock.tryLock(true);
          held = true;
        } catch (error) {
          const code = (error as BusinessError)?.code;
          if (code !== 13900010 && code !== 13900034) throw new Error('E_APP_INFO');
          const remaining = 3000 - elapsed();
          if (remaining <= 0) throw new Error('E_APP_INFO');
          await new Promise<void>((resolve) => setTimeout(resolve, Math.min(20, remaining)));
        }
      }
      if (elapsed() >= 3000) throw new Error('E_APP_INFO');
      const path = root + '/installation.id';
      if (fs.accessSync(path)) {
        const st = fs.lstatSync(path);
        if (st.isSymbolicLink() || !st.isFile() || st.size !== 32) throw new Error('E_APP_INFO');
        const value = fs.readTextSync(path);
        if (!/^[a-f0-9]{32}$/.test(value)) throw new Error('E_APP_INFO');
        return value;
      }
      const value = util.generateRandomUUID(false).replace(/-/g, '').toLowerCase();
      const temp = path + '.' + util.generateRandomUUID(false) + '.part';
      try {
        const file = fs.openSync(
          temp,
          fs.OpenMode.CREATE | fs.OpenMode.WRITE_ONLY | fs.OpenMode.NOFOLLOW
        );
        try {
          if (fs.writeSync(file.fd, value) !== 32) throw new Error('E_APP_INFO');
          fs.fsyncSync(file.fd);
        } finally {
          fs.closeSync(file);
        }
        fs.renameSync(temp, path);
        const directory = fs.openSync(
          root,
          fs.OpenMode.READ_ONLY | fs.OpenMode.DIR | fs.OpenMode.NOFOLLOW
        );
        try {
          fs.fsyncSync(directory.fd);
        } finally {
          fs.closeSync(directory);
        }
      } finally {
        if (fs.accessSync(temp)) fs.unlinkSync(temp);
      }
      return value;
    } catch (error) {
      workFailed = true;
      throw error as Error;
    } finally {
      let cleanupFailed = false;
      let firstCleanup: Error | undefined = undefined;
      if (held) {
        try {
          lock.unlock();
        } catch (error) {
          cleanupFailed = true;
          firstCleanup = error as Error;
        }
      }
      try {
        fs.closeSync(lock);
      } catch (error) {
        if (!cleanupFailed) {
          cleanupFailed = true;
          firstCleanup = error as Error;
        }
      }
      if (!workFailed && cleanupFailed) throw firstCleanup as Error;
    }
  }
  async getInfo(input: Protocol): Promise<AppInformation> {
    protocol(input);
    const info = await bundleManager.getBundleInfoForSelf(
      bundleManager.BundleFlag.GET_BUNDLE_INFO_DEFAULT
    );
    const screen = display.getDefaultDisplaySync();
    return {
      schemaVersion: 1,
      appId: info.name,
      hostVersion: info.versionName,
      buildId: info.versionCode.toString(),
      platform: 'harmony',
      systemVersion: deviceInfo.osFullName,
      apiVersion: deviceInfo.sdkApiVersion.toString(),
      language: i18n.System.getSystemLanguage(),
      timeZone: i18n.getTimeZone().getID(),
      screen: {
        width: screen.width / screen.densityPixels,
        height: screen.height / screen.densityPixels,
        scale: screen.densityPixels
      },
      installationId: await this.installationId()
    };
  }
}
