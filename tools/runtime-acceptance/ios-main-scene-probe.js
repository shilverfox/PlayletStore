import React from "react";
import {
  AppRegistry,
  NativeModules,
  NativeEventEmitter,
  Linking,
  AppState,
  View,
  Text,
  Button,
} from "react-native";

const realm = "scene-probe-" + Math.random().toString(16).slice(2);
const records = [];
let writes = Promise.resolve();
const record = (event, value) => {
  records.push({ event, realm, value, timestamp: Date.now() });
  console.warn(
    "FOUNDATION_MAIN_SCENE_PROBE " +
      JSON.stringify(records[records.length - 1]),
  );
  // Test-only evidence through the existing controlled Files API. Release RN
  // builds can suppress console output, so do not infer missing events from logs.
  const text = JSON.stringify(records);
  writes = writes
    .then(() =>
      NativeModules.FoundationFiles.writeTextAtomic(
        "staging/scene-probe/" + realm + ".json",
        text,
      ),
    )
    .catch((error) =>
      console.warn("SCENE_PROBE_EVIDENCE_WRITE_FAILED", error.code),
    );
};

function Probe(props) {
  const [status, setStatus] = React.useState("Scene probe starting");
  const [boot, setBoot] = React.useState();
  React.useEffect(() => {
    let alive = true;
    record("mount", {});
    const lifecycle = new NativeEventEmitter(
      NativeModules.FoundationLifecycle,
    ).addListener("FoundationLifecycle", (value) =>
      record("native-lifecycle", value),
    );
    const linking = Linking.addEventListener("url", (value) =>
      record("warm-url", value),
    );
    const appState = AppState.addEventListener("change", (value) =>
      record("rn-app-state", value),
    );
    const initialURL = Linking.getInitialURL().then((value) => {
      record("cold-url", value);
      return value;
    });
    NativeModules.FoundationLifecycle.getSnapshot({ protocolVersion: 1 }).then(
      (value) => record("native-lifecycle-initial", value),
    );
    Promise.all([
      NativeModules.FoundationBoot.getState(),
      NativeModules.FoundationAppInfo.getInfo({ protocolVersion: 1 }),
      initialURL,
    ])
      .then(async ([state, info, url]) => {
        record("ready", { boot: state, info });
        if (alive) {
          setBoot(state);
          setStatus(
            "Scene RN ready: " +
              info.installationId +
              "\nBoot: " +
              state.bootId,
          );
        }
        // A successfully mounted test host acknowledges native host readiness only.
        // This is not a business/release health acknowledgement and touches no Session.
        if (
          props.foundationInternalNativeHost === true &&
          url?.includes("scene-probe-unhealthy")
        ) {
          record("host-ready-skipped", {
            reason: "Explicit internal acceptance fault scenario",
          });
          setTimeout(() => {
            if (alive) reload();
          }, 1500);
        } else {
          const healthy = await NativeModules.FoundationBoot.markHostReady(
            state.bootId,
          );
          record("host-ready", healthy);
        }
      })
      .catch((error) => {
        record("error", { code: error.code, message: error.message });
        if (alive) setStatus("Probe error: " + error.code);
      });
    return () => {
      alive = false;
      lifecycle.remove();
      linking.remove();
      appState.remove();
      record("unmount", {});
    };
  }, []);
  function reload() {
    const id = "scene-" + Date.now();
    NativeModules.FoundationDebug.reload({
      protocolVersion: 1,
      requestId: id,
      moduleId: "scene",
      sessionId: "scene",
    }).then(
      (value) => record("reload-accepted", value),
      (error) => record("reload-error", { code: error.code }),
    );
  }
  return React.createElement(
    View,
    {
      style: {
        flex: 1,
        padding: 40,
        justifyContent: "center",
        backgroundColor: "white",
      },
    },
    React.createElement(
      Text,
      { testID: "scene-probe-status", style: { fontSize: 20, color: "black" } },
      status,
    ),
    React.createElement(
      Text,
      { style: { fontSize: 14, color: "black" } },
      realm,
    ),
    React.createElement(Button, {
      title: "Internal native prepared reload",
      testID: "scene-probe-reload",
      onPress: reload,
      disabled: !boot,
    }),
  );
}
AppRegistry.registerComponent("Boilerplate", () => Probe);
