import React, {useState} from 'react';
import {Image, Text, View} from 'react-native';
import sampleImage from './assets/foundation-sample.png';

/** Real RNOH Text/Image caller. Family selection is a request, not an assertion
 * that a device rendered it. Only native Image events update the image status. */
export function ResourceSample({label = 'host'}) {
  const [imageStatus, setImageStatus] = useState('Image load pending');
  return <View accessibilityLabel={`Bundled resource sample ${label}`} style={{padding:8,gap:4}}>
    <Text style={{color:'#102030'}}>Latin diagnostic sample · {label}</Text>
    <Text style={{fontSize:28,color:'#102030'}}>Foundation ABC 012345</Text>
    <Text style={{fontFamily:'StintUltraCondensed-Regular',fontSize:28,fontWeight:'400',color:'#102030'}}>Foundation ABC 012345</Text>
    <Image source={sampleImage} accessibilityLabel={`Bundled static image ${label}`} resizeMode="contain"
      style={{width:32,height:32}} onLoad={() => setImageStatus('RN image onLoad observed')}
      onError={() => setImageStatus('RN image load failed')} />
    <Text style={{color:'#334455'}}>{imageStatus}</Text>
  </View>;
}
