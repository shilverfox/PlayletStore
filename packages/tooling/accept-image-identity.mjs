import { readFile, mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { validateImageIdentityEvidence } from '../foundation-image/src/identity-diagnostic.ts';

// Offline pair validation only. Root exclusively owns install/launch/kill/export.
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const args = process.argv.slice(2);
const value = flag => { const at = args.indexOf(flag); return at < 0 ? undefined : args[at + 1]; };
if (args.length !== 6 || new Set(args.filter((_, i) => i % 2 === 0)).size !== 3 || args.filter((_, i) => i % 2 === 0).some(flag => !['--armed', '--cold', '--output'].includes(flag)))
  throw Error('Required: --armed artifacts/<armed-report>.json --cold artifacts/<cold-report>.json --output artifacts/<acceptance>.json');
const confined = input => {
  if (typeof input !== 'string' || !/^artifacts\/[a-zA-Z0-9._/-]+\.json$/.test(input) || input.split('/').some(p => p === '.' || p === '..')) throw Error('Expected repository artifacts/*.json path');
  return path.join(root, input);
};
const armedPath = confined(value('--armed')), coldPath = confined(value('--cold')), output = confined(value('--output'));
if (output === armedPath || output === coldPath) throw Error('Acceptance output cannot overwrite an input report');
const read = async file => { const text = await readFile(file, 'utf8'); if (text.length > 65536) throw Error('Oversized image report'); return JSON.parse(text); };
const [armed, cold] = await Promise.all([read(armedPath), read(coldPath)]);
const accepted = validateImageIdentityEvidence(armed, cold);
await mkdir(path.dirname(output), { recursive: true });
await writeFile(output, JSON.stringify({ ...accepted, accepted: true, evidence: { armed: value('--armed'), cold: value('--cold') }, observedAt: Date.now(), scope: 'native-image-identity-diagnostic-only' }, null, 2) + '\n');
console.log(JSON.stringify({ accepted: true, ...accepted, output: value('--output') }));
