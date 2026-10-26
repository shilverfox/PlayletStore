import React, { useEffect, useState } from "react";
import {
  NativeEventEmitter,
  NativeModules,
  ScrollView,
  Text,
} from "react-native";
import {
  ConnectivityObserver,
  type Observation,
} from "@foundation/connectivity";

export default function App() {
  const [observation, setObservation] = useState<Observation>();
  const [error, setError] = useState<string>();
  useEffect(() => {
    const native = NativeModules.FoundationConnectivity;
    if (!native) {
      setError("FoundationConnectivity native binding is missing");
      return;
    }
    const observer = new ConnectivityObserver(
      native,
      new NativeEventEmitter(native),
    );
    const unsubscribe = observer.subscribe(setObservation);
    observer.start().catch((reason: unknown) => setError(String(reason)));
    return () => {
      unsubscribe();
      observer.dispose();
    };
  }, []);
  return (
    <ScrollView contentContainerStyle={{ padding: 32, paddingTop: 72 }}>
      <Text style={{ fontSize: 24 }}>Connectivity consumer</Text>
      <Text selectable>
        {error ?? JSON.stringify(observation ?? { kind: "starting" }, null, 2)}
      </Text>
      <Text>
        Network state is advisory; this screen does not issue or replay HTTP
        requests.
      </Text>
    </ScrollView>
  );
}
