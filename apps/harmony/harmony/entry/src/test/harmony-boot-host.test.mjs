import assert from 'node:assert/strict';
import {markHarmonyHostReady} from '../../../../BootHost.js';
const state={schemaVersion:1,revision:1,bootId:'boot-1',hostFailures:0,hostPending:true,recoveryRequired:false,blockedReleaseIds:[],reason:'normal'};
let marks=0,releaseCalls=0;
const native={FoundationBoot:{getState:async()=>state,markHostReady:async id=>{assert.equal(id,state.bootId);marks++;return {...state,revision:2,hostPending:false}},beginRelease:async()=>{releaseCalls++;throw Error('debug must not invent release')},markRelease:async()=>{releaseCalls++;throw Error('debug must not invent release')}},FoundationSecurity:{sha256:async()=> 'a'.repeat(64)},FoundationFiles:{listChildren:async()=>[]},FoundationNetwork:{cancelScope:async()=>0}};
assert.equal((await markHarmonyHostReady(n=>native[n])).hostPending,false);assert.equal(marks,1);assert.equal(releaseCalls,0);
native.FoundationFiles.listChildren=async()=>{throw Error('native initialization failed')};await assert.rejects(markHarmonyHostReady(n=>native[n]));assert.equal(marks,1);
console.log('PASS actual bootstrap/shared FoundationBoot SDK: required native contracts precede host ACK; failures remain pending; debug never fabricates production release ACK.');
