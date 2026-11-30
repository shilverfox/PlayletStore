/**
 * Official OpenHarmony / HarmonyOS SDK ambient type declarations (API 12–23)
 * cross-checked against DevEco Studio SDK:
 *   - /Applications/DevEco-Studio.app/Contents/sdk/default/openharmony/ets/api/
 *   - /Applications/DevEco-Studio.app/Contents/sdk/default/openharmony/ets/component/
 *   - /Applications/DevEco-Studio.app/Contents/sdk/default/hms/ets/api/
 *
 * Used by scripts/ci/verify-harmony-arkts.mjs for headless TypeScript type-checking
 * of all HarmonyOS .ets source files across CI environments.
 */

declare module '@kit.BasicServicesKit' {
  export interface BusinessError<T = void> extends Error {
    code: number;
    data?: T;
  }

  export type AsyncCallback<T, E = void> = (err: BusinessError<E>, data: T) => void;

  export namespace pasteboard {
    export const MIMETYPE_TEXT_PLAIN: string;
    export interface PasteData {}
    export interface SystemPasteboard {
      setData(data: PasteData): Promise<void>;
    }
    export function getSystemPasteboard(): SystemPasteboard;
    export function createData(mimeType: string, value: string): PasteData;
  }
}

declare module '@kit.AbilityKit' {
  export type Permissions = string;

  export interface Want {
    bundleName?: string;
    abilityName?: string;
    uri?: string;
    parameters?: Record<string, Object>;
  }

  export namespace common {
    export interface Context {}
    export interface UIAbilityContext extends Context {}
  }

  export namespace abilityAccessCtrl {
    export enum GrantStatus {
      PERMISSION_DENIED = -1,
      PERMISSION_GRANTED = 0,
    }
    export interface AtManager {
      checkAccessToken(tokenID: number, permissionName: Permissions): Promise<GrantStatus>;
    }
    export function createAtManager(): AtManager;
  }

  export namespace bundleManager {
    export enum BundleFlag {
      GET_BUNDLE_INFO_DEFAULT = 0x00000000,
      GET_BUNDLE_INFO_WITH_APPLICATION = 0x00000001,
    }
    export interface ApplicationInfo {
      accessTokenId: number;
    }
    export interface BundleInfo {
      appInfo: ApplicationInfo;
    }
    export function getBundleInfoForSelf(bundleFlags: number): Promise<BundleInfo>;
  }
}

declare module '@kit.MediaKit' {
  export namespace media {
    export enum PlaybackSpeed {
      SPEED_FORWARD_0_75_X = 0,
      SPEED_FORWARD_1_00_X = 1,
      SPEED_FORWARD_1_25_X = 2,
      SPEED_FORWARD_1_75_X = 3,
      SPEED_FORWARD_2_00_X = 4,
      SPEED_FORWARD_0_50_X = 5,
      SPEED_FORWARD_1_50_X = 6,
      SPEED_FORWARD_3_00_X = 7,
      SPEED_FORWARD_0_25_X = 8,
      SPEED_FORWARD_0_125_X = 9,
    }

    export enum SeekMode {
      SEEK_NEXT_SYNC = 0,
      SEEK_PREV_SYNC = 1,
      SEEK_CLOSEST = 2,
    }

    export interface MediaSource {}

    export interface PlaybackStrategy {
      preferredWidth?: number;
      preferredHeight?: number;
      preferredBufferDuration?: number;
      preferredHdr?: boolean;
    }

    export interface AVPlayer {
      url?: string;
      surfaceId?: string;
      loop: boolean;
      prepare(): Promise<void>;
      play(): Promise<void>;
      pause(): Promise<void>;
      reset(): Promise<void>;
      release(): Promise<void>;
      seek(timeMs: number, mode?: SeekMode): void;
      setSpeed(speed: PlaybackSpeed): void;
      setVolume(volume: number): void;
      setMediaSource(src: MediaSource, strategy?: PlaybackStrategy): Promise<void>;
    }

    export function createAVPlayer(): Promise<AVPlayer>;
    export function createMediaSourceWithUrl(
      url: string,
      headers?: Record<string, string>,
    ): MediaSource;
  }
}

declare module '@kit.IAPKit' {
  import type { common } from '@kit.AbilityKit';

  export namespace iap {
    export enum ProductType {
      CONSUMABLE = 0,
      NONCONSUMABLE = 1,
      AUTORENEWABLE = 2,
      NONRENEWABLE = 3,
    }

    export interface PurchaseParameter {
      productId: string;
      productType: ProductType;
      developerPayload?: string;
    }

    export interface CreatePurchaseResult {
      purchaseData: string;
    }

