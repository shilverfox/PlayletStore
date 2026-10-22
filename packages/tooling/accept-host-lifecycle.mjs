import { spawnSync } from 'node:child_process';
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

// Internal-host evidence: real OS application launches and native events, without UI taps.
const args = process.argv.slice(2);
const value = name => args[args.indexOf(name) + 1];
const platform = value('--platform');
const output = value('--output');
const cycles = Number(value('--cycles') ?? 100);
if (!['android', 'ios'].includes(platform) || !Number.isInteger(cycles) || cycles < 1 || cycles > 100 || !/^artifacts\/[a-z0-9._/-]+$/.test(output ?? '') || output.includes('..')) throw Error('Required platform/output; cycles 1..100');
const adb = '/Users/lee/Library/Android/sdk/platform-tools/adb';
const simulator = process.env.FOUNDATION_IOS_SIMULATOR ?? '05D8F673-B180-4630-9618-635756962500';
const iosId = 'org.reactjs.native.example.Boilerplate';
function run(command, argv) {
  const result = spawnSync(command, argv, {encoding:'utf8', timeout:20000, maxBuffer:1048576});
  if (result.status !== 0) throw Error(`OS command failed: ${command} ${argv.slice(0,3).join(' ')}`);
  return result.stdout;
}
const container = platform === 'ios' ? run('xcrun', ['simctl','get_app_container',simulator,iosId,'data']).trim() : null;
async function report() {
  const raw = platform === 'android' ? run(adb, ['exec-out','cat','/data/user/0/com.boilerplate/files/foundation/staging/host-diagnostic-report.json']) : await readFile(path.join(container,'Library/Application Support/foundation/staging/host-diagnostic-report.json'),'utf8');
  const parsed = JSON.parse(raw);
  if (!parsed.completed || !parsed.passed || parsed.platform !== platform) throw Error('Completed passing core diagnostic required');
  return parsed;
}
const initial = await report();
const lastState = r => r.events.filter(e => e.kind === 'state').at(-1)?.state;
const origin = lastState(initial);
if (!origin || origin.appState !== 'foreground') throw Error('Foreground core host required');
let sequence = origin.sequence;
const evidence = {platform, cycles, startedAt:Date.now(), processId:origin.processId, realmId:origin.realmId, completed:false, passed:false, transitions:[]};
await mkdir(output, {recursive:true});
const save = () => writeFile(path.join(output,'report.json'), JSON.stringify(evidence,null,2)+'\n');
await save();
for (let cycle=1; cycle<=cycles; cycle++) {
  for (const state of ['background','foreground']) {
    if (platform === 'android') run(adb, state === 'background' ? ['shell','am','start','-a','android.intent.action.MAIN','-c','android.intent.category.HOME'] : ['shell','am','start','-n','com.boilerplate/.MainActivity','--es','foundation.diagnostic','core']);
    else run('xcrun', ['simctl','launch',simulator,state === 'background' ? 'com.apple.mobilesafari' : iosId,...(state === 'foreground' ? ['-FoundationDiagnostic','core'] : [])]);
    const deadline=Date.now()+10000;
    let observed;
    while (Date.now()<deadline) {
      observed=await report();
      const current=lastState(observed);
      if (current.processId!==origin.processId || current.realmId!==origin.realmId) throw Error('Unexpected process or realm replacement');
      if (current.appState===state && current.sequence>sequence) {sequence=current.sequence;break;}
      await new Promise(resolve=>setTimeout(resolve,100));
    }
    const current=lastState(observed);
    if (current.appState!==state || current.sequence!==sequence) throw Error(`Missing real native transition ${cycle}/${state}`);
    evidence.transitions.push({cycle,state,sequence,timestamp:current.timestamp});
    await save();
  }
}
evidence.completed=true;
evidence.finishedAt=Date.now();
evidence.passed=evidence.transitions.length===cycles*2;
evidence.finalReport=await report();
await save();
console.log(JSON.stringify({platform,cycles,transitions:evidence.transitions.length,passed:evidence.passed,output}));
