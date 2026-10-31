import React from "react";
import { View } from "react-native";
import layout from "./metro-layout.json";
import { releaseModule } from "./ReleaseModuleRegistry";
/** Fixed native-owned slots exist before any remote evaluation. The module
 * gets one concrete root; no JS ready/load callback produces native health. */
export function ReleaseModuleSlots({ selected, resources }) {
  return layout.modules.map((module) => {
    const loaded = selected ? releaseModule(module.moduleId) : null;
    return (
      <View
        key={module.moduleId}
        nativeID={`foundation-release-slot-${module.moduleId}`}
        collapsable={false}
      >
        {loaded ? (
          <View
            nativeID={`foundation-release-root-${module.moduleId}`}
            collapsable={false}
          >
            <loaded.Component resources={resources[module.moduleId]} />
          </View>
        ) : null}
      </View>
    );
  });
}
