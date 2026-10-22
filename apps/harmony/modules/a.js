import React,{useEffect} from 'react';
import {Text} from 'react-native';
import {ResourceSample} from './ResourceSample';
import {LocalModuleResourceSample} from './LocalModuleResourceSample';
function ModuleA({onReady,resources}){useEffect(()=>{if(!resources)onReady?.('A:v1');},[onReady,resources]);return <><Text style={{fontSize:20,color:'#176136'}}>Harmony module A v1</Text><ResourceSample label="module-A"/>{resources?<LocalModuleResourceSample label="module-A" resources={resources} onReady={()=>onReady?.('A:v1')}/>:null}</>;}
if (!globalThis.__foundationHarmonyModules) throw new Error('Shared base must load before module A');
globalThis.__foundationHarmonyModules.A = ModuleA;
