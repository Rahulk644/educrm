import { existsSync, renameSync } from 'node:fs';
import { join } from 'node:path';
import { backup, restore } from './backup.ts';
import { dataDir, env, masterKey } from './config.ts';
import { openDb } from './sqlite.ts';

// npm run backup              saves today's encrypted copy
// npm run restore -- <file>   puts one back. Stop EduCRM first

const live = join(dataDir, 'educrm.db');
if (process.argv.includes('--restore')) {
  const file = process.argv.slice(2).find((arg) => !arg.startsWith('--'));
  if (!file || !existsSync(file)) {
    console.error('Say which backup to put back, like this: npm run restore -- data/backups/educrm-2026-12-26.backup');
    process.exit(1);
  }
  restore(file, masterKey(), `${live}.restored`); // stops here, with nothing touched, if the file or the key is wrong
  const kept = `${live}.before-${Date.now()}`;
  for (const part of ['', '-wal', '-shm']) if (existsSync(live + part)) renameSync(live + part, kept + part);
  renameSync(`${live}.restored`, live);
  console.log(`Restored. The database that was here is kept as ${kept}. Start EduCRM with "npm start".`);
} else {
  const { target, bytes } = backup(openDb(live), masterKey(), env.BACKUP_DIR ?? join(dataDir, 'backups'));
  console.log(`Saved ${target} (${Math.ceil(bytes / 1024).toLocaleString('en-IN')} KB)`);
}
