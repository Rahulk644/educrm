import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { X509Certificate, randomBytes } from 'node:crypto';
import { backup, restore } from '../src/server/backup.ts';
import { createCertificate } from '../src/server/certificate.ts';
import { openDb } from '../src/server/sqlite.ts';

// Starts the real server on real ports and looks at it from outside.

const folder = mkdtempSync(join(tmpdir(), 'educrm-test-'));
const [office, gateway, home] = [4700, 4701, 4702];
const at = (port: number, path = '/', init?: RequestInit) => fetch(`http://127.0.0.1:${port}${path}`, init);
let server: ChildProcess;
const built = existsSync('dist/office/index.html') && existsSync('dist/public/student.html');

before(async () => {
  if (!built) return;
  server = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', 'src/server/index.ts', '--demo'], {
    env: { ...process.env, EDUCRM_DATA: folder, OFFICE_PORT: String(office), GATEWAY_PORT: String(gateway), HOME_PORT: String(home), DEMO_STUDENTS: '10' }, stdio: ['ignore', 'pipe', 'inherit'],
  });
  await new Promise<void>((ready) => server.stdout!.on('data', (text: Buffer) => String(text).includes('EduCRM is running') && ready()));
});
after(() => {
  server?.kill('SIGTERM');
  rmSync(folder, { recursive: true, force: true });
});

test('the office port serves the screens and allows them to talk to nobody else', { skip: !built && 'run npm run build first' }, async () => {
  const page = await at(office);
  assert.equal(page.status, 200);
  const policy = page.headers.get('content-security-policy')!;
  assert.match(policy, /default-src 'none'/);
  assert.match(policy, /frame-ancestors 'none'/);
  assert.equal((await at(office, '/api/students')).status, 401);
  const relayed = await at(office, '/api/gate', { headers: { 'x-forwarded-for': '192.168.1.20' } });
  assert.equal(((await relayed.json()) as { office: boolean }).office, false, 'a tunnel on this machine is not the office');
  const flood = await at(office, '/api/devices/request', { method: 'POST', body: new Blob(['x'.repeat(70_000)]).stream(), duplex: 'half' } as RequestInit);
  assert.equal(flood.status, 413, 'the size limit holds without a content-length header');
  assert.equal((await at(office, '/../../package.json')).headers.get('content-type'), 'text/html; charset=utf-8', 'unknown paths get the app, never a file');
});

test('the public port has no office pages and no office API', { skip: !built }, async () => {
  assert.equal((await at(gateway, '/gw/health')).status, 200);
  for (const path of ['/api/students', '/api/gate', '/sim/newcomer']) {
    const answer = await at(gateway, path);
    assert.match(answer.headers.get('content-type')!, /text\/html/, path);
    assert.ok(!(await answer.text()).includes('demoAccounts'));
  }
});

test('the same server refuses the same PC when it is at home', { skip: !built }, async () => {
  const gate = (await (await at(home, '/api/gate')).json()) as { office: boolean };
  assert.equal(gate.office, false);
  assert.equal((await at(home, '/api/students')).status, 403);
  assert.equal((await at(home, '/sim/phone/x')).status, 403);
});

test('keys and data are readable by the server account only', { skip: !built || process.platform === 'win32' }, async () => {
  const { statSync } = await import('node:fs');
  assert.equal(statSync(join(folder, 'master.key')).mode & 0o077, 0);
});

test('the certificate from setup fits this server and vouches for nothing else', async () => {
  const { cert } = createCertificate('192.168.1.10');
  const parsed = new X509Certificate(cert);
  assert.equal(parsed.ca, false);
  assert.equal(parsed.checkIP('192.168.1.10'), '192.168.1.10');
  assert.equal(parsed.checkIP('192.168.1.11'), undefined);
  assert.equal(parsed.checkHost('example.com'), undefined);
  assert.ok(parsed.verify(parsed.publicKey));
  const { createServer, get } = await import('node:https');
  const own = createCertificate('127.0.0.1');
  const server = createServer(own, (_, answer) => answer.end('ok')).listen(4711, '127.0.0.1');
  const ask = (ca: string) => new Promise<string>((done) => get({ host: '127.0.0.1', port: 4711, ca, agent: false }, (answer) => answer.on('data', (d: Buffer) => done(String(d)))).on('error', (e) => done(e.message)));
  assert.equal(await ask(own.cert), 'ok');
  assert.match(await ask(cert), /self-signed certificate/, 'a PC that does not trust it refuses');
  server.close();
});

test('a backup is unreadable without the key and whole with it', () => {
  const dir = mkdtempSync(join(tmpdir(), 'educrm-backup-'));
  const db = openDb(join(dir, 'live.db'));
  db.exec(`CREATE TABLE notes (text TEXT); INSERT INTO notes VALUES ('Aditi, 98765 43210')`);
  const key = new Uint8Array(randomBytes(32));
  const { target } = backup(db, key, join(dir, 'backups'));
  assert.ok(!readFileSync(target).includes('Aditi'));
  assert.throws(() => restore(target, new Uint8Array(randomBytes(32)), join(dir, 'wrong.db')));
  restore(target, key, join(dir, 'restored.db'));
  const back = openDb(join(dir, 'restored.db'));
  assert.equal(back.get<{ text: string }>('SELECT text FROM notes')!.text, 'Aditi, 98765 43210');
  back.close();
  db.close();
  rmSync(dir, { recursive: true, force: true });
});
