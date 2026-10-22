import { mkdirSync, chmodSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { createDebugService } from './service.mjs';

const directory = path.resolve(process.env.DEBUG_DATA_DIR ?? './data');
mkdirSync(directory, { recursive: true, mode: 0o700 });
chmodSync(directory, 0o700);
if (!process.env.DEBUG_HOSTS_FILE) throw Error('DEBUG_HOSTS_FILE required');
const config = JSON.parse(readFileSync(process.env.DEBUG_HOSTS_FILE, 'utf8'));
const service = createDebugService({ ...config, adminToken: process.env.DEBUG_ADMIN_TOKEN, databasePath: path.join(directory, 'sessions.sqlite') });
const port = Number(process.env.PORT ?? 9300);
if (!Number.isSafeInteger(port) || port < 1 || port > 65535) throw Error('Invalid port');
service.server.listen(port, process.env.BIND_HOST ?? '127.0.0.1', () => console.log(`Foundation debug service listening on port ${port}`));
for (const signal of ['SIGTERM', 'SIGINT']) process.once(signal, () => service.close().then(() => process.exit(0)));
