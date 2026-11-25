export type PermissionKind = "camera" | "photos";
export type PermissionScene = "qr-scan" | "photo-library" | (string & {});
export type PermissionStatus = {
  permission: PermissionKind;
  status:
    | "granted"
    | "not-determined"
    | "denied"
    | "blocked"
    | "restricted"
    | "limited"
    | "unavailable";
  canRequest: boolean;
};
export type Owner = { requestId: string; moduleId: string; sessionId: string };
export type Request = Owner & {
  protocolVersion: 1;
  permission: PermissionKind;
  scene: PermissionScene;
};
export interface NativePermissions {
  getStatus(input: {
    protocolVersion: 1;
    permission: PermissionKind;
  }): Promise<unknown>;
  request(input: Request): Promise<unknown>;
  cancel(input: Owner): Promise<boolean>;
  openSettings(input: Owner): Promise<{ opened: true }>;
}
const ALLOWED_PERMISSIONS: readonly PermissionKind[] = ["camera", "photos"];
export function validateStatus(raw: unknown): Readonly<PermissionStatus> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw))
    throw Error("E_INVALID_RESPONSE");
  const x = raw as PermissionStatus;
  if (
    Object.keys(x).sort().join(",") !== "canRequest,permission,status" ||
    !ALLOWED_PERMISSIONS.includes(x.permission) ||
    ![
      "granted",
      "not-determined",
      "denied",
      "blocked",
      "restricted",
      "limited",
      "unavailable",
    ].includes(x.status) ||
    typeof x.canRequest !== "boolean" ||
    (["granted", "blocked", "restricted", "unavailable"].includes(x.status) &&
      x.canRequest)
  )
    throw Error("E_INVALID_RESPONSE");
  return Object.freeze({ ...x });
}
function owner(x: Owner) {
  if (
    !x ||
    ![x.requestId, x.moduleId, x.sessionId].every(
      (v) =>
        typeof v === "string" && /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(v),
    )
  )
    throw Error("E_INVALID_REQUEST");
}
/** One instance per host realm. Native broker retains the physical OS-flight gate. */
export class PermissionProvider {
  private native: NativePermissions;
  private timeoutMs: number;
  private closed = false;
  private serial = 0;
  private active:
    | {
        input: Owner;
        finish: (error?: Error, value?: unknown) => void;
        settled: boolean;
      }
    | undefined;
  constructor(native: NativePermissions, timeoutMs = 60000) {
    if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 120000)
      throw Error("E_INVALID_REQUEST");
    this.native = native;
    this.timeoutMs = timeoutMs;
  }
  private cancelNative(input: Owner): Promise<void> {
    return Promise.resolve()
      .then(() => this.native.cancel(input))
      .then(
        () => {},
        () => {},
      );
  }
  private operation<T>(
    input: Owner,
    invoke: () => Promise<unknown>,
    validate: (v: unknown) => T,
  ): Promise<T> {
    owner(input);
    if (this.closed) throw Error("E_DISPOSED");
    if (this.active) throw Error("E_BUSY");
    return new Promise((resolve, reject) => {
      const op = {
        input: { ...input },
        settled: false,
        finish: (_error?: Error, _value?: unknown) => {},
      };
      const timer = setTimeout(() => {
        op.finish(Error("E_TIMEOUT"));
        void this.cancelNative(op.input);
      }, this.timeoutMs);
      op.finish = (error, value) => {
        if (op.settled) return;
        op.settled = true;
        clearTimeout(timer);
        if (this.active === op) this.active = undefined;
        if (error) reject(error);
        else
          try {
            resolve(validate(value));
          } catch (e) {
            reject(e);
          }
      };
      this.active = op;
      Promise.resolve()
        .then(() => {
          if (op.settled) throw Error("E_CANCELLED");
          return invoke();
        })
        .then(
          (value) => op.finish(undefined, value),
          (e) => op.finish(e),
        );
    });
  }
  async getStatus(
    input: Owner = {
      requestId: `status-${++this.serial}`,
      moduleId: "permissions",
      sessionId: "realm",
    },
  ) {
    return this.operation(
      input,
      () => this.native.getStatus({ protocolVersion: 1, permission: "camera" }),
      validateStatus,
    );
  }
  request(input: Request) {
    if (
      input.protocolVersion !== 1 ||
      input.permission !== "camera" ||
      input.scene !== "qr-scan"
    )
      throw Error("E_INVALID_REQUEST");
    const frozen = { ...input };
    return this.operation(
      frozen,
      () => this.native.request(frozen),
      validateStatus,
    );
  }
  async cancel(input: Owner) {
    owner(input);
    const a = this.active;
    if (!a || a.input.requestId !== input.requestId) return false;
    if (
      a.input.moduleId !== input.moduleId ||
      a.input.sessionId !== input.sessionId
    )
      throw Error("E_OWNER");
    a.finish(Error("E_CANCELLED"));
    void this.cancelNative(a.input);
    return true;
  }
  async openSettings(input: Owner) {
    const frozen = { ...input };
    return this.operation(
      frozen,
      () => this.native.openSettings(frozen),
      (v) => {
        if (
          !v ||
          typeof v !== "object" ||
          Object.keys(v).join(",") !== "opened" ||
          (v as { opened: unknown }).opened !== true
        )
          throw Error("E_INVALID_RESPONSE");
        return { opened: true as const };
      },
    );
  }
  dispose() {
    if (this.closed) return;
    this.closed = true;
    const a = this.active;
    if (a) {
      a.finish(Error("E_DISPOSED"));
      void this.cancelNative(a.input);
    }
  }
}
