import React from "react";
import { Text, View } from "react-native";
export const foundationModuleIdentity = "demo_a:v1";
export default function DemoA({ onFoundationReady }: { onFoundationReady?: (identity: string) => void }) {
  React.useEffect(() => { onFoundationReady?.(foundationModuleIdentity); }, [onFoundationReady]);
  return (
    <View accessibilityLabel="module-a">
      <Text>Module A · independent bundle · v1</Text>
    </View>
  );
}
