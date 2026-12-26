import { join } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { SYSTEM } from '../core/access-log.ts';
import { createCore } from '../core/core.ts';
import { hashPassword } from '../core/guard.ts';
import { dataDir, masterKey, providers, publicUrl } from './config.ts';
import { openDb } from './sqlite.ts';

// npm run account -- name@institute.in
// For the day the only manager is locked out or forgets the password. It needs the server itself, and it is logged.

const core = createCore({ db: openDb(join(dataDir, 'educrm.db')), masterKey: masterKey(), providers: providers(), publicUrl });
const person = core.db.get<{ id: string; name: string }>(`SELECT id, name FROM users WHERE email = ? AND left_at IS NULL`, (process.argv[2] ?? '').toLowerCase());
if (!person) {
  console.error('Nobody signs in with that email. Use it like this: npm run account -- name@institute.in');
  process.exit(1);
}
const read = createInterface({ input: process.stdin, output: process.stdout });
const password = (await read.question(`New password for ${person.name}, at least 12 characters. Leave it empty to only unlock the account: `)).trim();
read.close();
if (password && password.length < 12) {
  console.error('Nothing changed. Make it at least 12 characters.');
  process.exit(1);
}
const hash = password ? await hashPassword(password) : null;
core.db.tx(() => {
  core.db.run(`UPDATE users SET locked = NULL, password = COALESCE(?, password) WHERE id = ?`, hash, person.id);
  if (hash) core.db.run(`DELETE FROM sessions WHERE user_id = ?`, person.id);
  core.log.write({ action: 'account.unlocked', actor: SYSTEM, detail: { person: person.name, at: 'the server', ...(hash ? { password: 'new' } : {}) } });
});
console.log(`${person.name} can sign in${password ? ' with the new password' : ''}.`);
process.exit(0);
