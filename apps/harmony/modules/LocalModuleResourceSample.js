import React,{useEffect,useRef,useState} from 'react';
import {Image,Text,View} from 'react-native';

/** Device observations are emitted only by the real RN Image event. Registering
 * a font requests the RNOH font path; it does not assert rendered font pixels. */
export function LocalModuleResourceSample({resources,onReady,label}) {
 const [image,setImage]=useState(null),[family,setFamily]=useState(null),[loaded,setLoaded]=useState(false),[error,setError]=useState(false);
 const ready=useRef(onReady);ready.current=onReady;
 const delivered=useRef(false),generation=useRef(0),identity=useRef(resources);
 if(identity.current!==resources){identity.current=resources;generation.current++;}
 useEffect(()=>{
  let alive=true;const ticket=++generation.current;delivered.current=false;setLoaded(false);setError(false);setImage(null);setFamily(null);
  Promise.all([resources.service.resolveImage(resources.imagePath),resources.service.registerFont(resources.fontPath)]).then(([picture,font])=>{
   if(alive){setImage({uri:picture.uri,generation:ticket});setFamily(font.fontFamily);}
  },()=>{if(alive)setError(true);});
  return()=>{alive=false;generation.current++;};
 },[resources]);
 useEffect(()=>{if(loaded&&family&&!error&&image?.generation===generation.current&&!delivered.current){delivered.current=true;ready.current?.();}},[loaded,family,error,image]);
 return <View accessibilityLabel={`Verified local module resources ${label}`} style={{gap:4,padding:8}}>
  <Text style={{color:'#102030'}}>Downloaded signed resources · {label}</Text>
  <Text style={{fontSize:28,color:'#102030',fontFamily:family??undefined}}>Foundation ABC 012345</Text>
  {image?<Image key={image.uri} source={{uri:image.uri}} accessibilityLabel={`Downloaded module image ${label}`} style={{width:32,height:32}} onLoad={()=>{if(generation.current===image.generation)setLoaded(true);}} onError={()=>{if(generation.current===image.generation)setError(true);}}/>:null}
  <Text style={{color:'#334455'}}>{error?'Local module resource rejected':loaded&&family?'Native image onLoad observed; font registration returned':'Waiting for verified local module resource'}</Text>
 </View>;
}
