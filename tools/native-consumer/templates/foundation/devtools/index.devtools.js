import "./federation/bootstrap";
import React from "react";
import {
  AppRegistry,
  Button,
  NativeModules,
  Text,
  TextInput,
  View,
} from "react-native";
import { ScriptManager } from "@callstack/repack/client";
import {
  loadRemote,
  registerPlugins,
  registerRemotes,
} from "@module-federation/enhanced/runtime";
import { createDevtoolsController } from "@foundation/native-debug/devtools";
import App from "./App";

const publicErrorCodes = new Set([
  "trusted-origins-required",
  "invalid-trusted-origin",
  "invalid-url",
  "untrusted-origin",
  "cancelled",
  "redirect-rejected",
  "debug-disabled",
  "debug-session-failed",
  "invalid-link",
  "invalid-session",
  "session-identity-conflict",
  "reload-required",
  "dev-server-not-supported",
  "module-route-mismatch",
  "invalid-debug-namespace",
  "session-expired",
  "debug-cleanup-failed",
  "session-rejected",
  "render-failed",
]);

class RemoteBoundary extends React.Component {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidCatch() {
    this.props.fail();
  }
  render() {
    return this.state.failed
      ? React.createElement(Text, null, "Module failed")
      : this.props.children;
  }
}
function DebugApp() {
  const [host, setHost] = React.useState(null);
  const [snapshot, setSnapshot] = React.useState({ status: "initializing" });
  const [link, setLink] = React.useState("");
  const [error, setError] = React.useState("");
  const controller = React.useRef(null);
  const onResourceHost = React.useCallback((value) => setHost(value), []);
  React.useEffect(() => {
    if (!host) return;
    let alive = true,
      creating = false,
      active,
      unsubscribe;
    const refresh = async () => {
      if (!alive || creating || active || host.snapshot().status !== "ready")
        return;
      creating = true;
      try {
        const value = await createDevtoolsController({
          native: NativeModules.FoundationDebug,
          network: NativeModules.FoundationNetwork,
          security: NativeModules.FoundationSecurity,
          files: NativeModules.FoundationFiles,
          resources: host.resources(),
          scriptManager: ScriptManager.shared,
          federation: { registerPlugins, registerRemotes },
          loadRemote,
        });
        if (!alive) {
          await value.dispose();
          return;
        }
        active = value;
        controller.current = value;
        const publish = () => {
          if (alive) {
            const next = value.snapshot();
            setSnapshot(next);
            if (next.status === "disposed") {
              active = undefined;
              controller.current = null;
            }
          }
        };
        unsubscribe = value.subscribe(publish);
        publish();
      } catch {
        if (alive)
          setError(
            "Debug unavailable: check reviewed native policy and runtime",
          );
      } finally {
        creating = false;
      }
    };
    const remove = host.subscribe(() => {
      if (host.snapshot().status === "ready") void refresh();
      else setSnapshot({ status: "blocked" });
    });
    void refresh();
    return () => {
      alive = false;
      remove();
      unsubscribe?.();
      controller.current = null;
      void active?.dispose().catch(() => {});
    };
  }, [host]);
  const run = (work) => {
    setError("");
    void work().catch(() =>
      setError(
        "Debug rejected; check signed session, expiry, or restart requirement",
      ),
    );
  };
  const Remote = snapshot.component;
  const publicErrorCode = publicErrorCodes.has(snapshot.errorCode)
    ? snapshot.errorCode
    : snapshot.errorCode
      ? "debug-session-failed"
      : "";
  return React.createElement(
    View,
    { style: { flex: 1 } },
    React.createElement(
      View,
      { style: { flex: 1 } },
      React.createElement(App, { onResourceHost }),
    ),
    Remote && controller.current?.canRender()
      ? React.createElement(
          RemoteBoundary,
          {
            key: snapshot.expectedIdentity,
            fail: () => controller.current?.fail(),
          },
          React.createElement(Remote, {
            onFoundationReady: (identity) =>
              controller.current?.ready(identity),
          }),
        )
      : null,
    React.createElement(
      View,
      { style: { padding: 16, gap: 8 } },
      React.createElement(
        Text,
        null,
        `Debug: ${snapshot.status}${publicErrorCode ? ` · ${publicErrorCode}` : ""} ${error}`,
      ),
      React.createElement(TextInput, {
        value: link,
        onChangeText: setLink,
        autoCapitalize: "none",
        placeholder: "Paste signed debug session QR link",
      }),
      React.createElement(Button, {
        title: "Scan module QR",
        disabled: !controller.current,
        onPress: () => run(() => controller.current.scan()),
      }),
      React.createElement(Button, {
        title: "Run signed module",
        disabled: !controller.current || !link,
        onPress: () => run(() => controller.current.open(link)),
      }),
      React.createElement(Button, {
        title: "Exit and reload",
        disabled: !controller.current,
        onPress: () => run(() => controller.current.close()),
      }),
    ),
  );
}
AppRegistry.registerComponent("__APP_NAME__", () => DebugApp);
