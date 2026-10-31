import { createNativeBoot, type NativeBootBinding } from "@foundation/boot";
import {
  validatePublicSessionV2,
  type NativeSessionV2,
} from "@foundation/session/fenced-v2";
import type { HostSessionV3 } from "@foundation/session/host-v3";
import type { HostQueryClientV3 } from "@foundation/session/host-v3";
import type { FoundationSiteV3 } from "./resource-host-v3";

export type BaseAttachOptions = {
  native: Record<string, unknown>;
  site: FoundationSiteV3;
  signal: AbortSignal;
};
export async function attachBase(
  bootBinding: NativeBootBinding,
  session: NativeSessionV2 & { readonly resourceProtocol?: unknown },
  options?: BaseAttachOptions,
) {
  const boot = createNativeBoot(bootBinding);
  const state = await boot.attach();
  if (state.recoveryRequired) throw Error("Native Boot requires recovery");
  // The installed binary chooses the protocol. Missing/invalid constants are
  // unavailable, and a V3 error never attempts an old V2 attach.
  if (session.resourceProtocol === 3) {
    if (!options)
      throw Error("Foundation V3 site/native configuration required");
    const { attachResourceHostV3 } = await import("./resource-host-v3");
    const host = await attachResourceHostV3({
      ...options,
      session,
      bootId: state.bootId,
    });
    try {
      const snapshot = host.snapshot();
      if (snapshot.status !== "ready")
        throw Error("Foundation V3 host is not ready");
      return {
        boot: await boot.markHostReady(),
        session: snapshot.session,
        sessionStatus: snapshot.session.phase,
        resourceProtocol: 3 as const,
        host: host as HostSessionV3<HostQueryClientV3>,
      };
    } catch (error) {
      await host.dispose();
      throw error;
    }
  }
  if (session.resourceProtocol !== 2)
    throw Error("Native resource protocol unavailable");
  const capabilities = await session.getCapabilities({ protocolVersion: 2 });
  const flags = capabilities as Record<string, unknown>;
  if (
    !flags ||
    flags.protocolVersion !== 2 ||
    flags.atomicFence !== true ||
    flags.secureTombstone !== true ||
    flags.operationReceipts !== true
  )
    return {
      boot: state,
      capabilities,
      session: null,
      sessionStatus: "unsupported",
      resourceProtocol: 2 as const,
    };
  const attached = validatePublicSessionV2(
    await session.attach({
      protocolVersion: 2,
      bootId: state.bootId,
      environment: options?.site.environment ?? "production",
    }),
  );
  return {
    boot: await boot.markHostReady(),
    capabilities,
    session: attached,
    sessionStatus: attached.phase,
    resourceProtocol: 2 as const,
  };
}
