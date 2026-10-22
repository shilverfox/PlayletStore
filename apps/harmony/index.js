import 'react-native-url-polyfill/auto';
import {markHarmonyHostReady} from './BootHost';
import {createHarmonyReleaseHost} from './harmony/entry/src/main/js/HarmonyReleasePreparation.ts';
import releasePolicy from './release/release-host-config.json';
import React,{useEffect,useState} from 'react';
import {NativeDiagnostics} from './NativeDiagnostics';
import {ResourceSample} from './modules/ResourceSample';
import {AppRegistry,View,Text,ScrollView,SafeAreaView,TurboModuleRegistry} from 'react-native';
function FoundationHarmony(){const [releaseStatus,setReleaseStatus]=useState('Release preparation pending');useEffect(()=>{let alive=true,service;void createHarmonyReleaseHost({policy:releasePolicy,getNative:name=>TurboModuleRegistry.getEnforcing(name)}).then(value=>{service=value;if(alive)setReleaseStatus(`Release preparation: ${value.snapshot().status}`);else return value.dispose();}).catch(()=>alive&&setReleaseStatus('Release preparation: trusted host configuration required'));return()=>{alive=false;void service?.dispose();};},[]);const [bootStatus,setBootStatus]=useState('Native bootstrap pending');useEffect(()=>{void markHarmonyHostReady(name=>TurboModuleRegistry.getEnforcing(name)).then(()=>setBootStatus('Native bootstrap ready')).catch(()=>setBootStatus('Native bootstrap failed; startup remains pending'));},[]);return <SafeAreaView style={{flex:1,backgroundColor:'#ffffff'}}><View testID="foundation-harmony-root" style={{flex:1,minHeight:0,padding:20,gap:8,backgroundColor:'#ffffff'}}> <Text style={{fontSize:24,color:'#102030'}}>Foundation Harmony</Text><Text style={{fontSize:16,color:'#334455'}}>RNOH 0.84.4 · RN 0.84.1</Text><Text>{bootStatus}</Text><Text>{releaseStatus}</Text><ScrollView testID="foundation-main-content" style={{flex:1,minHeight:0}}><ResourceSample label="single-bundle"/></ScrollView><NativeDiagnostics/></View></SafeAreaView>;}
AppRegistry.registerComponent('FoundationHarmony',()=>FoundationHarmony);
