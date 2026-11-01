import "./bootstrap";
import React from "react";
import { AppRegistry, Button, Text, View } from "react-native";
import { ModuleScope, ScopeError } from "@foundation/core";
import App from "../App";
import declaration from "./modules.json";

function FoundationFederationConsumer() {
  const readiness = React.useRef(false);
  const mounted = React.useRef(true);
  const loading = React.useRef(false);
  const [ready, setReady] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [status, setStatus] = React.useState(
    "Waiting for native Boot and Session",
  );
  const onReady = React.useCallback(() => {
    readiness.current = true;
    setReady(true);
    setStatus("Native Boot and Session are ready; remote has not been loaded");
  }, []);
  const onUnavailable = React.useCallback(() => {
    readiness.current = false;
    setReady(false);
  }, []);
  React.useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      readiness.current = false;
    };
  }, []);
  async function load() {
    if (!readiness.current || loading.current) return;
    loading.current = true;
    setBusy(true);
    let scope;
    try {
      // Do not initialize the remote loader until actual native attach succeeded.
      const { loadRemote } =
        await import("@module-federation/enhanced/runtime");
      if (!mounted.current || !readiness.current) return;
      const remote = await loadRemote(
        `${declaration.remote.name}/${declaration.remote.expose.slice(2)}`,
      );
      if (
        !remote ||
        remote.foundationModuleIdentity !== declaration.remote.identity ||
        remote.ModuleScope !== ModuleScope ||
        remote.ScopeError !== ScopeError
      )
        throw Error(
          "Remote is unavailable or its public Core identity does not match",
        );
      if (!mounted.current || !readiness.current) return;
      scope = remote.createScope({
        moduleId: declaration.remote.name,
        sessionId: "foundation-base-example",
      });
      if (!(scope instanceof ModuleScope))
        throw Error("Remote scope constructor mismatch");
      setStatus(
        "Local remote loaded after native attach: public Core constructors are shared",
      );
    } catch (error) {
      if (mounted.current) setStatus(String(error?.message ?? error));
    } finally {
      scope?.dispose();
      loading.current = false;
      if (mounted.current) setBusy(false);
    }
  }
  return React.createElement(
    View,
    { style: { flex: 1 } },
    React.createElement(
      View,
      { style: { flex: 1 } },
      React.createElement(App, { onReady, onUnavailable }),
    ),
    React.createElement(
      View,
      { style: { padding: 20 } },
      React.createElement(Button, {
        title: "Load local remote",
        disabled: !ready || busy,
        onPress: load,
      }),
      React.createElement(Text, null, status),
    ),
  );
}
AppRegistry.registerComponent(
  "__APP_NAME__",
  () => FoundationFederationConsumer,
);
