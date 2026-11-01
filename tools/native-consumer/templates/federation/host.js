import "./bootstrap";
import React from "react";
import { AppRegistry, Button, Text, View } from "react-native";
import { ModuleScope, ScopeError } from "@foundation/core";
import { loadRemote } from "@module-federation/enhanced/runtime";
import App from "../App";
import declaration from "./modules.json";

function FederationConsumer() {
  const [status, setStatus] = React.useState(
    "Local remote has not been loaded",
  );
  async function load() {
    let scope;
    try {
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
      scope = remote.createScope({
        moduleId: declaration.remote.name,
        sessionId: "thin-shell-example",
      });
      if (!(scope instanceof ModuleScope))
        throw Error("Remote scope constructor mismatch");
      setStatus("Local remote loaded: public Core constructors are shared");
    } catch (error) {
      setStatus(String(error?.message ?? error));
    } finally {
      scope?.dispose();
    }
  }
  return React.createElement(
    View,
    { style: { flex: 1 } },
    React.createElement(View, { style: { flex: 1 } }, React.createElement(App)),
    React.createElement(
      View,
      { style: { padding: 20 } },
      React.createElement(Button, {
        title: "Load local remote",
        onPress: load,
      }),
      React.createElement(Text, null, status),
    ),
  );
}
AppRegistry.registerComponent("__APP_NAME__", () => FederationConsumer);
