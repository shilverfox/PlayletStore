// Acceptance fixture: use the identical built bundle with both native binaries.
// The only Foundation bridge invoked here is FoundationAppInfo.getInfo.
import React from "react";
import { AppRegistry, NativeModules, Text, View } from "react-native";

function Probe() {
  const [text, setText] = React.useState("AppInfo probe starting");
  React.useEffect(() => {
    let sequence = 0;
    const timer = setInterval(async () => {
      const id = ++sequence;
      const start = Date.now();
      let timeout;
      try {
        const result = await Promise.race([
          NativeModules.FoundationAppInfo.getInfo({ protocolVersion: 1 }),
          new Promise((_, reject) => {
            timeout = setTimeout(() => reject({ code: "PROBE_TIMEOUT" }), 1500);
          }),
        ]);
        const record = {
          sequence: id,
          status: "resolved",
          elapsedMs: Date.now() - start,
          installationId: result.installationId,
          appId: result.appId,
        };
        const line = "FOUNDATION_APP_INFO_PROBE " + JSON.stringify(record);
        console.warn(line);
        setText(line);
      } catch (error) {
        const record = {
          sequence: id,
          status: "rejected",
          code: error.code || "UNKNOWN",
          elapsedMs: Date.now() - start,
        };
        const line = "FOUNDATION_APP_INFO_PROBE " + JSON.stringify(record);
        console.warn(line);
        setText(line);
      } finally {
        clearTimeout(timeout);
      }
    }, 2000);
    return () => clearInterval(timer);
  }, []);
  return React.createElement(
    View,
    {
      style: {
        flex: 1,
        padding: 32,
        justifyContent: "center",
        backgroundColor: "white",
      },
    },
    React.createElement(
      Text,
      {
        testID: "app-info-native-upgrade-probe",
        style: { fontSize: 20, color: "black" },
      },
      text,
    ),
  );
}
AppRegistry.registerComponent("Boilerplate", () => Probe);
