import 'react-native-url-polyfill/auto';
import React,{useEffect,useState,useRef,useCallback} from 'react';
import {AppRegistry,View,Text,Button,TextInput,ScrollView,TurboModuleRegistry} from 'react-native';
import {createHarmonyHostServices} from '../HostServices';
import {markHarmonyHostReady} from '../BootHost';
import config from './host-config.json';
import {createControllerHost} from './DebugControllerHost';
import {ResourceSample} from './ResourceSample';
// Shared by A and B: serialize once in base, never duplicate its Metro ID.
import './LocalModuleResourceSample';
globalThis.__foundationHarmonyModules=Object.create(null);
function ModulesRoot(){
 const [status,setStatus]=useState(config.enabled?'Initializing internal controller':'Debug disabled: trusted configuration not installed');
 const [visible,setVisible]=useState(!config.enabled),[link,setLink]=useState(''),[resources,setResources]=useState(undefined);
 const [hostServiceStatus,setHostServiceStatus]=useState('Host services: trusted runtime disabled');
 useEffect(()=>{if(!config.enabled)return;let alive=true;const services=createHarmonyHostServices({runtimeId:config.host.runtimeId,capabilities:config.host.sdkCapabilities},observation=>{if(alive)setHostServiceStatus(observation.kind==='state'?`Lifecycle ${observation.state.appState} #${observation.state.sequence}`:`Lifecycle stopped: ${observation.reason}`);});services.start().then(()=>services.appInfo.getInfo()).catch(()=>alive&&setHostServiceStatus('Host services unavailable'));return()=>{alive=false;services.dispose();};},[]);
 const host=useRef(null),waiter=useRef(null),identities=useRef({});
 const ready=useCallback((name,identity)=>{identities.current[name]=identity;const w=waiter.current;if(!w)return;const actual=`${identities.current.A??''}|${identities.current.B??''}`;if(identities.current.A&&identities.current.B){waiter.current=null;w.finish(actual);}},[]);
 useEffect(()=>{
  let alive=true;
  createControllerHost(config,{getNative:name=>TurboModuleRegistry.getEnforcing(name),status:value=>alive&&setStatus(value),showModules:value=>{if(alive){setResources(value?host.current?.resources:undefined);setVisible(value);}},waitForReady:(signal,expected)=>new Promise((resolve,reject)=>{
   identities.current={};const abort=()=>{waiter.current=null;reject(Error('Ready cancelled'));};
   if(signal.aborted){abort();return;}signal.addEventListener('abort',abort,{once:true});
   waiter.current={finish:actual=>{signal.removeEventListener('abort',abort);actual===expected?resolve():reject(Error('Module ready identity mismatch'));}};
  })}).then(async value=>{if(alive){host.current=value;setResources(value.resources);await markHarmonyHostReady(name=>TurboModuleRegistry.getEnforcing(name));}else value.dispose?.();}).catch(()=>alive&&setStatus('Host unavailable: configuration/native security check failed'));
  return()=>{alive=false;host.current?.dispose?.();};
 },[]);
 const run=fn=>Promise.resolve().then(fn).catch(()=>setStatus('Operation rejected; inspect safe host diagnostics'));
 const A=globalThis.__foundationHarmonyModules.A,B=globalThis.__foundationHarmonyModules.B;
 return <ScrollView contentContainerStyle={{padding:24,gap:12}}><Text style={{fontSize:24,color:'black'}}>Harmony shared base + modules</Text><Text selectable>{status}</Text><Text>{hostServiceStatus}</Text><ResourceSample label="shared-base"/><TextInput value={link} onChangeText={setLink} autoCapitalize="none" placeholder="foundation-debug://session?..." style={{borderWidth:1,padding:8}}/><Button title="Scan module QR" disabled={!config.enabled} onPress={()=>run(()=>host.current?.scan?.())}/><Button title="Open pasted session" disabled={!config.enabled} onPress={()=>run(()=>host.current?.open?.(link))}/><Button title="Exit debug and reload" disabled={!config.enabled} onPress={()=>run(()=>host.current?.close?.())}/>{visible?<View>{A?<A resources={resources} onReady={value=>ready('A',value)}/>:<Text>A missing</Text>}{B?<B resources={resources} onReady={value=>ready('B',value)}/>:<Text>B missing</Text>}</View>:null}</ScrollView>;
}
AppRegistry.registerComponent('FoundationHarmonyModules',()=>ModulesRoot);
