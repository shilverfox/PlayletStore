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

const diagnosticPhases = new Set([
  "session-prepare",
  "session-fetch",
  "session-validate",
  "cleanup",
  "module-register",
  "artifact-fetch",
  "artifact-validate",
  "install",
  "prepare",
  "execute",
  "confirm",
]);
const diagnosticCauses = new Set([
  "scope-timeout",
  "scope-cancelled",
  "scope-disposed",
  "network-cancelled",
  "network-timeout",
  "network-tls",
  "network-connection",
  "network-http",
  "network-parse",
  "network-auth",
  "network-invalid-request",
  "network-v3-busy",
  "network-v3-cancellation-backlog",
  "network-v3-cancelled",
  "network-v3-capability-timeout",
  "network-v3-control-session-forbidden",
  "network-v3-credential-mode",
  "network-v3-digest",
  "network-v3-disposed",
  "network-v3-download-reply",
  "network-v3-headers",
  "network-v3-limits",
  "network-v3-multipart",
  "network-v3-native",
  "network-v3-owner-session",
  "network-v3-picker-options",
  "network-v3-picker-reply",
  "network-v3-response",
  "network-v3-scope",
  "network-v3-stale-delivery",
  "network-v3-stale-runtime",
  "network-v3-transfer-handle",
  "network-v3-transfer-size",
  "network-v3-unavailable",
  "network-v3-unicode",
  "network-v3-upload-reply",
  "network-v3-url",
  "E_DEBUG_CALLER_REALM",
  "E_DEBUG_CONFIGURATION",
  "E_DEBUG_MODULE_IDENTITY",
  "E_DEBUG_MODULE_UNDECLARED",
  "E_DEBUG_NAMESPACE",
  "E_DEBUG_NO_EXECUTION",
  "E_DEBUG_NO_LAUNCH",
  "E_DEBUG_ORIGIN",
  "E_DEBUG_RECEIPT",
  "E_DEBUG_RENDER_FAILED",
  "E_DEBUG_RESPONSE",
  "E_DEBUG_SCRIPT_OWNER",
  "E_DEBUG_SESSION",
  "E_DEBUG_TRANSFER_OWNER",
  "E_DEBUG_TRANSFER_RECEIPT",
  "E_DEBUG_UNREGISTERED_FETCH",
  "E_DEBUG_V3_REQUIRED",
  "E_DEBUG_UNAVAILABLE",
  "E_NATIVE",
  "E_SESSION_UNAVAILABLE",
  "E_STALE_FENCE",
  "E_IDENTITY_RETIRED",
  "E_RESOURCE_RETIRED",
  "E_CANCELLED",
  "E_DISPOSED",
  "E_INVALID_REQUEST",
  "E_BUSY",
  "E_DUPLICATE",
  "E_NOT_INTERNAL",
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
  const diagnostic = [
    diagnosticPhases.has(snapshot.phase) ? snapshot.phase : "",
    diagnosticCauses.has(snapshot.causeCode) ? snapshot.causeCode : "",
  ]
    .filter(Boolean)
    .join(" / ");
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
        `Debug: ${snapshot.status}${publicErrorCode ? ` · ${publicErrorCode}` : ""}${diagnostic ? ` · ${diagnostic}` : ""} ${error}`,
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
