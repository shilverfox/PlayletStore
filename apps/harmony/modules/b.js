import React,{useEffect} from 'react';
import {Text} from 'react-native';
import {ResourceSample} from './ResourceSample';
import {LocalModuleResourceSample} from './LocalModuleResourceSample';
function ModuleB({onReady,resources}){useEffect(()=>{if(!resources)onReady?.('B:v1');},[onReady,resources]);return <><Text style={{fontSize:20,color:'#194d8a'}}>Harmony module B v1</Text><ResourceSample label="module-B"/>{resources?<LocalModuleResourceSample label="module-B" resources={resources} onReady={()=>onReady?.('B:v1')}/>:null}</>;}
if (!globalThis.__foundationHarmonyModules) throw new Error('Shared base must load before module B');
globalThis.__foundationHarmonyModules.B = ModuleB;
