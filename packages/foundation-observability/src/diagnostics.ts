/** Bounded diagnostic metadata. Messages, URLs, registers and memory are excluded. */
export type DiagnosticPlatform = "android" | "ios" | "harmony";
export type NativeFrame = Readonly<{
  assetId: string;
  arch: "arm64" | "arm64e" | "arm" | "x86_64" | "x86";
  nativeBuildId: string;
  relativeAddress: string;
}>;
export type ManagedFrame = Readonly<{
  className: string;
  methodName: string;
  fileName?: string;
  line: number;
}>;
export type JsFrame = Readonly<{
  assetId: string;
  bundleSha256: string;
  line: number;
  column: number;
}>;
export type JsCrashDiagnostic = Readonly<{
  kind: "js-crash";
  platform: DiagnosticPlatform;
  moduleId: string;
  buildId: string;
  frames: readonly JsFrame[];
  errorCode?: string;
}>;
export type NativeDiagnostic = Readonly<{
  kind: "native-crash" | "app-hang" | "anr";
  platform: DiagnosticPlatform;
  moduleId: string;
  buildId: string;
  reportId: string;
  source:
    | "android-exit-info"
    | "android-java-exception"
    | "android-ui-watchdog"
    | "ios-metrickit"
    | "ios-plcrashreporter"
    | "harmony-hiappevent";
  frames: readonly NativeFrame[];
  managedFrames?: readonly ManagedFrame[];
  framesUnavailable?: "os-no-stack" | "unsupported-os" | "managed-only";
  durationMs?: number;
  capturedAt?: number;
  exceptionType?: string;
}>;
export type PerformanceDiagnostic = Readonly<{
  kind: "performance";
  metric: string;
  value: number;
  unit: "ms" | "bytes" | "count" | "ratio";
}>;
export type Diagnostic =
  | JsCrashDiagnostic
  | NativeDiagnostic
  | PerformanceDiagnostic;

export class DiagnosticPayloadError extends Error {
  readonly code = "invalid-diagnostic";
  constructor() {
    super("invalid-diagnostic");
    this.name = "DiagnosticPayloadError";
  }
}
const reject = (): never => {
  throw new DiagnosticPayloadError();
};
function object(value: unknown, required: string[], optional: string[] = []) {
  if (!value || typeof value !== "object" || Array.isArray(value)) reject();
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) reject();
  const properties = Object.getOwnPropertyDescriptors(value);
  const names = Reflect.ownKeys(properties);
  if (
    required.some((name) => !Object.hasOwn(properties, name)) ||
    names.some(
      (name) =>
        typeof name !== "string" ||
        ![...required, ...optional].includes(name) ||
        !("value" in properties[name]!),
    )
  )
    reject();
  return Object.fromEntries(
    Object.entries(properties).map(([name, property]) => [
      name,
      property.value,
    ]),
  );
}
function text(value: unknown, pattern: RegExp, max = 200): string {
  if (typeof value !== "string" || value.length > max || !pattern.test(value))
    reject();
  return value as string;
}
const identifier = (value: unknown) =>
  text(value, /^[A-Za-z0-9][A-Za-z0-9_.:@/-]*$/);
