import React from "react";
import { NativeModules, ScrollView, Text } from "react-native";
import { attachBase } from "./consumer";
import { foundationSite } from "./foundation-site";
export default function App({
  onReady,
  onUnavailable,
}: { onReady?: () => void; onUnavailable?: () => void } = {}) {
  const [status, setStatus] = React.useState(
    "Reading real native Boot and Session…",
  );
  React.useEffect(() => {
    let active = true;
    let unsubscribe: (() => void) | undefined;
    let dispose: (() => Promise<void>) | undefined;
    const lifetime = new AbortController();
    onUnavailable?.();
    attachBase(NativeModules.FoundationBoot, NativeModules.FoundationSession, {
      native: NativeModules,
      site: foundationSite,
      signal: lifetime.signal,
    })
      .then((value) => {
        if ("host" in value && value.host) {
          const host = value.host;
          dispose = () => host.dispose();
          if (!active) {
            void dispose();
            return;
          }
          const publish = () => {
            const snapshot = host.snapshot();
            setStatus(
              JSON.stringify(
                { boot: value.boot, resourceProtocol: 3, ...snapshot },
                null,
                2,
              ),
            );
            if (
              snapshot.status === "ready" &&
              !snapshot.session.cleanupPending &&
              ["anonymous", "authenticated"].includes(snapshot.session.phase) &&
              !value.boot.recoveryRequired &&
              !value.boot.hostPending
            )
              onReady?.();
            else onUnavailable?.();
          };
          unsubscribe = host.subscribe(publish);
          publish();
        } else {
          if (!active) return;
          setStatus(JSON.stringify(value, null, 2));
          if (
            value.session &&
            !value.session.cleanupPending &&
            ["anonymous", "authenticated"].includes(value.session.phase) &&
            !value.boot.recoveryRequired &&
            !value.boot.hostPending
          )
            onReady?.();
          else onUnavailable?.();
        }
      })
      .catch((error) => {
        if (active) {
          onUnavailable?.();
          setStatus(
            "Native capability unavailable: " + String(error?.message ?? error),
          );
        }
      });
    return () => {
      active = false;
      lifetime.abort();
      unsubscribe?.();
      void dispose?.().catch(() => {});
      onUnavailable?.();
    };
  }, [onReady, onUnavailable]);
  return (
    <ScrollView contentContainerStyle={{ padding: 24 }}>
      <Text accessibilityRole="header">Foundation Base</Text>
      <Text selectable>{status}</Text>
    </ScrollView>
  );
}
