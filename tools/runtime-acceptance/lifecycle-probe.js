// Test-only entry, bundled from an independently installed consumer workspace.
// OS lifecycle events are never synthesized. A loopback control/record channel
// drives coordinator disposal, independently of the native event subscription.
import React, { useEffect, useState } from "react";
import {
  AppRegistry,
  NativeEventEmitter,
  NativeModules,
  ScrollView,
  Text,
} from "react-native";
import { LifecycleCoordinator } from "@foundation/lifecycle";

const configuration = globalThis.__FOUNDATION_LIFECYCLE_PROBE__;
if (
  !configuration?.componentName ||
  !/^http:\/\/(127\.0\.0\.1|localhost):\d+$/.test(configuration.endpoint)
) {
  throw Error("Explicit local lifecycle probe configuration required");
}
const endpoint = configuration.endpoint;
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
function App() {
  const [display, setDisplay] = useState({ stage: "starting" });
  useEffect(() => {
    let phase = "starting",
      ordinal = 0,
      rawCount = 0,
      sdkCount = 0,
      rawAfterDispose = 0,
      sdkAfterDispose = 0;
    let backgroundReleases = 0,
      explicitReleases = 0,
      coordinatorRemoves = 0,
      rawRemoves = 0;
    let lastAction = "",
      stopped = false,
      chain = Promise.resolve(),
      backgroundScope,
      explicitScope,
      coordinator,
      raw;
    function record(kind, value = {}) {
      const row = {
        session: configuration.session,
        ordinal: ++ordinal,
        kind,
        phase,
        value,
        counts: {
          rawCount,
          sdkCount,
          rawAfterDispose,
          sdkAfterDispose,
          backgroundReleases,
          explicitReleases,
          coordinatorRemoves,
          rawRemoves,
        },
        timestamp: Date.now(),
      };
      setDisplay(row);
      chain = chain
        .then(async () => {
          const response = await fetch(endpoint + "/records", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(row),
          });
          if (!response.ok) throw Error("record-http-" + response.status);
        })
        .catch((error) =>
          setDisplay({ stage: "record-error", error: String(error), row }),
        );
    }
    async function start() {
      const native = NativeModules.FoundationLifecycle;
      if (!native?.getSnapshot)
        throw Error("FoundationLifecycle bridge missing");
      const events = new NativeEventEmitter(native);
      raw = events.addListener("FoundationLifecycle", (value) => {
        rawCount++;
        if (phase === "disposed") rawAfterDispose++;
        record("raw-native", value);
      });
      coordinator = new LifecycleCoordinator(native, {
        addListener(name, listener) {
          const subscription = events.addListener(name, listener);
          let removed = false;
          return {
            remove() {
              if (removed) return;
              removed = true;
              coordinatorRemoves++;
              subscription.remove();
              record("sdk-native-remove");
            },
          };
        },
      });
      coordinator.subscribe((value) => {
        sdkCount++;
        if (phase === "disposed") sdkAfterDispose++;
        record("sdk-observation", value);
      });
      await coordinator.start();
      const deadline = Date.now() + 15000;
      while (coordinator.current?.appState !== "foreground") {
        if (Date.now() > deadline)
          throw Error("No actual foreground state before scope setup");
        await pause(50);
      }
      backgroundScope = coordinator.createScope(
        { moduleId: "runtime-lifecycle", sessionId: "background" },
        "background",
      );
      backgroundScope.register(
        () => {
          backgroundReleases++;
          record("background-resource-release");
        },
        { background: true },
      );
      explicitScope = coordinator.createScope(
        { moduleId: "runtime-lifecycle", sessionId: "explicit" },
        "explicit",
      );
      explicitScope.register(() => {
        explicitReleases++;
        record("explicit-resource-release");
      });
      phase = "ready";
      record("ready", {
        hermes: !!globalThis.HermesInternal,
        snapshot: await native.getSnapshot({ protocolVersion: 1 }),
        sdkCurrent: coordinator.current,
      });
      while (!stopped) {
        const response = await fetch(endpoint + "/control");
        if (!response.ok) throw Error("control-http-" + response.status);
        const { action } = await response.json();
        if (action !== lastAction) {
          lastAction = action;
          if (action === "checkpoint")
            record("checkpoint", {
              snapshot: await native.getSnapshot({ protocolVersion: 1 }),
              sdkCurrent: coordinator.current,
            });
          if (action === "dispose") {
            phase = "disposing";
            backgroundScope.dispose();
            explicitScope.dispose();
            coordinator.dispose();
            backgroundScope.dispose();
            explicitScope.dispose();
            coordinator.dispose();
            phase = "disposed";
            record("disposed", {
              snapshot: await native.getSnapshot({ protocolVersion: 1 }),
            });
          }
          if (action === "stop") {
            stopped = true;
            raw.remove();
            rawRemoves++;
            record("stopped", {
              snapshot: await native.getSnapshot({ protocolVersion: 1 }),
            });
          }
        }
        await pause(300);
      }
    }
    start().catch((error) => record("probe-error", { error: String(error) }));
    return () => {
      stopped = true;
      coordinator?.dispose();
      raw?.remove();
    };
  }, []);
  return (
    <ScrollView contentContainerStyle={{ padding: 24, paddingTop: 70 }}>
      <Text style={{ fontSize: 22 }}>Native Lifecycle runtime probe</Text>
      <Text selectable style={{ fontSize: 13 }}>
        {JSON.stringify(display, null, 2)}
      </Text>
    </ScrollView>
  );
}
AppRegistry.registerComponent(configuration.componentName, () => App);
