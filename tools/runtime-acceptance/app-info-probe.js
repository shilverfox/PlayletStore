import React, { useEffect, useState } from "react";
import {
  AppRegistry,
  Button,
  DevSettings,
  NativeModules,
  ScrollView,
  Text,
  View,
} from "react-native";

/** Test-only shared UI. The real component name is supplied by each native consumer. */
export function registerAppInfoProbe({ componentName, runId }) {
  if (!componentName || !runId)
    throw new Error("Explicit probe componentName/runId required");
  const realm = `${Date.now()}-${Math.random().toString(16).slice(2)}`;
  let sequence = 0;
  function emit(event) {
    const record = {
      runId,
      realm,
      sequence: ++sequence,
      hermes: !!global.HermesInternal,
      ...event,
    };
    console.info(`APPINFO_RUNTIME ${JSON.stringify(record)}`);
    return record;
  }
  function Probe() {
    const [record, setRecord] = useState(null);
    const [info, setInfo] = useState(null);
    async function read(missing = false) {
      const binding = missing
        ? NativeModules.FoundationAppInfoMissingForRuntimeProbe
        : NativeModules.FoundationAppInfo;
      if (!binding || typeof binding.getInfo !== "function") {
        setRecord(
          emit({
            type: "bridge-missing",
            code: "E_BRIDGE_UNAVAILABLE",
            controlledMissingLookup: missing,
            actualAppInfoPresent:
              typeof NativeModules.FoundationAppInfo?.getInfo === "function",
          }),
        );
        return;
      }
      try {
        const value = await binding.getInfo({ protocolVersion: 1 });
        setInfo(value);
        setRecord(emit({ type: "native-info", info: value }));
      } catch (error) {
        setRecord(
          emit({
            type: "native-error",
            code: String(error?.code),
            message: String(error?.message),
          }),
        );
      }
    }
    useEffect(() => {
      read();
    }, []);
    return (
      <ScrollView
        contentContainerStyle={{
          padding: 20,
          paddingTop: 48,
          gap: 10,
          backgroundColor: "#fff",
        }}
      >
        <Text style={{ fontSize: 22, fontWeight: "bold", color: "#111" }}>
          AppInfo runtime probe
        </Text>
        <Text style={{ color: "#222" }}>
          Hermes: {String(!!global.HermesInternal)}
        </Text>
        <Text style={{ color: "#222" }}>Realm: {realm}</Text>
        <Text
          style={{
            fontWeight: "bold",
            color: record?.type === "native-info" ? "#126b35" : "#a51d28",
          }}
        >
          Status: {record?.type ?? "loading"} {record?.code ?? ""}
        </Text>
        {info && (
          <View style={{ gap: 6 }}>
            <Text style={{ color: "#111" }}>appId: {info.appId}</Text>
            <Text style={{ color: "#111" }}>
              version: {info.hostVersion} / build: {info.buildId}
            </Text>
            <Text style={{ color: "#111" }}>
              installationId: {info.installationId}
            </Text>
            <Text style={{ color: "#111" }}>
              screen: {JSON.stringify(info.screen)}
            </Text>
            <Text style={{ color: "#111" }}>
              platform: {info.platform} / API: {info.apiVersion}
            </Text>
          </View>
        )}
        {record?.message && (
          <Text style={{ color: "#a51d28" }}>{record.message}</Text>
        )}
        <Button title="Read native AppInfo" onPress={() => read()} />
        <Button title="Missing bridge lookup" onPress={() => read(true)} />
        <Button
          title="Reload JS realm"
          onPress={() => {
            emit({ type: "reload-request" });
            DevSettings.reload();
          }}
        />
        <Text style={{ fontSize: 11, color: "#555" }}>
          Test-only probe. The missing lookup tests the JS guard on an
          unregistered module name; FoundationAppInfo remains installed.
        </Text>
      </ScrollView>
    );
  }
  AppRegistry.registerComponent(componentName, () => Probe);
}
