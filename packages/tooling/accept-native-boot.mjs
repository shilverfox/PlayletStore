import { spawnSync } from 'node:child_process';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';

// Controlled faults in an explicitly internal test host. Restores the original sealed ledger.
const platform = process.argv[2];
if (!['android', 'ios'].includes(platform)) throw Error('Expected android|ios');
const adb = '/Users/lee/Library/Android/sdk/platform-tools/adb';
const simulator = '05D8F673-B180-4630-9618-635756962500';
const id = platform === 'android' ? 'com.boilerplate' : 'org.reactjs.native.example.Boilerplate';
const output = path.resolve(`artifacts/p1-batch8-${platform}-boot`);
await mkdir(output, { recursive: true });
function run(command, args, optional = false, binary = false) {
  const result = spawnSync(command, args, { encoding: binary ? undefined : 'utf8', timeout: 20_000, maxBuffer: 4_194_304 });
  if (!optional && result.status !== 0) throw Error(`Boot acceptance command failed: ${command}`);
  return result.status === 0 ? result.stdout : null;
}
const container = platform === 'ios' ? run('xcrun', ['simctl', 'get_app_container', simulator, id, 'data']).trim() : null;
const stateFile = platform === 'android' ? `/data/user/0/${id}/no_backup/foundation-boot/state.json` : path.join(container, 'Library/Application Support/foundation-boot/state.json');
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
function stop() { platform === 'android' ? run(adb, ['shell', 'am', 'force-stop', id]) : run('xcrun', ['simctl', 'terminate', simulator, id], true); }
function launch(fault = false, retry = false) {
  if (platform === 'android') run(adb, ['shell', 'am', 'start', '-n', `${id}/.MainActivity`, '--es', 'foundation.diagnostic', 'transfer', ...(fault ? ['--es', 'foundation.boot.fault', 'before-js'] : []), ...(retry ? ['--ez', 'foundation.boot.retry', 'true'] : [])]);
  else run('xcrun', ['simctl', 'launch', simulator, id, '-FoundationDiagnostic', 'transfer', ...(fault ? ['-FoundationBootFault'] : []), ...(retry ? ['-FoundationBootRetry'] : [])], fault);
}
async function state() {
  const raw = platform === 'android' ? run(adb, ['exec-out', 'cat', stateFile]) : await readFile(stateFile, 'utf8');
  return JSON.parse(JSON.parse(raw).payload);
}
async function capture(label) {
  if (platform === 'android') {
    run(adb, ['shell', 'uiautomator', 'dump', '/sdcard/foundation-boot.xml']);
    await writeFile(path.join(output, `${label}.xml`), run(adb, ['exec-out', 'cat', '/sdcard/foundation-boot.xml']));
    await writeFile(path.join(output, `${label}.png`), run(adb, ['exec-out', 'screencap', '-p'], false, true));
  } else run('xcrun', ['simctl', 'io', simulator, 'screenshot', path.join(output, `${label}.png`)]);
}
const initial = await state();
if (initial.hostPending || initial.hostFailures !== 0) throw Error('Start from an actually healthy host');
const faults = [];
const faultStartedAt = platform === 'android' ? Number(run(adb, ['shell', 'date', '+%s']).trim()) * 1000 : Date.now();
for (let index = 0; index < 4; index++) {
  stop(); launch(true); await pause(1200);
  const actual = await state();
  faults.push({ attempt: index + 1, state: actual });
  if (platform === 'android' && actual.hostFailures === 3 && actual.hostPending === false) break; // ActivityManager may restart a killed top Activity automatically.
  if (actual.hostFailures !== index || actual.hostPending !== (index < 3)) throw Error('Unexpected native failure counter');
}
if (platform === 'android') {
  const raw = run(adb, ['logcat', '-d', '-v', 'epoch', '-s', 'ActivityManager']);
  const lines = raw.split('\n').filter(line => Number(line.match(/^\s*(\d+\.\d+)/)?.[1]) >= faultStartedAt / 1000 && line.includes('com.boilerplate'));
  const starts = lines.filter(line => line.includes('Start proc')).length;
  const deaths = lines.filter(line => line.includes('has died')).length;
  await writeFile(path.join(output, 'fault-process.log'), lines.join('\n') + '\n');
  if (starts < 4 || deaths < 3 || faults.at(-1).state.hostFailures !== 3) throw Error('Automatic Android startup failure attempts were not observed');
}
await capture('recovery');
stop(); launch(false, true); await pause(5000);
const retried = await state();
if (retried.hostPending || retried.hostFailures !== 0 || JSON.stringify(retried.releaseFailures) !== JSON.stringify(initial.releaseFailures)) throw Error('Native retry did not retain release history and recover');
await capture('retried');
stop();
if (platform === 'android') run(adb, ['shell', 'mv', stateFile, `${stateFile}.accept-backup`]);
else await rename(stateFile, `${stateFile}.accept-backup`);
try {
  launch(); await pause(1800); await capture('missing-ledger');
  if (platform === 'android') {
    const xml = await readFile(path.join(output, 'missing-ledger.xml'), 'utf8');
    const button = xml.match(/<node[^>]*class="android.widget.Button"[^>]*>/)?.[0] ?? '';
    if (!xml.includes('Foundation Recovery') || !xml.includes('storage-unavailable') || !/text="retry startup"/i.test(button) || !button.includes('enabled="false"')) throw Error('Missing ledger did not fail closed');
  }
} finally {
  stop();
  if (platform === 'android') run(adb, ['shell', 'mv', `${stateFile}.accept-backup`, stateFile]);
  else await rename(`${stateFile}.accept-backup`, stateFile);
}
launch(); await pause(5000);
const restored = await state();
if (restored.hostPending || restored.hostFailures !== 0) throw Error('Restored signed ledger did not recover');
await writeFile(path.join(output, 'report.json'), JSON.stringify({ platform, faults, retried, restored, missingLedgerScreenCaptured: true, note: 'Internal pre-JS termination; no native crash classification asserted. iOS missing-ledger image requires visual review.' }, null, 2) + '\n');
console.log(JSON.stringify({ platform, threshold: 3, retry: true, restored: true, evidence: output }));