    export interface FinishPurchaseParameter {
      productType: ProductType;
      purchaseToken: string;
      purchaseOrderId: string;
    }

    export function createPurchase(
      context: common.UIAbilityContext,
      parameter: PurchaseParameter,
    ): Promise<CreatePurchaseResult>;

    export function finishPurchase(
      context: common.UIAbilityContext,
      parameter: FinishPurchaseParameter,
    ): Promise<void>;
  }
}

declare module '@kit.PushKit' {
  export namespace pushService {
    export function getToken(): Promise<string>;
    export function deleteToken(): Promise<void>;
  }
}

declare module '@kit.ArkWeb' {
  export namespace webview {
    export class WebviewController {
      runJavaScript(script: string): Promise<string>;
    }

    export class WebCookieManager {
      static clearAllCookiesSync(incognito?: boolean): void;
    }

    export class WebStorage {
      static deleteAllData(incognito?: boolean): void;
    }
  }
}

declare module '@kit.ShareKit' {
  import type { common } from '@kit.AbilityKit';

  export namespace systemShare {
    export interface SharedRecord {
      utd: string;
      content?: string;
      uri?: string;
      title?: string;
      label?: string;
      description?: string;
    }

    export class SharedData {
      constructor(record: SharedRecord);
    }

    export enum SelectionMode {
      SINGLE = 0,
      BATCH = 1,
    }

    export enum SharePreviewMode {
      DEFAULT = 0,
      DETAIL = 1,
    }

    export interface ShareControllerOptions {
      selectionMode?: SelectionMode;
      previewMode?: SharePreviewMode;
    }

    export class ShareController {
      constructor(data: SharedData);
      show(context: common.UIAbilityContext, options: ShareControllerOptions): Promise<void>;
    }
  }
}

declare module '@kit.ArkData' {
  export namespace uniformTypeDescriptor {
    export enum UniformDataType {
      PLAIN_TEXT = 'general.plain-text',
    }
  }
}

declare module '@kit.ArkTS' {
  export namespace url {
    export class URLParams {
      forEach(callbackfn: (value: string, key: string, searchParams: URLParams) => void): void;
      delete(name: string): void;
    }

    export class URL {
      protocol: string;
      username: string;
      password: string;
      readonly params: URLParams;
      toString(): string;
      static parseURL(url: string, base?: string | URL): URL;
    }
  }
}

declare module '@kit.UniversalKeystoreKit' {
  export namespace huks {
    export enum HuksTag {
      HUKS_TAG_ALGORITHM = 1,
      HUKS_TAG_PURPOSE = 2,
      HUKS_TAG_KEY_SIZE = 3,
      HUKS_TAG_BLOCK_MODE = 4,
      HUKS_TAG_PADDING = 5,
    }

    export enum HuksKeyAlg {
      HUKS_ALG_AES = 20,
    }

    export enum HuksKeySize {
      HUKS_AES_KEY_SIZE_128 = 128,
      HUKS_AES_KEY_SIZE_192 = 192,
      HUKS_AES_KEY_SIZE_256 = 256,
    }

    export enum HuksKeyPurpose {
      HUKS_KEY_PURPOSE_ENCRYPT = 1,
      HUKS_KEY_PURPOSE_DECRYPT = 2,
    }

    export enum HuksCipherMode {
      HUKS_MODE_ECB = 1,
      HUKS_MODE_CBC = 2,
      HUKS_MODE_CTR = 3,
      HUKS_MODE_OFB = 4,
      HUKS_MODE_CCM = 31,
      HUKS_MODE_GCM = 32,
    }

    export enum HuksKeyPadding {
      HUKS_PADDING_NONE = 0,
      HUKS_PADDING_OAEP = 1,
      HUKS_PADDING_PSS = 2,
      HUKS_PADDING_PKCS1_V1_5 = 3,
      HUKS_PADDING_PKCS5 = 4,
      HUKS_PADDING_PKCS7 = 5,
    }

    export interface HuksParam {
      tag: HuksTag;
      value: boolean | number | bigint | Uint8Array;
    }

    export interface HuksOptions {
      properties?: Array<HuksParam>;
      inData?: Uint8Array;
    }

    export interface HuksSessionHandle {
      handle: number;
      challenge?: Uint8Array;
    }

    export interface HuksReturnResult {
      outData?: Uint8Array;
      properties?: Array<HuksParam>;
    }

    export function isKeyItemExist(keyAlias: string, options: HuksOptions): Promise<boolean>;
    export function generateKeyItem(keyAlias: string, options: HuksOptions): Promise<void>;
    export function deleteKeyItem(keyAlias: string, options: HuksOptions): Promise<void>;
    export function initSession(keyAlias: string, options: HuksOptions): Promise<HuksSessionHandle>;
    export function finishSession(
      handle: number,
      options: HuksOptions,
      token?: Uint8Array,
    ): Promise<HuksReturnResult>;
  }
}

