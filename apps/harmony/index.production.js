import "react-native-url-polyfill/auto";
import React, { useEffect, useState } from "react";
import { AppRegistry, Text, View, TurboModuleRegistry } from "react-native";
import { markHarmonyHostReady, disposeHarmonySession } from "./BootHost";
import { createHarmonyReleaseHost } from "./harmony/entry/src/main/js/HarmonyReleasePreparation.ts";
import { productionHostConfiguration } from "./production-host-config";

function ProductionHarmony() {
  const [status, setStatus] = useState("Starting application");
  useEffect(() => {
    let alive = true,
      release;
    const getNative = (name) => TurboModuleRegistry.getEnforcing(name);
    (async () => {
      if (!productionHostConfiguration) {
        if (alive) setStatus("Host configuration required");
        return;
      }
      await markHarmonyHostReady(getNative);
      release = await createHarmonyReleaseHost({
        ...(productionHostConfiguration.release ?? productionHostConfiguration),
        getNative,
      });
      if (alive) setStatus("Application ready");
      else await release.dispose();
    })().catch(
      () => alive && setStatus("Host recovery or configuration required"),
    );
    return () => {
      alive = false;
      void release?.dispose().catch(() => {});
      void disposeHarmonySession().catch(() => {});
    };
  }, []);
  return (
    <View>
      <Text>{status}</Text>
    </View>
  );
}
AppRegistry.registerComponent("FoundationHarmony", () => ProductionHarmony);
