import { readFileSync, writeFileSync } from 'node:fs';
const [specFile, outputPrefix] = process.argv.slice(2);
if (!specFile || !outputPrefix) throw Error('Usage: node create-session.mjs <session-input.json> <output-prefix>');
if (!process.env.DEBUG_ADMIN_TOKEN || !process.env.DEBUG_API_ORIGIN) throw Error('DEBUG_ADMIN_TOKEN and DEBUG_API_ORIGIN required');
const url = new URL('/v1/sessions', process.env.DEBUG_API_ORIGIN);
const response = await fetch(url, { method: 'POST', redirect: 'error', headers: { 'content-type': 'application/json', authorization: `Bearer ${process.env.DEBUG_ADMIN_TOKEN}` }, body: readFileSync(specFile, 'utf8') });
if (!response.ok) throw Error(`Debug service rejected session: HTTP ${response.status}`);
const result = await response.json();
// These files contain the temporary session token; do not put them in a public bucket.
writeFileSync(`${outputPrefix}.json`, JSON.stringify(result, null, 2), { mode: 0o600 });
writeFileSync(`${outputPrefix}.svg`, result.qrSvg, { mode: 0o600 });
writeFileSync(`${outputPrefix}.png`, Buffer.from(result.qrPngBase64, 'base64'), { mode: 0o600 });
console.log(`Session ${result.session.sessionId} created; expires ${new Date(result.session.expiresAt).toISOString()}. QR written to output prefix.`);
