import {
  validateDiagnostic,
  type JsCrashDiagnostic,
  type JsFrame,
  type DiagnosticPlatform,
} from "./diagnostics.ts";
import type { Observability } from "./index.ts";

export type JsErrorHandler = (this: unknown, ...args: unknown[]) => unknown;
export interface JsErrorUtilities {
  getGlobalHandler(): JsErrorHandler;
  setGlobalHandler(handler: JsErrorHandler): void;
}
/** Only host-registered URLs become frame identities. Unknown URLs and messages
 * are discarded; no URL, query, function name or free-form stack is persisted.
 * Hermes bytecode-offset-only stacks need a host-specific resolver instead.
 */
export function createJsStackResolver(options: {
  platform: DiagnosticPlatform;
  moduleId: string;
  buildId: string;
  assets: readonly {
    sourceUrl: string;
    assetId: string;
    bundleSha256: string;
  }[];
}) {
  if (options.assets.length < 1 || options.assets.length > 64)
    throw Error("invalid-js-assets");
  const assets = new Map<string, { assetId: string; bundleSha256: string }>();
  for (const asset of options.assets) {
    if (
      !asset.sourceUrl ||
      asset.sourceUrl.length > 4096 ||
      /[\r\n]/.test(asset.sourceUrl) ||
      assets.has(asset.sourceUrl)
    )
      throw Error("invalid-js-assets");
    const probe = validateDiagnostic({
      kind: "js-crash",
      platform: options.platform,
      moduleId: options.moduleId,
      buildId: options.buildId,
      frames: [
        {
          assetId: asset.assetId,
          bundleSha256: asset.bundleSha256,
          line: 1,
          column: 0,
        },
      ],
    }) as JsCrashDiagnostic;
    assets.set(asset.sourceUrl, {
      assetId: probe.frames[0]!.assetId,
      bundleSha256: probe.frames[0]!.bundleSha256,
    });
  }
  // Hermes uses Error.prototype.stack; V8 may install the same runtime accessor
  // on each instance. Capture only the accessor of a fresh runtime Error, never
  // invoke a caller-supplied stack getter or walk an untrusted prototype chain.
  const runtimeStackGetter =
    Object.getOwnPropertyDescriptor(new Error(), "stack")?.get ??
    Object.getOwnPropertyDescriptor(Error.prototype, "stack")?.get;
  return (error: unknown): JsCrashDiagnostic | null => {
    if (!error || typeof error !== "object") return null;
    const property = Object.getOwnPropertyDescriptor(error, "stack");
    let stack: unknown;
    if (property && "value" in property) stack = property.value;
    else if (
      runtimeStackGetter &&
      (!property || property.get === runtimeStackGetter)
    ) {
      try {
        stack = Reflect.apply(runtimeStackGetter, error, []);
      } catch {
        return null;
      }
    } else return null;
    if (typeof stack !== "string" || stack.length > 65536) return null;
    const frames: JsFrame[] = [];
    for (const row of stack.split("\n", 256)) {
      const line = row.trim();
      // JSC: fn@url:line:column. Hermes/V8: at fn (url:line:column).
      const location = line.startsWith("at ")
        ? line
            .slice(3)
            .replace(/^.*?\(/, "")
            .replace(/\)$/, "")
        : line.includes("@")
          ? line.slice(line.indexOf("@") + 1)
          : "";
      const match = /^(.*):([0-9]{1,9}):([0-9]{1,9})$/.exec(location);
      if (!match) continue;
      const asset = assets.get(match[1]!);
      if (!asset) continue;
      const rowNumber = Number(match[2]),
        column = Number(match[3]);
      if (rowNumber < 1 || rowNumber > 100000000 || column > 100000000)
        continue;
      // Runtime column positions are one-based; source map columns are zero-based.
      frames.push({
        ...asset,
        line: rowNumber,
        column: Math.max(0, column - 1),
      });
      if (frames.length === 64) break;
    }
    if (!frames.length) return null;
    return validateDiagnostic({
      kind: "js-crash",
      platform: options.platform,
      moduleId: options.moduleId,
      buildId: options.buildId,
      frames,
    }) as JsCrashDiagnostic;
  };
}
/** Explicit host opt-in. Installing this adapter never changes the original outcome. */
export function installJsErrorCapture(options: {
  enabled?: boolean;
  utilities: JsErrorUtilities;
  client: Observability;
  resolveDiagnostic: (error: unknown) => JsCrashDiagnostic | null;
}) {
  if (options.enabled !== true)
    return { status: "disabled" as const, dispose: () => false };
  const previous = options.utilities.getGlobalHandler();
  if (typeof previous !== "function")
    throw Error("js-error-handler-unavailable");
  let active = true;
  const handler: JsErrorHandler = function (...args) {
    if (active) {
      try {
        const resolved = options.resolveDiagnostic(args[0]);
        const diagnostic =
          resolved === null ? undefined : validateDiagnostic(resolved);
        if (diagnostic !== undefined && diagnostic.kind !== "js-crash")
          throw Error("invalid-js-diagnostic");
        void options.client
          .record({
            level: "critical",
            event: "diagnostic.js-uncaught",
            ...(diagnostic === undefined
              ? {}
              : { moduleId: diagnostic.moduleId, diagnostic }),
            data: {
              fatal: args[1] === true,
              framesAvailable: diagnostic !== undefined,
            },
          })
          .catch(() => {});
      } catch {
        // No arbitrary error name, message, stack, URL or reporter error is logged.
      }
    }
    return Reflect.apply(previous, this, args);
  };
  options.utilities.setGlobalHandler(handler);
  return {
    status: "installed" as const,
    dispose() {
      active = false;
      // A later owner keeps its handler. If it chains ours, ours still chains the original.
      if (options.utilities.getGlobalHandler() !== handler) return false;
      options.utilities.setGlobalHandler(previous);
      return true;
    },
  };
}
