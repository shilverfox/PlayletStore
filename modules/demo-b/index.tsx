import React from "react";
import { Text, View } from "react-native";
export const foundationModuleIdentity = "demo_b:v1";
export default function DemoB({ onFoundationReady }: { onFoundationReady?: (identity: string) => void }) {
  React.useEffect(() => { onFoundationReady?.(foundationModuleIdentity); }, [onFoundationReady]);
  return (
    <View accessibilityLabel="module-b">
      <Text>Module B · independent bundle · v1</Text>
    </View>
  );
}
