import React from "react";
import { Text } from "react-native";
import {
  registerReleaseModule,
  LocalModuleResourceSample,
} from "./ReleaseModuleRegistry";
export const moduleAIdentity = "module-a:v1";
function ModuleA({ resources }) {
  return (
    <>
      <Text>{moduleAIdentity}</Text>
      <LocalModuleResourceSample
        label={moduleAIdentity}
        resources={resources}
      />
    </>
  );
}
registerReleaseModule("module-a", "v1", ModuleA);