declare module '@kit.NetworkKit' {
  import type { BusinessError } from '@kit.BasicServicesKit';

  export namespace webSocket {
    export interface CloseResult {
      code: number;
      reason: string;
    }

    export interface WebSocketRequestOptions {
      header?: Object;
    }

    export interface WebSocketCloseOptions {
      code?: number;
      reason?: string;
    }

    export interface WebSocket {
      connect(url: string, options?: WebSocketRequestOptions): Promise<boolean>;
      send(data: string | ArrayBuffer): Promise<boolean>;
      close(options?: WebSocketCloseOptions): Promise<boolean>;
      on(type: 'open', callback: (err: BusinessError, value: Object) => void): void;
      on(
        type: 'message',
        callback: (err: BusinessError, value: string | ArrayBuffer) => void,
      ): void;
      on(type: 'close', callback: (err: BusinessError, value: CloseResult) => void): void;
      on(type: 'error', callback: (err: BusinessError) => void): void;
    }

    export function createWebSocket(): WebSocket;
  }
}

declare module '@kit.UserAuthenticationKit' {
  export namespace userAuth {
    export enum UserAuthType {
      PIN = 1,
      FACE = 2,
      FINGERPRINT = 4,
    }

    export enum AuthTrustLevel {
      ATL1 = 10000,
      ATL2 = 20000,
      ATL3 = 30000,
      ATL4 = 40000,
    }

    export enum UserAuthResultCode {
      SUCCESS = 12500000,
      FAIL = 12500001,
      GENERAL_ERROR = 12500002,
      CANCELED = 12500003,
      TIMEOUT = 12500004,
      TYPE_NOT_SUPPORT = 12500005,
      TRUST_LEVEL_NOT_SUPPORT = 12500006,
      BUSY = 12500007,
      INVALID_PARAMETERS = 12500008,
      LOCKED = 12500009,
      NOT_ENROLLED = 12500010,
      CANCELED_FROM_WIDGET = 12500011,
      PIN_EXPIRED = 12500013,
    }

    export interface AuthParam {
      challenge: Uint8Array;
      authType: UserAuthType[];
      authTrustLevel: AuthTrustLevel;
    }

    export interface WidgetParam {
      title: string;
    }

    export interface UserAuthResult {
      result: number;
      token?: Uint8Array;
      authType?: UserAuthType;
    }

    export interface IAuthCallback {
      onResult: (result: UserAuthResult) => void;
    }

    export interface UserAuthInstance {
      on(type: 'result', callback: IAuthCallback): void;
      start(): void;
      cancel(): void;
    }

    export function getAvailableStatus(
      authType: UserAuthType,
      authTrustLevel: AuthTrustLevel,
    ): void;

    export function getUserAuthInstance(
      authParam: AuthParam,
      widgetParam: WidgetParam,
    ): UserAuthInstance;
  }
}

declare module '@kit.MediaLibraryKit' {
  export namespace photoAccessHelper {
    export enum PhotoViewMIMETypes {
      IMAGE_TYPE = 'image/*',
      VIDEO_TYPE = 'video/*',
      IMAGE_VIDEO_TYPE = '*/*',
    }

    export class BaseSelectOptions {
      MIMEType?: PhotoViewMIMETypes;
      maxSelectNumber?: number;
    }

    export class PhotoSelectOptions extends BaseSelectOptions {}

    export class PhotoSelectResult {
      photoUris: Array<string>;
      isOriginalPhoto: boolean;
    }

    export class PhotoViewPicker {
      select(option?: PhotoSelectOptions): Promise<PhotoSelectResult>;
    }
  }
}

declare module '@kit.BackgroundTasksKit' {
  export namespace workScheduler {
    export enum NetworkType {
      NETWORK_TYPE_ANY = 0,
      NETWORK_TYPE_MOBILE = 1,
      NETWORK_TYPE_WIFI = 2,
      NETWORK_TYPE_BLUETOOTH = 3,
      NETWORK_TYPE_WIFI_P2P = 4,
      NETWORK_TYPE_ETHERNET = 5,
    }

    export interface WorkInfo {
      workId: number;
      bundleName: string;
      abilityName: string;
      isPersisted?: boolean;
      networkType?: NetworkType;
      isCharging?: boolean;
      batteryLevel?: number;
      repeatCycleTime?: number;
      isRepeat?: boolean;
      repeatCount?: number;
      isDeepIdle?: boolean;
      idleWaitTime?: number;
      parameters?: Record<string, number | string | boolean>;
      earliestStartTime?: number;
    }

