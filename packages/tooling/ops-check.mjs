#!/usr/bin/env node
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { loadDeployment } from "./ops-deployment.mjs";
const need = (ok, code) => {
  if (!ok) throw Error(code);
};
export function checkContainerPolicy(env) {
  need(
    typeof env.FOUNDATION_NODE_IMAGE === "string" &&
      /^\S+@sha256:[a-f0-9]{64}$/.test(env.FOUNDATION_NODE_IMAGE),
    "immutable-node-image-required",
  );
  for (const name of ["FOUNDATION_UID", "FOUNDATION_GID"])
    need(
      /^[1-9][0-9]*$/.test(env[name] ?? ""),
      "non-root-container-owner-required",
    );
  for (const name of ["FOUNDATION_STATE_ROOT", "FOUNDATION_BACKUP_ROOT"])
    need(
      path.isAbsolute(env[name] ?? "") && !/[,\r\n:]/.test(env[name]),
      "absolute-private-mount-required",
    );
  const state=path.resolve(env.FOUNDATION_STATE_ROOT),backup=path.resolve(env.FOUNDATION_BACKUP_ROOT);
  const contains=(a,b)=>{const rel=path.relative(a,b);return rel===''||(!path.isAbsolute(rel)&&rel!=='..'&&!rel.startsWith('..'+path.sep));};
  need(!contains(state,backup)&&!contains(backup,state),"separate-backup-mount-required");
  return { imagePinned: true, nonRoot: true, privateMounts: true };
}
const listeners = { release:9500, config:9800, upgrade:9900, debug:9300, telemetry:9400 };
function checkListeners(config) {
  for (const [name,port] of Object.entries(listeners))
    need(config.services[name].host === '0.0.0.0' && config.services[name].port === port, 'compose-listener-mismatch');
}
/** Validate daemon-visible mounts without writing, including remote/VM Docker. */
export function checkDaemonDeployment(env) {
  checkContainerPolicy(env);
  need(typeof env.FOUNDATION_CONTROL_IMAGE === 'string' && /^(?:\S+@sha256:[a-f0-9]{64}|sha256:[a-f0-9]{64})$/.test(env.FOUNDATION_CONTROL_IMAGE), 'immutable-control-image-required');
  const script = `import fs from 'node:fs';import {loadDeployment} from './packages/tooling/ops-deployment.mjs';
    if(Number(process.versions.node.split('.')[0])!==24)throw Error('node-24-required');
    const {config}=loadDeployment('/state');
    const backup=fs.lstatSync('/backups',{bigint:true}),state=fs.lstatSync('/state',{bigint:true});
    if(!backup.isDirectory()||backup.isSymbolicLink()||(backup.mode&0o077n)!==0n)throw Error('private-backup-root-required');
    if(backup.dev===state.dev&&backup.ino===state.ino)throw Error('same-physical-mount-root');
    for(const [name,port] of Object.entries(${JSON.stringify(listeners)}))if(config.services[name].host!=='0.0.0.0'||config.services[name].port!==port)throw Error('compose-listener-mismatch');
    console.log(JSON.stringify({valid:true,services:Object.keys(config.services).sort()}));`;
  const result = spawnSync('docker',[
    'run','--rm','--network','none','--read-only','--cap-drop','ALL','--security-opt','no-new-privileges:true',
    '--user',`${env.FOUNDATION_UID}:${env.FOUNDATION_GID}`,
    '--mount',`type=bind,source=${env.FOUNDATION_STATE_ROOT},target=/state,readonly`,
    '--mount',`type=bind,source=${env.FOUNDATION_BACKUP_ROOT},target=/backups,readonly`,
    '--entrypoint','node',env.FOUNDATION_CONTROL_IMAGE,'--input-type=module','-e',script,
  ],{env,encoding:'utf8',timeout:30000,maxBuffer:65536});
  need(!result.error && result.status===0,'daemon-deployment-validation-failed');
  let output;try{output=JSON.parse(result.stdout);}catch{throw Error('daemon-deployment-validation-failed');}
  need(output.valid===true&&JSON.stringify(output.services)===JSON.stringify(Object.keys(listeners).sort()),'daemon-deployment-validation-failed');
  return {daemonMountsValidated:true,validationReadOnly:true};
}
if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  try {
    const policy = checkContainerPolicy(process.env);
    let mountValidation={daemonMountsValidated:false};
    if(process.env.FOUNDATION_CONTROL_IMAGE) mountValidation=checkDaemonDeployment(process.env);
    else checkListeners(loadDeployment(process.env.FOUNDATION_STATE_ROOT).config);
    const result = spawnSync(
      "docker",
      [
        "compose",
        "-f",
        path.resolve(
          path.dirname(fileURLToPath(import.meta.url)),
          "../../ops/compose.yaml",
        ),
        "config",
        "--quiet",
      ],
      { env: process.env, encoding: "utf8", timeout: 10000 },
    );
    need(
      !result.error && result.status === 0,
      "compose-static-validation-failed",
    );
    console.log(
      JSON.stringify({
        ...policy,
        ...mountValidation,
        composeStaticValid: true,
        containerRuntimeVerified: false,
      }),
    );
  } catch (error) {
    console.error(
      /^[A-Za-z0-9._-]+$/.test(error.message)
        ? error.message
        : "ops-check-failed",
    );
    process.exitCode = 1;
  }
}
