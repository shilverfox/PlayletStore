import { randomBytes } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createDebugService } from '../../services/debug-api/service.mjs';
const root = new URL('../../', import.meta.url);
const fixtures = JSON.parse(readFileSync(new URL('apps/mobile/src/foundation/installationFixture.json', root), 'utf8'));
const directory = new URL('artifacts/debug-service/', root);
mkdirSync(directory, { recursive: true, mode: 0o700 });
const adminToken = randomBytes(32).toString('hex');
const hosts = ['android','ios'].map(platform => ({ appId: platform === 'android' ? 'com.boilerplate' : 'org.reactjs.native.example.Boilerplate', platform, runtimeId: fixtures[platform].host.runtimeId, sdkVersion: '1.0.0' }));
let harmony;
try { harmony=JSON.parse(readFileSync(new URL('apps/harmony/.debug-fixture-v3/session-host.json',root),'utf8')); hosts.push({appId:harmony.template.appId,platform:'harmony',runtimeId:harmony.template.runtimeId,sdkVersion:'1.0.0'}); } catch {}
const service = createDebugService({ adminToken, publicOrigin: 'http://127.0.0.1:9300', allowHttp: true, allowedOrigins: ['http://127.0.0.1:9200','http://localhost:9200','http://127.0.0.1:9100'], hosts, databasePath: new URL('sessions.sqlite', directory).pathname });
await new Promise(resolve => service.server.listen(9300, '127.0.0.1', resolve));
for (const host of hosts) {
  const template=host.platform==='harmony' ? {mode:harmony.template.mode,appId:host.appId,platform:host.platform,runtimeId:host.runtimeId,moduleId:harmony.template.moduleId,sdkVersionRange:harmony.template.sdkVersionRange,entryRoute:harmony.template.entryRoute,artifactManifestUrl:harmony.template.artifactManifestUrl} : {mode:'bundle',appId:host.appId,platform:host.platform,runtimeId:host.runtimeId,moduleId:'demo_a',sdkVersionRange:'^1.0.0',entryRoute:'App',artifactManifestUrl:`http://127.0.0.1:9200/artifact/${host.platform}`};
  const response = await fetch('http://127.0.0.1:9300/v1/sessions', { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${adminToken}` }, body: JSON.stringify({...template,ttlMs:3600000}) });
  if (!response.ok) throw Error(`Cannot prepare ${host.platform} debug session: HTTP ${response.status}`);
  const session = await response.json();
  writeFileSync(new URL(`${host.platform}.json`, directory), JSON.stringify(session,null,2), { mode: 0o600 });
  writeFileSync(new URL(`${host.platform}.png`, directory), Buffer.from(session.qrPngBase64,'base64'), { mode: 0o600 });
  writeFileSync(new URL(`${host.platform}.svg`, directory), session.qrSvg, { mode: 0o600 });
  console.log(`${host.platform} internal diagnostic QR prepared; session=${session.session.sessionId}`);
}
console.log('Internal diagnostic Debug API listening on 9300; admin token retained only in memory.');
for (const signal of ['SIGTERM','SIGINT']) process.on(signal, () => { void service.close(); });
