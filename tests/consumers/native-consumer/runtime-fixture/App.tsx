import React, { useEffect, useState } from "react";
import {
  NativeEventEmitter,
  NativeModules,
  ScrollView,
  Text,
  Platform,
} from "react-native";
import {
  ConnectivityObserver,
  type Observation,
} from "@foundation/connectivity";
import { runScenarios } from "./scenarios";
import metadata from "./fixture-metadata.json";

export default function App() {
  const [state, setState] = useState<Observation>();
  const [result, setResult] =
    useState<Awaited<ReturnType<typeof runScenarios>>>();
  const [error, setError] = useState("");
  const hermes = !!(globalThis as { HermesInternal?: unknown }).HermesInternal;
  useEffect(() => {
    const native = NativeModules.FoundationConnectivity;
    if (!native) {
      setError("Native module missing");
      return;
    }
    const observer = new ConnectivityObserver(
      native,
      new NativeEventEmitter(native),
    );
    const off = observer.subscribe(setState);
    observer.start().catch((reason) => setError(String(reason)));
    runScenarios().then(setResult, (reason) => setError(String(reason)));
    return () => {
      off();
      observer.dispose();
    };
  }, []);
  const native = state?.kind === "state" ? state.state : undefined;
  const pass = hermes && !!native && !!result && !error;
  return (
    <ScrollView contentContainerStyle={{ padding: 22, paddingTop: 62 }}>
      <Text style={{ fontSize: 23 }}>
        {pass ? "PATCH RUNTIME PASS" : "PATCH RUNTIME PENDING"}
      </Text>
      <Text>
        {Platform.OS} / Hermes={String(hermes)}
      </Text>
      <Text>Installed package {metadata.version}</Text>
      <Text>dist sha256 {metadata.distSha256}</Text>
      <Text>
        Native: {native?.connection} / {native?.type}; seq={native?.sequence}
      </Text>
      <Text>realm={native?.realmId}</Text>
      {result && (
        <>
          <Text>
            FIFO PASS: A={JSON.stringify(result.fifo.first)} B=
            {JSON.stringify(result.fifo.second)}
          </Text>
          <Text>
            FIFO remove={result.fifo.removed} listeners={result.fifo.listeners}
          </Text>
          <Text>
            Dispose PASS: A={JSON.stringify(result.dispose.first)} B=
            {JSON.stringify(result.dispose.second)}
          </Text>
          <Text>
            terminal={result.dispose.reason} rejected=
            {String(result.dispose.rejected)} remove={result.dispose.removed}{" "}
            listeners={result.dispose.listeners}
          </Text>
          <Text>
            Unsubscribe PASS: cancelled={result.unsubscribe.cancelled}{" "}
            surviving={JSON.stringify(result.unsubscribe.surviving)}
          </Text>
          <Text>
            Unsubscribe remove={result.unsubscribe.removed} listeners=
            {result.unsubscribe.listeners}
          </Text>
        </>
      )}
      <Text>{error}</Text>
      <Text>JS adapter patch only; native binary unchanged.</Text>
    </ScrollView>
  );
}
