import { mkdirSync, writeFileSync } from 'node:fs';
import { isIPv4 } from 'node:net';
import { networkInterfaces } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { createCore, saveSettings } from '../core/core.ts';
import { hashPassword, inNetwork } from '../core/guard.ts';
import { normaliseEmail } from '../core/mask.ts';
import { newId } from '../core/vault.ts';
import { createCertificate } from './certificate.ts';
import { dataDir, masterKey, providers, publicUrl, tlsFiles } from './config.ts';
import { openDb } from './sqlite.ts';

// First day in a real office: names the institute, the office network and the first manager, and makes the
// server's certificate. Run again later, it only renews the certificate.

mkdirSync(join(dataDir, 'tls'), { recursive: true, mode: 0o700 });
const core = createCore({ db: openDb(join(dataDir, 'educrm.db')), masterKey: masterKey(), providers: providers(), publicUrl });
const read = createInterface({ input: process.stdin, output: process.stdout });
const lines = read[Symbol.asyncIterator]();
const ask = async (question: string, check: (answer: string) => string | null, standard = '') => {
  for (;;) {
    process.stdout.write(`${question}${standard && ` [${standard}]`}: `);
    const { value, done } = await lines.next();
    if (done) process.exit(1);
    const answer = value.trim() || standard;
    const problem = check(answer);
    if (!problem) return answer;
    console.log(`  ${problem}`);
  }
};
const some = (what: string) => (answer: string) => (answer ? null : `Type ${what}.`);
const isNetwork = (text: string) => /\/\d+$/.test(text) && inNetwork(text.split('/')[0]!, text);

// This computer's own office address and network are the likely answers.
const card = Object.values(networkInterfaces()).flat().find((found) => found?.family === 'IPv4' && !found.internal);
const network = (() => {
  const [ip, size] = (card?.cidr ?? '').split('/');
  if (!ip || !size) return '';
  const bits = ip.split('.').reduce((all, part) => all * 256 + Number(part), 0);
  const base = bits - (bits % 2 ** (32 - Number(size)));
  return `${[24, 16, 8, 0].map((shift) => Math.floor(base / 2 ** shift) % 256).join('.')}/${size}`;
})();

const isNew = !core.db.get(`SELECT 1 FROM users`);
if (isNew) {
  const institute = await ask('Institute name', some('the name students know you by'));
  const programmes = await ask('Programmes, separated by commas', some('at least one programme'));
  const networks = await ask('Office network', (answer) => (answer.split(',').every((n) => isNetwork(n.trim())) ? null : 'That is not a network. Example: 192.168.1.0/24'), network);
  const name = await ask("Manager's name", some('a name'));
  const email = await ask("Manager's email", (answer) => (normaliseEmail(answer) ? null : 'That is not an email address.'));
  const password = await ask('Password, at least 12 characters', (answer) => (answer.length >= 12 ? null : 'Make it at least 12 characters.'));
  const hash = await hashPassword(password);
  saveSettings(core, { institute, programmes: programmes.split(',').map((p) => p.trim()).filter(Boolean), officeNetworks: ['127.0.0.1/32', ...networks.split(',').map((n) => n.trim())] });
  core.db.tx(() => {
    if (!core.db.get(`SELECT 1 FROM teams`)) core.db.run(`INSERT INTO teams (id, name) VALUES (?, 'Admissions')`, newId('team'));
    core.db.run(`INSERT INTO users (id, name, email, role, password) VALUES (?, ?, ?, 'manager', ?)`, newId('usr'), name, email.toLowerCase(), hash);
  });
}
const address = await ask("This server's address on the office network", (answer) => (isIPv4(answer) || /^[a-z0-9][a-z0-9.-]*$/i.test(answer) ? null : 'Type an address like 192.168.1.10, or the computer name.'), card?.address);
read.close();

const { cert, key } = createCertificate(address);
writeFileSync(tlsFiles.key, key, { mode: 0o600 });
writeFileSync(tlsFiles.cert, cert);
console.log(`
${isNew ? 'EduCRM is set up.' : 'The certificate is renewed.'}

  1. Copy ${tlsFiles.cert} to each office PC and trust it there. On Windows, as administrator:
       certutil -addstore -f Root educrm.crt
  2. ${isNew ? 'Start EduCRM here' : 'Restart EduCRM'} with "npm start", then open https://${address}:4000 on the manager's PC.
`);
process.exit(0);
