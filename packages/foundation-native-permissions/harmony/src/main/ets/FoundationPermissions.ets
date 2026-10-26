import common from "@ohos.app.ability.common";
import { UITurboModule } from "@rnoh/react-native-openharmony";
import access from "@ohos.abilityAccessCtrl";
import camera from "@ohos.multimedia.camera";
import { HostLifecycle } from "@foundation/native-lifecycle";
import {
  FoundationPermissionsConfiguration,
  PermissionCameraAvailability,
} from "./FoundationPermissionsConfiguration";
export interface Input {
  protocolVersion: number;
  permission: string;
}
export interface Owner {
  requestId: string;
  moduleId: string;
  sessionId: string;
}
export interface Request extends Input, Owner {
  scene: string;
}
export interface State {
  permission: string;
  status: string;
  canRequest: boolean;
}
export interface Opened {
  opened: boolean;
}
class Flight {
  input: Owner;
  reject: ((error: Error) => void) | undefined;
  constructor(input: Owner, reject: (error: Error) => void) {
    this.input = input;
    this.reject = reject;
  }
}
export class FoundationPermissionBroker {
  static busy: boolean = false;
  static async request(context: common.UIAbilityContext): Promise<void> {
    if (
      FoundationPermissionsConfiguration.cameraAvailability() !==
      PermissionCameraAvailability.SYSTEM_CAMERA
    )
      throw new Error("E_UNAVAILABLE");
    HostLifecycle.capture(context);
    if (FoundationPermissionBroker.busy) throw new Error("E_BUSY");
    FoundationPermissionBroker.busy = true;
    try {
      const result = await access
        .createAtManager()
        .requestPermissionsFromUser(context, ["ohos.permission.CAMERA"]);
      if (result.authResults[0] !== 0) throw new Error("E_PERMISSION_DENIED");
    } finally {
      FoundationPermissionBroker.busy = false;
    }
  }
}
export class FoundationPermissions extends UITurboModule {
  private closed: boolean = false;
  private flight: Flight | undefined;
  private settings: boolean = false;
  private recent: Set<string> = new Set<string>();
  private guard(): void {
    if (this.closed) throw new Error("E_DISPOSED");
  }
  private validate(input: Input): void {
    this.guard();
    if (!input || input.protocolVersion !== 1 || input.permission !== "camera")
      throw new Error("E_INVALID_REQUEST");
  }
  private owner(input: Owner): void {
    this.guard();
    if (
      !input ||
      ![input.requestId, input.moduleId, input.sessionId].every(
        (v: string) =>
          typeof v === "string" && /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(v),
      )
    )
      throw new Error("E_INVALID_REQUEST");
  }
  private foreground(): void {
    if (!this.ctx.uiAbilityContext) throw new Error("E_BACKGROUND");
    HostLifecycle.capture(this.ctx.uiAbilityContext);
  }
  private state(): State {
    if (
      FoundationPermissionsConfiguration.cameraAvailability() !==
      PermissionCameraAvailability.SYSTEM_CAMERA
    )
      return { permission: "camera", status: "unavailable", canRequest: false };
    if (
      camera.getCameraManager(this.ctx.uiAbilityContext).getSupportedCameras()
        .length === 0
    )
      return { permission: "camera", status: "unavailable", canRequest: false };
    const value = access
      .createAtManager()
      .getSelfPermissionStatus("ohos.permission.CAMERA");
    const status =
      value === access.PermissionStatus.GRANTED
        ? "granted"
        : value === access.PermissionStatus.NOT_DETERMINED
          ? "not-determined"
          : value === access.PermissionStatus.DENIED
            ? "blocked"
            : value === access.PermissionStatus.RESTRICTED
              ? "restricted"
              : "unavailable";
    return {
      permission: "camera",
      status,
      canRequest: status === "not-determined",
    };
  }
  async getStatus(input: Input): Promise<State> {
    this.validate(input);
    return this.state();
  }
  async request(input: Request): Promise<State> {
    this.validate(input);
    this.owner(input);
    if (input.scene !== "qr-scan") throw new Error("E_INVALID_REQUEST");
    if (
      FoundationPermissionsConfiguration.cameraAvailability() !==
      PermissionCameraAvailability.SYSTEM_CAMERA
    )
      return { permission: "camera", status: "unavailable", canRequest: false };
    this.foreground();
    if (FoundationPermissionBroker.busy || this.settings || this.flight?.reject)
      throw new Error("E_BUSY");
    if (this.recent.has(input.requestId)) throw new Error("E_DUPLICATE");
    this.recent.add(input.requestId);
    if (this.recent.size > 1024)
      this.recent.delete(this.recent.values().next().value!);
    const status = this.state();
    if (!status.canRequest) return status;
    return new Promise<State>((resolve, reject) => {
      const flight = new Flight(input, reject);
      this.flight = flight;
      Promise.resolve()
        .then(async (): Promise<void> => {
          if (this.closed || !flight.reject) return;
          await FoundationPermissionBroker.request(this.ctx.uiAbilityContext);
        })
        .then(() => {
          if (!this.closed && flight.reject) {
            const result = this.state();
            flight.reject = undefined;
            resolve(result);
          }
        })
        .catch((error: Error) => {
          if (flight.reject) {
            if (error.message === "E_PERMISSION_DENIED") {
              try {
                const result = this.state();
                flight.reject = undefined;
                resolve(result);
              } catch (stateError) {
                flight.reject?.(new Error("E_UNAVAILABLE"));
                flight.reject = undefined;
              }
            } else {
              flight.reject(error);
              flight.reject = undefined;
            }
          }
        })
        .finally(() => {
          if (this.flight === flight) this.flight = undefined;
        });
    });
  }
  async cancel(input: Owner): Promise<boolean> {
    this.owner(input);
    const f = this.flight;
    if (!f || f.input.requestId !== input.requestId || !f.reject) return false;
    if (
      f.input.moduleId !== input.moduleId ||
      f.input.sessionId !== input.sessionId
    )
      throw new Error("E_OWNER");
    f.reject(new Error("E_CANCELLED"));
    f.reject = undefined;
    return true;
  }
  async openSettings(input: Owner): Promise<Opened> {
    this.owner(input);
    if (
      FoundationPermissionsConfiguration.cameraAvailability() !==
      PermissionCameraAvailability.SYSTEM_CAMERA
    )
      throw new Error("E_UNAVAILABLE");
    this.foreground();
    if (FoundationPermissionBroker.busy || this.settings || this.flight)
      throw new Error("E_BUSY");
    this.settings = true;
    FoundationPermissionBroker.busy = true;
    return new Promise<Opened>((resolve, reject) => {
      const flight = new Flight(input, reject);
      this.flight = flight;
      Promise.resolve()
        .then(async (): Promise<void> => {
          if (this.closed || !flight.reject) return;
          await access
            .createAtManager()
            .requestPermissionOnSetting(this.ctx.uiAbilityContext, [
              "ohos.permission.CAMERA",
            ]);
        })
        .then(() => {
          if (!this.closed && flight.reject) {
            flight.reject = undefined;
            resolve({ opened: true });
          }
        })
        .catch(() => {
          if (flight.reject) {
            flight.reject(new Error("E_UNAVAILABLE"));
            flight.reject = undefined;
          }
        })
        .finally(() => {
          this.settings = false;
          FoundationPermissionBroker.busy = false;
          if (this.flight === flight) this.flight = undefined;
        });
    });
  }

  override __onDestroy__(): void {
    this.closed = true;
    if (this.flight?.reject) {
      this.flight.reject(new Error("E_DISPOSED"));
      this.flight.reject = undefined;
    }
  }
}
