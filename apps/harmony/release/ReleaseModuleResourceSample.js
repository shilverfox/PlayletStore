import React, { useEffect, useState } from "react";
import { Text, View, requireNativeComponent } from "react-native";
const NativeImage = requireNativeComponent("FoundationReleaseImage");
const NativeText = requireNativeComponent("FoundationReleaseText");
/** Rendering requests only. JS callbacks do not produce or acknowledge health. */
export function ReleaseModuleResourceSample({ resources, label }) {
  const [values, setValues] = useState(null),
    [error, setError] = useState(false);
  useEffect(() => {
    let active = true;
    setValues(null);
    setError(false);
    Promise.all([
      resources.service.resolveImage(resources.imagePath),
      resources.service.registerFont(resources.fontPath),
    ])
      .then(([image, font]) => {
        if (!image.healthToken || !font.healthToken)
          throw Error("native-release-resource-capability");
        if (active) setValues({ image, font });
      })
      .catch(() => {
        if (active) setError(true);
      });
    return () => {
      active = false;
    };
  }, [resources]);
  return (
    <View style={{ padding: 8, gap: 4 }}>
      <Text>{label}</Text>
      {values ? (
        <>
          <NativeText
            key={values.font.healthToken}
            nativeID={"foundation-release-font-" + values.font.healthToken}
            style={{ height: 36, width: 240 }}
          />
          <NativeImage
            nativeID={"foundation-release-image-" + values.image.healthToken}
            key={values.image.healthToken}
            source={[
              { uri: values.image.uri, width: 32, height: 32, scale: 1 },
            ]}
            style={{ width: 32, height: 32 }}
          />
        </>
      ) : (
        <Text>
          {error
            ? "Native release resource rejected"
            : "Loading signed native resources"}
        </Text>
      )}
    </View>
  );
}
