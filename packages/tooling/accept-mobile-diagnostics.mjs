import { spawnSync } from 'node:child_process';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { validateSessionNetworkReport } from './session-network-report.mjs';

// First-party internal-host CLI: launches a diagnostic and reads its real native results.
// Does not synthesize UI interactions or replace failed native probes with mocks.
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const args = process.argv.slice(2);
const value = name => args[args.indexOf(name) + 1];
const platform = value('--platform'), mode = value('--mode'), output = value('--output');
const recoverConfig = args.includes('--recover-config');
if (recoverConfig && mode !== 'config') throw Error('--recover-config requires --mode config');
if (!['android', 'ios'].includes(platform) || !['session', 'config', 'core', 'transfer', 'images', 'session-network'].includes(mode) || !/^artifacts\/[a-z0-9._/-]+$/.test(output ?? '') || output.includes('..')) throw Error('Required: --platform android|ios --mode session|config|core|transfer|images|session-network --output artifacts/<directory>');
const destination = path.join(root, output);
await mkdir(destination, { recursive: true });
const adb = '/Users/lee/Library/Android/sdk/platform-tools/adb';
const androidId = 'com.boilerplate', iosId = 'org.reactjs.native.example.Boilerplate';
const simulator = process.env.FOUNDATION_IOS_SIMULATOR ?? '05D8F673-B180-4630-9618-635756962500';
function run(command, argv, optional = false, bytes = false) {
  const result = spawnSync(command, argv, { encoding: bytes ? undefined : 'utf8', timeout: 20_000, maxBuffer: 8_388_608 });
  if (!optional && result.status !== 0) throw Error(`Diagnostic command failed: ${command} ${argv.slice(0, 3).join(' ')}`);
  return result.status === 0 ? result.stdout : null;
}
let container;
const launchMode = ['session', 'config'].includes(mode) ? 'core' : mode;
const reportName = mode === 'session-network' ? 'session-network-diagnostic-report.json' : mode === 'session' ? 'session-diagnostic-report.json' : mode === 'config' ? 'config-diagnostic-report.json' : mode === 'core' ? 'host-diagnostic-report.json' : mode === 'images' ? 'image-diagnostic-report.json' : 'transfer-diagnostic-report.json';
if (platform === 'android') {
  for (const port of [9200, 9428, 9700, 9701, 9800, 9801]) run(adb, ['reverse', `tcp:${port}`, `tcp:${port}`]);
  run(adb, ['shell', 'am', 'force-stop', androidId]);
} else {
  container = run('xcrun', ['simctl', 'get_app_container', simulator, iosId, 'data']).trim();
  run('xcrun', ['simctl', 'terminate', simulator, iosId], true);
}
const startedAt = Date.now();
if (platform === 'android') run(adb, ['shell', 'am', 'start', '-n', `${androidId}/.MainActivity`, '--es', 'foundation.diagnostic', launchMode, ...(recoverConfig ? ['--ez', 'foundation.configRecovery', 'true'] : []), ...(mode === 'session' ? ['--ez', 'foundation.sessionDiagnostic', 'true'] : [])]);
else run('xcrun', ['simctl', 'launch', simulator, iosId, '-FoundationDiagnostic', launchMode, ...(recoverConfig ? ['-FoundationConfigRecovery'] : []), ...(mode === 'session' ? ['-FoundationSessionDiagnostic'] : [])]);
async function report() {
  try {
    const raw = platform === 'android'
      ? run(adb, ['exec-out', 'cat', `/data/user/0/${androidId}/files/foundation/staging/${reportName}`], true)
      : await readFile(path.join(container, 'Library/Application Support/foundation/staging', reportName), 'utf8');
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return (parsed.observedAt ?? parsed.completedAt) >= startedAt && parsed.platform === platform ? parsed : null;
  } catch { return null; }
}
let actual;
const deadline = startedAt + 120_000;
while (Date.now() < deadline) {
  actual = await report();
  if (actual?.completed && (!recoverConfig || actual.recoveryCompleted === true)) break;
  await new Promise(resolve => setTimeout(resolve, 1000));
}
if (!actual?.completed || (recoverConfig && actual.recoveryCompleted !== true)) throw Error('Native diagnostic did not complete with a fresh report');
// Let actual controlled image views settle after producer checks.
if (mode === 'images') {
  await new Promise(resolve => setTimeout(resolve, 4000));
  actual = await report();
}
await writeFile(path.join(destination, 'report.json'), JSON.stringify(actual, null, 2) + '\n');
if (platform === 'android') {
  run(adb, ['shell', 'uiautomator', 'dump', '/sdcard/foundation-diagnostic.xml']);
  await writeFile(path.join(destination, 'view.xml'), run(adb, ['exec-out', 'cat', '/sdcard/foundation-diagnostic.xml']));
  await writeFile(path.join(destination, 'screen.png'), run(adb, ['exec-out', 'screencap', '-p'], false, true));
  await writeFile(path.join(destination, 'memory.txt'), run(adb, ['shell', 'dumpsys', 'meminfo', androidId]));
} else run('xcrun', ['simctl', 'io', simulator, 'screenshot', path.join(destination, 'screen.png')]);
const rows = Array.isArray(actual.rows) ? actual.rows : Object.entries(actual.rows).map(([name, passed]) => ({ name, passed }));
const failures = rows.filter(row => row.passed === false);
if (mode === 'session-network') {
  try { validateSessionNetworkReport(actual, {platform, startedAt}); }
  catch (error) { failures.push({name: error.code ?? 'session-network-report-invalid', passed: false}); }
}
if (mode === 'images') {
  for (const name of ['public 蓝', 'asset', 'file 蓝', 'private B 橙', 'memory-only 紫']) {
    if (actual.previews?.[name] !== 'loaded') failures.push({ name: `preview:${name}`, passed: false });
  }
  if (actual.previews?.['404 / 有界重试'] !== 'error') failures.push({ name: 'preview:expected-404-error', passed: false });
}
if (actual.passed === false && failures.length === 0) failures.push({ name: actual.errorCode ?? actual.phase, passed: false });
console.log(JSON.stringify({ platform, mode, completed: actual.completed, checks: rows.length, failed: failures.map(row => row.name), evidence: output }));
process.exitCode = failures.length ? 1 : 0;