function integer(value: unknown, min: number, max: number): number {
  if (
    !Number.isSafeInteger(value) ||
    (value as number) < min ||
    (value as number) > max
  )
    reject();
  return value as number;
}
function choice<T extends string>(value: unknown, choices: readonly T[]): T {
  if (!choices.includes(value as T)) reject();
  return value as T;
}
function array<T>(
  value: unknown,
  min: number,
  max: number,
  parse: (v: unknown) => T,
) {
  if (!Array.isArray(value) || value.length < min || value.length > max)
    reject();
  const input = value as unknown[];
  return Object.freeze(
    Array.from({ length: input.length }, (_, index) => {
      const property = Object.getOwnPropertyDescriptor(input, String(index));
      if (!property || !("value" in property)) return reject();
      return parse(property.value);
    }),
  );
}
function nativeFrame(
  value: unknown,
  platform: DiagnosticPlatform,
): NativeFrame {
  const frame = object(value, [
    "assetId",
    "arch",
    "nativeBuildId",
    "relativeAddress",
  ]);
  const nativeBuildId = text(
    frame.nativeBuildId,
    platform === "ios"
      ? /^(?:[a-fA-F0-9]{32}|[a-fA-F0-9]{8}(?:-[a-fA-F0-9]{4}){3}-[a-fA-F0-9]{12})$/
      : /^(?:[a-fA-F0-9]{2}){4,64}$/,
    128,
  );
  return Object.freeze({
    assetId: text(frame.assetId, /^[A-Za-z0-9_][A-Za-z0-9_.+-]*$/),
    arch: choice(frame.arch, ["arm64", "arm64e", "arm", "x86_64", "x86"]),
    nativeBuildId: nativeBuildId.replaceAll("-", "").toLowerCase(),
    relativeAddress: text(frame.relativeAddress, /^(?:0x)?[a-fA-F0-9]{1,16}$/)
      .replace(/^0x/, "")
      .toLowerCase(),
  });
}
/** Copy only data properties; never invoke a caller getter or retain mutable frames. */
export function validateDiagnostic(value: unknown): Diagnostic {
  try {
    const kind =
      value && typeof value === "object"
        ? Object.getOwnPropertyDescriptor(value, "kind")?.value
        : undefined;
    if (kind === "performance") {
      const v = object(value, ["kind", "metric", "value", "unit"]);
      if (
        typeof v.value !== "number" ||
        !Number.isFinite(v.value) ||
        v.value < 0 ||
        v.value > 1e15
      )
        reject();
      return Object.freeze({
        kind,
        metric: identifier(v.metric),
        value: v.value,
        unit: choice(v.unit, ["ms", "bytes", "count", "ratio"]),
      });
    }
    if (kind === "js-crash") {
      const v = object(
        value,
        ["kind", "platform", "moduleId", "buildId", "frames"],
        ["errorCode"],
      );
      return Object.freeze({
        kind,
        platform: choice(v.platform, ["android", "ios", "harmony"]),
        moduleId: identifier(v.moduleId),
        buildId: identifier(v.buildId),
        frames: array(v.frames, 1, 64, (raw) => {
          const f = object(raw, ["assetId", "bundleSha256", "line", "column"]);
          return Object.freeze({
            assetId: identifier(f.assetId),
            bundleSha256: text(f.bundleSha256, /^[a-f0-9]{64}$/),
            line: integer(f.line, 1, 100000000),
            column: integer(f.column, 0, 100000000),
          });
        }),
        ...(v.errorCode === undefined
          ? {}
          : { errorCode: identifier(v.errorCode) }),
      });
    }
    if (!["native-crash", "app-hang", "anr"].includes(kind)) reject();
    const v = object(
      value,
      [
        "kind",
        "platform",
        "moduleId",
        "buildId",
        "reportId",
        "source",
        "frames",
      ],
      [
        "managedFrames",
        "framesUnavailable",
        "durationMs",
        "capturedAt",
        "exceptionType",
      ],
    );
    const platform = choice(v.platform, ["android", "ios", "harmony"]);
    const frames = array(v.frames, 0, 32, (frame) =>
      nativeFrame(frame, platform),
    );
    const managedFrames =
      v.managedFrames === undefined
        ? undefined
        : array(v.managedFrames, 1, 32, (raw) => {
            const f = object(
              raw,
              ["className", "methodName", "line"],
              ["fileName"],
            );
            return Object.freeze({
              className: text(f.className, /^[A-Za-z_$][A-Za-z0-9_.$]*$/),
              methodName: text(
                f.methodName,
                /^(?:[A-Za-z_$][A-Za-z0-9_$]*|<init>|<clinit>)$/,
              ),
              line: integer(f.line, -2, 100000000),
              ...(f.fileName === undefined
                ? {}
                : {
                    fileName: text(f.fileName, /^[A-Za-z0-9_][A-Za-z0-9_.-]*$/),
                  }),
            });
          });
    if (!frames.length && v.framesUnavailable === undefined) reject();
    const source = choice(v.source, [
      "android-exit-info",
      "android-java-exception",
      "android-ui-watchdog",
      "ios-metrickit",
      "ios-plcrashreporter",
      "harmony-hiappevent",
    ]);
    if (!source.startsWith(platform + "-")) reject();
    return Object.freeze({
      kind: kind as NativeDiagnostic["kind"],
      platform,
      moduleId: identifier(v.moduleId),
      buildId: identifier(v.buildId),
      reportId: identifier(v.reportId),
      source,
      frames,
      ...(managedFrames === undefined ? {} : { managedFrames }),
      ...(v.framesUnavailable === undefined
        ? {}
        : {
            framesUnavailable: choice(v.framesUnavailable, [
              "os-no-stack",
              "unsupported-os",
              "managed-only",
            ]),
          }),
      ...(v.durationMs === undefined
        ? {}
        : { durationMs: integer(v.durationMs, 0, 86400000) }),
      ...(v.capturedAt === undefined
        ? {}
        : { capturedAt: integer(v.capturedAt, 0, Number.MAX_SAFE_INTEGER) }),
      ...(v.exceptionType === undefined
        ? {}
        : {
            exceptionType: text(v.exceptionType, /^[A-Za-z_$][A-Za-z0-9_.$]*$/),
          }),
    });
  } catch {
    throw new DiagnosticPayloadError();
  }
}