    export function startWork(work: WorkInfo): void;
    export function stopWork(work: WorkInfo, needCancel?: boolean): void;
  }
}

declare module '@ohos.app.ability.errorManager' {
  namespace errorManager {
    export interface ErrorObserver {
      onUnhandledException(errMsg: string): void;
      onException?(errObject: Error): void;
    }

    export function on(type: 'error', observer: ErrorObserver): number;
    export function off(type: 'error', observerId: number): Promise<void>;
  }

  export default errorManager;
}

declare module '@kit.PerformanceAnalysisKit' {
  export namespace hiAppEvent {
    export namespace domain {
      export const OS: string;
    }

    export namespace event {
      export const APP_CRASH: string;
      export const APP_FREEZE: string;
    }

    export interface AppEventFilter {
      domain: string;
      names?: string[];
    }

    export interface AppEventInfo {
      domain: string;
      name: string;
      params: object;
    }

    export interface AppEventGroup {
      name: string;
      appEventInfos: Array<AppEventInfo>;
    }

    export interface AppEventPackageHolder {}

    export interface Watcher {
      name: string;
      appEventFilters?: AppEventFilter[];
      onReceive?: (domain: string, appEventGroups: Array<AppEventGroup>) => void;
    }

    export function addWatcher(watcher: Watcher): AppEventPackageHolder;
    export function removeWatcher(watcher: Watcher): void;
  }
}

// -----------------------------------------------------------------------------
// ArkUI Declarative UI Globals (Component decorators, layout & native widgets)
// -----------------------------------------------------------------------------

declare function Component(target: Function): void;
declare function Prop(target: Object, propertyKey: string | symbol): void;
declare function Watch(handlerName: string): PropertyDecorator;

declare enum FontWeight {
  Lighter = 0,
  Normal = 1,
  Regular = 2,
  Medium = 3,
  Bold = 4,
  Bolder = 5,
}

declare enum FlexAlign {
  Start = 1,
  Center = 2,
  End = 3,
  SpaceBetween = 6,
  SpaceAround = 7,
  SpaceEvenly = 8,
}

declare enum HorizontalAlign {
  Start = 0,
  Center = 1,
  End = 2,
}

declare enum XComponentType {
  SURFACE = 0,
  COMPONENT = 1,
  TEXTURE = 2,
  NODE = 3,
}

declare class XComponentController {
  getXComponentSurfaceId(): string;
}

interface CommonAttribute<T> {
  width(value: string | number): T;
  height(value: string | number): T;
  backgroundColor(value: string | number): T;
}

interface StackAttribute extends CommonAttribute<StackAttribute> {}
interface ColumnAttribute extends CommonAttribute<ColumnAttribute> {
  justifyContent(value: FlexAlign): ColumnAttribute;
  alignItems(value: HorizontalAlign): ColumnAttribute;
}

interface TextAttribute extends CommonAttribute<TextAttribute> {
  fontSize(value: number | string): TextAttribute;
  fontWeight(value: number | FontWeight | string): TextAttribute;
}

interface XComponentOptions {
  id: string;
  type: XComponentType | string;
  controller?: XComponentController;
  libraryname?: string;
}

interface XComponentAttribute extends CommonAttribute<XComponentAttribute> {
  onLoad(callback: (event?: object) => void): XComponentAttribute;
  onDestroy(callback: () => void): XComponentAttribute;
}

interface WebResourceRequest {
  getRequestUrl(): string;
}

interface OnLoadInterceptEvent {
  data: WebResourceRequest;
}

interface OnPageEndEvent {
  url: string;
}

interface JavaScriptProxy {
  object: object;
  name: string;
  methodList: Array<string>;
  controller: import('@kit.ArkWeb').webview.WebviewController;
}

interface WebOptions {
  src: string;
  controller: import('@kit.ArkWeb').webview.WebviewController;
}

interface WebAttribute extends CommonAttribute<WebAttribute> {
  javaScriptAccess(javaScriptAccess: boolean): WebAttribute;
  domStorageAccess(domStorageAccess: boolean): WebAttribute;
  fileAccess(fileAccess: boolean): WebAttribute;
  javaScriptProxy(javaScriptProxy: JavaScriptProxy): WebAttribute;
  onLoadIntercept(callback: (event: OnLoadInterceptEvent) => boolean): WebAttribute;
  onPageEnd(callback: (event: OnPageEndEvent) => void): WebAttribute;
}

declare function Stack(builder?: () => void): StackAttribute;
declare function Column(builder?: () => void): ColumnAttribute;
declare function Text(content?: string): TextAttribute;
declare function XComponent(options: XComponentOptions): XComponentAttribute;
declare function Web(options: WebOptions): WebAttribute;
