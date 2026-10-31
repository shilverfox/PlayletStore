import "react-native-url-polyfill/auto";
import React, { useEffect, useMemo, useState } from "react";
import {
  AppRegistry,
  Button,
  ScrollView,
  Text,
  View,
  TurboModuleRegistry,
} from "react-native";
import { markHarmonyHostReady, disposeHarmonySession } from "./BootHost";
import { createHarmonyReleaseExecution } from "./harmony/entry/src/main/js/HarmonyReleaseExecution.ts";
import { productionHostConfiguration } from "./production-host-config";
import compiledPolicy from "./harmony/production/release-config.json";
import layout from "./release/metro-layout.json";
import { ReleaseModuleSlots } from "./release/ReleaseModuleSlots";

function ProductionHarmony() {
  const [status, setStatus] = useState("Starting application"),
    [host, setHost] = useState(null),
    [selected, setSelected] = useState(null);
  const resources = useMemo(
    () =>
      Object.fromEntries(
        layout.modules.map((module) => [
          module.moduleId,
          {
            imagePath: module.imagePath,
            fontPath: module.fontPath,
            service: {
              resolveImage: (path) =>
                host.resource(module.moduleId, path, "image"),
              registerFont: (path) =>
                host.resource(module.moduleId, path, "font"),
            },
          },
        ]),
      ),
    [host],
  );
  useEffect(() => {
    let alive = true,
      release;
    const controller = new AbortController();
    const getNative = (name) => TurboModuleRegistry.getEnforcing(name);
    (async () => {
      if (!productionHostConfiguration) {
        if (alive) setStatus("Host configuration required");
        return;
      }
      await markHarmonyHostReady(getNative);
      const configured = productionHostConfiguration.release;
      // Native reads the same build-owned JSON from rawfile. Host hooks may
      // supply credentials/IDs, never replace the compiled admission policy.
      if (!compiledPolicy.enabled) {
        if (alive) setStatus("Application ready");
        return;
      }
      if (!configured || typeof configured.credentials !== "function")
        throw Error("release-host-unconfigured");
      const app = await getNative("FoundationAppInfo").getInfo({
        protocolVersion: 1,
      });
      const lifecycle = await getNative("FoundationLifecycle").getSnapshot({
        protocolVersion: 1,
      });
      let sequence = 0;
      release = await createHarmonyReleaseExecution({
        policy: compiledPolicy,
        installationId: app.installationId,
        credentials: configured.credentials,
        createId:
          configured.createId ??
          (() =>
            `launch-${app.installationId}-${lifecycle.realmId}-${++sequence}`),
        operationTimeoutMs: configured.operationTimeoutMs,
        files: getNative("FoundationFiles"),
        security: getNative("FoundationSecurity"),
        network: getNative("FoundationNetwork"),
        native: getNative("FoundationReleaseRuntime"),
      });
      if (!alive) {
        await release.dispose();
        return;
      }
      setHost(release);
      if (typeof configured.policyCandidate === "function") {
        const candidate = await configured.policyCandidate({
          signal: controller.signal,
        });
        if (!alive || controller.signal.aborted) return;
        await release.acceptPolicy(candidate);
      }
      await release.reconcileNativeHealth();
      await release.flushHealthReports().catch(() => {});
      // Resolve/install can fail offline. Native re-verification still gates a
      // cached launch; an unverified download never becomes a fallback.
      await release.synchronize(controller.signal).catch(() => {});
      const loaded = await release.launch(controller.signal);
      if (!alive) return;
      setSelected(loaded);
      if (loaded) {
        setStatus("Loading application");
        await release.commitNativeHealth();
        if (alive) setStatus("Application ready");
      } else setStatus("No available application module");
      await release.flushHealthReports().catch(() => {});
    })().catch(
      () => alive && setStatus("Host recovery or configuration required"),
    );
    return () => {
      alive = false;
      controller.abort();
      void release?.dispose().catch(() => {});
      void disposeHarmonySession().catch(() => {});
    };
  }, []);
  return (
    <View style={{ flex: 1, padding: 20 }}>
      <Text>{status}</Text>
      <ScrollView contentContainerStyle={{ gap: 12 }}>
        <ReleaseModuleSlots selected={selected} resources={resources} />
      </ScrollView>
      {selected ? (
        <Button
          title="Close module"
          onPress={() =>
            host.retire("exit").catch(() => setStatus("Host recovery required"))
          }
        />
      ) : null}
    </View>
  );
}
AppRegistry.registerComponent("FoundationHarmony", () => ProductionHarmony);
