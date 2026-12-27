// npm run load-test -- 200 60
// Puts a real office on the real server: one signed-in PC per counsellor, each with a live feed open and
// working faster than a person does. Prints response times and what the server used while it ran.

import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { cpus, tmpdir } from 'node:os';
import { join } from 'node:path';
import { createCore } from '../src/core/core.ts';
import { seed } from '../src/core/demo/seed.ts';
import { demoProviders } from '../src/core/demo/simulator.ts';
import { proofText } from '../src/core/proof.ts';
import { newId, randomToken, sha256Hex } from '../src/core/vault.ts';
import { openDb } from '../src/server/sqlite.ts';

const seats = Number(process.argv[2] ?? 200);
const seconds = Number(process.argv[3] ?? 60);
const pauseMs = 5000; // average gap between one person's clicks
const port = 4600;

type Pc = { id: string; key: CryptoKey; token: string; students: string[] };
const folder = mkdtempSync(join(tmpdir(), 'educrm-load-'));
// Whatever goes wrong, neither the server nor its data stays behind.
process.on('exit', () => rmSync(folder, { recursive: true, force: true, maxRetries: 3 }));
process.on('SIGINT', () => process.exit(130));
const master = randomBytes(32);
writeFileSync(join(folder, 'master.key'), master.toString('hex'));

const db = openDb(join(folder, 'educrm.db'));
const core = createCore({ db, masterKey: new Uint8Array(master), providers: demoProviders(() => randomToken(16)), publicUrl: 'http://localhost', demo: true });
await seed(core, { students: seats * 70 });
const pcs: Pc[] = [];
for (let i = 0; i < seats; i += 1) {
  const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const { kty, crv, x, y } = await crypto.subtle.exportKey('jwk', pair.publicKey);
  pcs.push({ id: newId('dev'), key: pair.privateKey, token: randomToken(), students: [] });
  const user = `usr_load${i}`;
  db.tx(() => {
    db.run(`INSERT INTO users (id, name, email, role, team_id, desk_phone) VALUES (?, ?, ?, 'counsellor', 'team_ug', NULL)`, user, `Counsellor ${i + 1}`, `${user}@load.invalid`);
    db.run(`INSERT INTO devices (id, label, public_key, status, requested_at, approved_by) VALUES (?, ?, ?, 'active', 0, 'Seed')`, pcs[i]!.id, `Desk ${i + 1}`, JSON.stringify({ kty, crv, x, y }));
    db.run(`INSERT INTO sessions (token_hash, user_id, device_id, created_at, seen_at) VALUES (?, ?, ?, ?, ?)`, sha256Hex(pcs[i]!.token), user, pcs[i]!.id, Date.now(), Date.now());
  });
}
db.run(`UPDATE students SET owner_id = 'usr_load' || (rowid % CAST(? AS INTEGER)), team_id = 'team_ug'`, seats);
for (const [i, pc] of pcs.entries()) pc.students = db.all<{ id: string }>(`SELECT id FROM students WHERE owner_id = ? LIMIT 38`, `usr_load${i}`).map((s) => s.id);
const count = (table: string) => db.get<{ n: number }>(`SELECT COUNT(*) AS n FROM ${table}`)!.n;
const size = { students: count('students'), events: count('events') };
db.close();

// The server reports on itself twice a second, so this runs the same on Linux, macOS and Windows.
const report = 'data:text/javascript,setInterval(()=>process.send({cpu:process.cpuUsage(),rss:process.memoryUsage.rss()}),500).unref()';
const server = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', '--import', report, 'src/server/index.ts', '--demo'], {
  env: { ...process.env, EDUCRM_DATA: folder, OFFICE_PORT: String(port), GATEWAY_PORT: String(port + 1), HOME_PORT: String(port + 2) }, stdio: ['ignore', 'ignore', 'inherit', 'ipc'],
});
const used = { cpuMs: 0, peakMb: 0 };
server.on('message', (now: { cpu: NodeJS.CpuUsage; rss: number }) => {
  used.cpuMs = (now.cpu.user + now.cpu.system) / 1000;
  used.peakMb = Math.max(used.peakMb, now.rss / 1024 / 1024);
});
process.prependListener('exit', () => server.kill());
const base = `http://127.0.0.1:${port}`;
for (let i = 0; i < 100; i += 1) {
  if (await fetch(`${base}/api/gate`).then(() => true, () => false)) break;
  await new Promise((done) => setTimeout(done, 100));
}

