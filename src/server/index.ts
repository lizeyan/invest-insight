import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { createConfiguredDatabase, createNodeServer, runStartupJobs } from './http';
import { localTimestampString } from './time';

const port = Number(process.env.PORT ?? 3001);
const databasePath = resolve(process.env.INVESTMENT_LEDGER_DB ?? '.data/investment-ledger.sqlite');

mkdirSync(dirname(databasePath), { recursive: true });

const database = createConfiguredDatabase(databasePath, { seedDemoData: process.env.INVESTMENT_LEDGER_SEED_DEMO === '1' });
await runStartupJobs(database, { now: localTimestampString() });
const server = createNodeServer(database, {
  databasePath,
  backupDirectory: resolve('backups'),
  port
});

server.listen(port, '127.0.0.1', () => {
  console.log(`API server listening on http://127.0.0.1:${port}`);
});
