import * as React from "react";
import { useState } from "react";
import {
  Image,
  Text,
  View,
  type ImageStyle,
  type StyleProp,
  type ViewStyle,
} from "react-native";

export type ControlledImagePolicy = "public" | "private";

export type ControlledImageProps = Readonly<{
  uri: string;
  policy: ControlledImagePolicy;
  /** Session epoch or identity key; changing it revokes private image views immediately. */
  epoch?: number | string;
  /** Authorization header value injected only when policy === "private". */
  authToken?: string | null;
  style?: StyleProp<ImageStyle>;
  fallbackStyle?: StyleProp<ViewStyle>;
  fallbackLabel?: string;
  resizeMode?: "cover" | "contain" | "stretch" | "center";
  testID?: string;
}>;

/**
 * Drop-in React Native controlled image component supporting both public and
 * session-bound private images with automatic epoch cache revocation and 404 fallback.
 */
export function ControlledImage({
  uri,
  policy,
  epoch = 0,
  authToken = null,
  style,
  fallbackStyle,
  fallbackLabel = "暂无封面",
  resizeMode = "cover",
  testID,
}: ControlledImageProps) {
  const [failed, setFailed] = useState(false);

  if (policy === "private" && !authToken) {
    return (
      <View
        style={[
          {
            alignItems: "center",
            backgroundColor: "#1B1E28",
            justifyContent: "center",
          },
          fallbackStyle,
        ]}
        testID={testID ? `${testID}-locked` : undefined}
      >
        <Text style={{ color: "#E5C17B", fontSize: 12, fontWeight: "600" }}>
          VIP 鉴权受限
        </Text>
      </View>
    );
  }

  if (failed || !uri) {
    return (
      <View
        style={[
          {
            alignItems: "center",
            backgroundColor: "#E5E7EB",
            justifyContent: "center",
          },
          fallbackStyle,
        ]}
        testID={testID ? `${testID}-fallback` : undefined}
      >
        <Text style={{ color: "#6B7280", fontSize: 12 }}>{fallbackLabel}</Text>
      </View>
    );
  }

  const headers =
    policy === "private" && authToken
      ? {
          Authorization: authToken.startsWith("Bearer ")
            ? authToken
            : `Bearer ${authToken}`,
        }
      : undefined;

  return (
    <Image
      key={`${policy}:${String(epoch)}:${uri}`}
      onError={() => {
        setFailed(true);
      }}
      resizeMode={resizeMode}
      source={{
        uri,
        ...(headers ? { headers } : {}),
        ...(policy === "private" ? { cache: "reload" as const } : {}),
      }}
      style={style}
      testID={testID}
    />
  );
}
