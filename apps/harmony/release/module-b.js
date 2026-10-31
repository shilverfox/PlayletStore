import React from "react";
import { Text } from "react-native";
import {
  registerReleaseModule,
  LocalModuleResourceSample,
} from "./ReleaseModuleRegistry";
import { moduleAIdentity } from "./module-a";
function ModuleB({ resources }) {
  return (
    <>
      <Text>module-b:v1 · dependency {moduleAIdentity}</Text>
      <LocalModuleResourceSample label="module-b:v1" resources={resources} />
    </>
  );
}
registerReleaseModule("module-b", "v1", ModuleB);