const times = new Map<string, number[]>();
let failed = 0;
async function send(pc: Pc, name: string, method: string, path: string, body = '') {
  const time = String(Date.now());
  const nonce = randomToken(12);
  const signature = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, pc.key, new TextEncoder().encode(proofText(method, path, time, nonce, body)));
  const headers = { 'x-device': pc.id, 'x-proof': `${time}.${nonce}.${Buffer.from(signature).toString('base64')}`, authorization: `Bearer ${pc.token}` };
  const started = performance.now();
  const response = await fetch(base + path, { method, headers, body: body || undefined });
  if (name === 'live feed') return response;
  await response.arrayBuffer();
  if (!response.ok) failed += 1;
  times.set(name, [...(times.get(name) ?? []), performance.now() - started]);
  return response;
}

const one = <T>(list: T[]) => list[Math.floor(Math.random() * list.length)]!;
const stopAt = Date.now() + seconds * 1000;
const begun = { cpuMs: used.cpuMs, at: Date.now() };
const feeds = new AbortController();

await Promise.all(pcs.map(async (pc) => {
  await new Promise((done) => setTimeout(done, Math.random() * pauseMs));
  void send(pc, 'live feed', 'GET', '/api/stream').then(async (r) => { for await (const _ of r!.body!) if (feeds.signal.aborted) break; }).catch(() => undefined);
  while (Date.now() < stopAt) {
    const roll = Math.random();
    const student = one(pc.students);
    if (roll < 0.4) await send(pc, 'open a student', 'GET', `/api/students/${student}`);
    else if (roll < 0.62) await send(pc, 'my day', 'GET', '/api/queue');
    else if (roll < 0.74) await send(pc, 'send WhatsApp', 'POST', `/api/students/${student}/messages`, JSON.stringify({ channel: 'whatsapp', templateId: 'follow_up' }));
    else if (roll < 0.82) await send(pc, 'save a note', 'POST', `/api/students/${student}/notes`, JSON.stringify({ text: 'Called, father will decide by Monday.' }));
    else if (roll < 0.9) await send(pc, 'list students', 'GET', '/api/students?sort=recent');
    else if (roll < 0.95) await send(pc, 'search', 'GET', `/api/students?q=${one(['ad', 'sha', 'pat', 'kum', 'ri'])}`);
    else await send(pc, 'pipeline', 'GET', '/api/pipeline');
    await new Promise((done) => setTimeout(done, pauseMs * (0.4 + 1.2 * Math.random())));
  }
}));
const share = ((used.cpuMs - begun.cpuMs) / (Date.now() - begun.at)) * 100;
feeds.abort();

const at = (list: number[], p: number) => list.sort((a, b) => a - b)[Math.min(list.length - 1, Math.floor(list.length * p))]!;
const all = [...times.values()].flat();
console.log(`\n${seats} counsellors, ${size.students.toLocaleString('en-IN')} students, ${size.events.toLocaleString('en-IN')} timeline events, ${seconds} s`);
console.log(`Machine: ${cpus().length} x ${cpus()[0]?.model}, client and server on the same machine\n`);
console.table(Object.fromEntries([...times, ['everything', all] as const].map(([name, list]) => [name, { requests: list.length, 'typical ms': +at(list, 0.5).toFixed(1), '95% under ms': +at(list, 0.95).toFixed(1), '99% under ms': +at(list, 0.99).toFixed(1) }])));
console.log(`Failed: ${failed}   Requests a second: ${(all.length / seconds).toFixed(1)}   Server: ${share.toFixed(0)}% of one core, ${used.peakMb.toFixed(0)} MB memory at most`);
server.kill('SIGTERM');
await new Promise((done) => server.once('exit', done));
console.log(`Database after the run: ${(statSync(join(folder, 'educrm.db')).size / 1024 / 1024).toFixed(0)} MB`);
process.exit(0);
