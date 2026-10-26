// Test-only RN UI. Outside every package publication allowlist.
import React, { useEffect, useRef, useState } from "react";
import {
  AppRegistry,
  AppState,
  Button,
  NativeModules,
  Platform,
  ScrollView,
  Text,
  View,
} from "react-native";
import { PermissionProvider } from "@foundation/permissions";

export function registerPermissionsProbe({ componentName, runId }) {
  if (
    !/^[A-Za-z][A-Za-z0-9_]{0,63}$/.test(componentName) ||
    !/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(runId)
  ) {
    throw Error("Invalid test component or run identifier");
  }
  function PermissionsProbe() {
    const [events, setEvents] = useState([]);
    const mounted = useRef(false);
    const serial = useRef(0);
    const operation = useRef(0);
    const active = useRef(null);
    const provider = useRef(null);
    const binding = useRef(null);
    const realm = useRef(
      `realm-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
    );
    const report = (kind, details = {}) => {
      const event = {
        protocolVersion: 1,
        runId,
        realmId: realm.current,
        sequence: ++serial.current,
        at: Date.now(),
        platform: Platform.OS,
        appState: AppState.currentState,
        hermes: !!globalThis.HermesInternal,
        kind,
        ...details,
      };
      console.log("PERMISSIONS_RUNTIME " + JSON.stringify(event));
      if (mounted.current)
        setEvents((previous) => [...previous.slice(-7), event]);
      return event;
    };
    const errorMessage = (error) =>
      String(error?.code || error?.message || error).slice(0, 1000);
    const owner = () => ({
      requestId: `request-${++operation.current}`,
      moduleId: "permissions-runtime",
      sessionId: runId,
    });
    const replaceProvider = () => {
      provider.current?.dispose();
      active.current = null;
      provider.current = binding.current
        ? new PermissionProvider(binding.current)
        : null;
      report("provider-created", { available: !!provider.current });
    };
    useEffect(() => {
      mounted.current = true;
      const native = NativeModules.FoundationPermissions;
      const methods = Object.fromEntries(
        ["getStatus", "request", "cancel", "openSettings"].map((name) => [
          name,
          typeof native?.[name] === "function",
        ]),
      );
      binding.current = Object.values(methods).every(Boolean) ? native : null;
      report("mounted", { nativeMethods: methods });
      replaceProvider();
      const subscription = AppState.addEventListener("change", (state) =>
        report("app-state", { state }),
      );
      return () => {
        report("unmounting");
        mounted.current = false;
        provider.current?.dispose();
        subscription.remove();
      };
    }, []);
    const perform = async (action, immediateCancel = false) => {
      const client = provider.current;
      const input = owner();
      if (!client) {
        report("error", {
          action,
          owner: input,
          error: "E_MISSING_NATIVE_BRIDGE",
        });
        return;
      }
      // A rejected overlapping operation must not replace the cancellable owner.
      if (!active.current) active.current = input;
      report("begin", { action, owner: input });
      try {
        const pending =
          action === "status"
            ? client.getStatus(input)
            : action === "settings"
              ? client.openSettings(input)
              : client.request({
                  ...input,
                  protocolVersion: 1,
                  permission: "camera",
                  scene: "qr-scan",
                });
        if (immediateCancel) {
          // Attach rejection before cancelling the logical wait.
          const settled = Promise.resolve(pending).then(
            (value) => ({ value }),
            (error) => ({ error: errorMessage(error) }),
          );
          const cancelled = await client.cancel(input);
          report("immediate-cancel", { owner: input, cancelled });
          const result = await settled;
          report("end", { action, owner: input, ...result });
        } else {
          report("end", { action, owner: input, value: await pending });
        }
      } catch (error) {
        report("error", { action, owner: input, error: errorMessage(error) });
      } finally {
        if (active.current === input) active.current = null;
      }
    };
    const cancel = async () => {
      const input = active.current;
      if (!input || !provider.current) {
        report("cancel", { cancelled: false });
        return;
      }
      try {
        const cancelled = await provider.current.cancel(input);
        report("cancel", { owner: input, cancelled });
      } catch (error) {
        report("cancel-error", { error: errorMessage(error) });
      }
    };
    const dispose = () => {
      provider.current?.dispose();
      report("provider-disposed");
    };
    return React.createElement(
      ScrollView,
      { contentContainerStyle: { padding: 20, gap: 8 } },
      React.createElement(
        Text,
        { style: { fontSize: 20, fontWeight: "600" } },
        "Permissions runtime",
      ),
      React.createElement(Text, null, `${Platform.OS} / ${runId}`),
      React.createElement(Text, null, realm.current),
      ...[
        [
          "Read status",
          "status",
          () => {
            void perform("status");
          },
        ],
        [
          "Request camera",
          "request",
          () => {
            void perform("request");
          },
        ],
        [
          "Cancel active",
          "cancel",
          () => {
            void cancel();
          },
        ],
        [
          "Open settings",
          "settings",
          () => {
            void perform("settings");
          },
        ],
        [
          "Request and cancel now",
          "immediate-cancel",
          () => {
            void perform("request", true);
          },
        ],
        ["Dispose provider", "dispose", dispose],
        ["New provider", "new-provider", replaceProvider],
      ].map(([title, id, onPress]) =>
        React.createElement(
          View,
          { key: id },
          React.createElement(Button, {
            title,
            testID: "permissions-" + id,
            onPress,
          }),
        ),
      ),
      React.createElement(
        Text,
        { selectable: true, testID: "permissions-report" },
        events.map((event) => JSON.stringify(event)).join("\n"),
      ),
    );
  }
  AppRegistry.registerComponent(componentName, () => PermissionsProbe);
}
