#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const names=['release','config','upgrade','debug','telemetry'];
const need=(ok,code)=>{if(!ok)throw Error(code);};

/** Local listener liveness only; this does not certify backups, TLS or a fleet. */
export async function probeLocalServices(config,{timeoutMs=1500}={}) {
  need(Number.isSafeInteger(timeoutMs)&&timeoutMs>=1&&timeoutMs<=10000,'invalid-health-timeout');
  need(config?.services&&typeof config.services==='object','health-listeners-required');
  // Validate the whole set before sending any request. Never probe arbitrary hosts.
  const listeners=names.map(name=>{
    const s=config.services[name];
    need(s&&['127.0.0.1','0.0.0.0','::1','::'].includes(s.host)&&Number.isSafeInteger(s.port)&&s.port>=1&&s.port<=65535,'local-health-listener-required');
    const host=s.host==='::1'||s.host==='::'?'[::1]':'127.0.0.1';
    return {name,url:`http://${host}:${s.port}/health`};
  });
  const entries=await Promise.all(listeners.map(async({name,url})=>{
    try {
      const response=await fetch(url,{redirect:'error',signal:AbortSignal.timeout(timeoutMs)});
      if(response.status!==200){await response.body?.cancel();return [name,{healthy:false,code:'http-status',status:response.status}];}
      if(!/^application\/json(?:\s*;|$)/i.test(response.headers.get('content-type')??'')){
        await response.body?.cancel();return [name,{healthy:false,code:'health-content-type'}];
      }
      const reader=response.body.getReader();let bytes=0;const chunks=[];
      for(;;){const {done,value}=await reader.read();if(done)break;bytes+=value.length;
        if(bytes>4096){await reader.cancel();return [name,{healthy:false,code:'health-body-too-large'}];}chunks.push(value);}
      const body=JSON.parse(Buffer.concat(chunks).toString('utf8'));
      return [name,body?.status==='ok'?{healthy:true,status:200}:{healthy:false,code:'health-status'}];
    }catch{return [name,{healthy:false,code:'health-unavailable'}];}
  }));
  return {healthy:entries.every(([,v])=>v.healthy),services:Object.fromEntries(entries)};
}

export async function probeDeployment(root,options) {
  need(typeof root==='string'&&path.isAbsolute(root),'absolute-deployment-root-required');
  const stat=fs.lstatSync(root);
  need(stat.isDirectory()&&!stat.isSymbolicLink()&&(stat.mode&0o077)===0,'private-root-required');
  const target=path.join(root,'deployment.json'),file=fs.lstatSync(target);
  need(file.isFile()&&!file.isSymbolicLink()&&file.size>0&&file.size<=262144,'health-config-required');
  return probeLocalServices(JSON.parse(fs.readFileSync(target,'utf8')),options);
}

if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  try{const result=await probeDeployment(process.argv[2]);console.log(JSON.stringify(result));if(!result.healthy)process.exitCode=1;}
  catch{console.error('deployment-health-probe-failed');process.exitCode=1;}
}
