import type { ImageState } from '../../../../packages/foundation-image/src/index.ts';

import { useState } from 'react';
import { Text, View } from 'react-native';

import { FoundationImage } from '../../../../packages/foundation-image/src/FoundationImage.tsx';
export default function ImageDiagnostics() {
  const [state, setState] = useState<ImageState>('idle');
  return (
    <View style={{ alignItems: 'center', flexDirection: 'row', gap: 12 }}>
      <FoundationImage
        accessibilityLabel="Foundation image probe"
        height={48}
        onState={setState}
        source={{ uri: 'http://localhost:9200/image.png' }}
        width={48}
      />
      <Text>Image: {state}</Text>
    </View>
  );
}
