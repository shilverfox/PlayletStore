import "react-native-url-polyfill/auto";
import React, { useEffect, useState, useMemo } from "react";
import {
  AppRegistry,
  View,
  ScrollView,
  SafeAreaView,
  Text,
  Button,
  TurboModuleRegistry,
} from "react-native";
import { markHarmonyHostReady } from "../BootHost";
import { NativeDiagnostics } from "../NativeDiagnostics";
import { ResourceSample } from "../modules/ResourceSample";
import { createHarmonyReleaseExecution } from "../harmony/entry/src/main/js/HarmonyReleaseExecution.ts";
import policy from "./release-host-config.json";
import layout from "./metro-layout.json";
import { ReleaseModuleResourceSample as LocalModuleResourceSample } from "./ReleaseModuleResourceSample";
// Included once by the release base, never by a downloaded delta.
export { LocalModuleResourceSample };
const registry = Object.create(null);
export function registerReleaseModule(id, version, Component) {
  if (!layout.modules.some((m) => m.moduleId === id) || registry[id])
    throw Error("release-module-registration");
  registry[id] = Object.freeze({ id, version, Component });
}
export function releaseModule(id) {
  const module = registry[id];
  if (!module) throw Error("release-module-missing");
  return module;
}
function ReleaseRoot() {
  const [status, setStatus] = useState(
    policy.enabled
      ? "Trusted release host configuration required"
      : "Formal release disabled",
  );
  const [host, setHost] = useState(null),
    [selected, setSelected] = useState(null);
  const moduleResources=useMemo(()=>Object.fromEntries(layout.modules.map(module=>[module.moduleId,{
    imagePath:module.imagePath,fontPath:module.fontPath,service:{resolveImage:path=>host.resource(module.moduleId,path,"image"),registerFont:path=>host.resource(module.moduleId,path,"font")}
  }])),[host]);
  useEffect(() => {
    let alive = true,
      service;
    const controller = new AbortController();
    (async () => {
      await markHarmonyHostReady((name) =>
        TurboModuleRegistry.getEnforcing(name),
      );
      if (!policy.enabled) {
        if (alive) setStatus("Formal release disabled; native bootstrap ready");
        return;
      }
      const app = await TurboModuleRegistry.getEnforcing(
        "FoundationAppInfo",
      ).getInfo({ protocolVersion: 1 });
      const security = TurboModuleRegistry.getEnforcing("FoundationSecurity");
      const lifecycle = await TurboModuleRegistry.getEnforcing(
        "FoundationLifecycle",
      ).getSnapshot({ protocolVersion: 1 });
      let sequence = 0;
      service = await createHarmonyReleaseExecution({
        policy,
        installationId: app.installationId,
        createId: () =>
          `launch-${app.installationId}-${lifecycle.realmId}-${++sequence}`,
        files: TurboModuleRegistry.getEnforcing("FoundationFiles"),
        security,
        network: TurboModuleRegistry.getEnforcing("FoundationNetwork"),
        native: TurboModuleRegistry.getEnforcing("FoundationReleaseRuntime"),
      });
      if (!alive) {
        await service.dispose();
        return;
      }
      setHost(service);
      const loaded = await service.launch(controller.signal);
      if (alive) {
        setSelected(loaded);
        setStatus(
          loaded
            ? "Remote scripts executed; health pending"
            : "No verified offline release",
        );
        if(loaded){await service.commitNativeHealth();if(alive)setStatus("Native module/resource health committed");await service.flushHealthReports().catch(()=>{});}
      }
    })().catch(
      () =>
        alive &&
        setStatus(
          "Release refused; native recovery or trusted configuration required",
        ),
    );
    return () => {
      alive = false;
      controller.abort();
      void service?.dispose().catch(() => {});
    };
  }, []);
  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: "#ffffff" }}>
    <View testID="foundation-harmony-root" style={{ flex: 1, minHeight: 0, padding: 20, gap: 8 }}>
      <Text style={{ fontSize: 24, color: "#102030" }}>Foundation Harmony</Text>
      <Text>RNOH 0.84.4 · RN 0.84.1</Text>
      <Text>{status}</Text>
      <ScrollView testID="foundation-main-content" style={{ flex: 1, minHeight: 0 }} contentContainerStyle={{ gap: 12 }}>
      <ResourceSample label="single-bundle" />
      {layout.modules.map((module) => {
        const loaded = selected ? releaseModule(module.moduleId) : null;
        const resources=moduleResources[module.moduleId];
        // Fixed trusted native slots exist before launch. A fragment-returning
        // module receives one real root; JS onReady is never health authority.
        return <View key={module.moduleId} nativeID={`foundation-release-slot-${module.moduleId}`} collapsable={false}>
          {loaded ? <View nativeID={`foundation-release-root-${module.moduleId}`} collapsable={false}>
            <loaded.Component resources={resources} />
          </View> : null}
        </View>;
      })}
      {selected ? (
        <Button
          title="Exit release and replace realm"
          onPress={() =>
            host.retire("exit").catch(() => setStatus("Exit recovery required"))
          }
        />
      ) : null}
      </ScrollView>
      <NativeDiagnostics />
    </View>
    </SafeAreaView>
  );
}
AppRegistry.registerComponent("FoundationHarmony", () => ReleaseRoot);
