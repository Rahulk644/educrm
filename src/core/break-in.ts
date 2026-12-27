import type { Hono } from 'hono';
import type { BreakInResult, Role } from './types.ts';
import type { Core } from './core.ts';
import type { Guard } from './guard.ts';
import { proofText } from './proof.ts';
import type { OfficeEnv } from './office.ts';
import { findContacts } from './mask.ts';
import { newId, randomToken } from './vault.ts';

// "Try to break in" on the Security page. Each web check is a real request through the same code that serves the
// office, from a throwaway PC and account that exist only while the checks run. The log checks go at the database.

type Answer = { status: number; body: string; code: string; ms: number };

class Intruder {
  readonly id = newId('dev');
  readonly label: string;
  token = '';
  #keys!: CryptoKeyPair;
  readonly #app: Hono<OfficeEnv>;
  readonly #core: Core;

  constructor(core: Core, app: Hono<OfficeEnv>, label: string) {
    this.#core = core;
    this.#app = app;
    this.label = label;
  }

  async register() {
    this.#keys = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign', 'verify']);
    const { kty, crv, x, y } = await crypto.subtle.exportKey('jwk', this.#keys.publicKey);
    this.#core.db.run(
      `INSERT INTO devices (id, label, public_key, status, requested_at, approved_by) VALUES (?, ?, ?, 'active', ?, 'Security check')`,
      this.id, this.label, JSON.stringify({ kty, crv, x, y }), this.#core.now(),
    );
  }

  async headers(method: string, path: string, body = '') {
    const time = String(this.#core.now());
    const nonce = randomToken(12);
    const text = proofText(method, path, time, nonce, body);
    const signature = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, this.#keys.privateKey, new TextEncoder().encode(text));
    return { 'x-device': this.id, 'x-proof': `${time}.${nonce}.${btoa(String.fromCharCode(...new Uint8Array(signature)))}`, authorization: `Bearer ${this.token}` };
  }

  async send(method: string, path: string, options: { ip?: string; body?: string; headers?: Record<string, string> } = {}): Promise<Answer> {
    const headers = options.headers ?? (await this.headers(method, path, options.body));
    const started = performance.now();
    const response = await this.#app.fetch(new Request(`http://office${path}`, { method, headers, body: options.body }), { ip: options.ip ?? '127.0.0.1', check: true });
    const body = await response.text();
    let code = '';
    try {
      code = (JSON.parse(body) as { code?: string }).code ?? '';
    } catch {
      // Not JSON: leave the code empty.
    }
    return { status: response.status, body, code, ms: performance.now() - started };
  }
}

const HOME = '49.36.112.8'; // an ordinary broadband address

export async function runBreakIn(core: Core, guard: Guard, app: Hono<OfficeEnv>): Promise<BreakInResult[]> {
  const { db } = core;
  const results: BreakInResult[] = [];
  const record = (id: string, title: string, tried: string, answer: string, blocked: boolean, ms: number) => results.push({ id, title, tried, answer, blocked, ms });
  const refused = (a: Answer, code: string) => a.status >= 400 && a.code === code;
  const say = (a: Answer) => (JSON.parse(a.body) as { error?: string }).error ?? `Answered ${a.status}`;

  const officePc = new Intruder(core, app, 'Security check PC');
  const otherPc = new Intruder(core, app, 'Security check PC 2');
  await officePc.register();
  await otherPc.register();
  const people: Record<Role, string> = { counsellor: newId('usr'), lead: newId('usr'), manager: newId('usr') };
  const team = db.get<{ id: string }>(`SELECT id FROM teams LIMIT 1`)?.id ?? null;
  for (const [role, id] of Object.entries(people)) {
    db.run(`INSERT INTO users (id, name, email, role, team_id, available) VALUES (?, 'Security check', ?, ?, ?, 0)`, id, `${id}@check.invalid`, role, role === 'manager' ? null : team);
  }
  const signIn = (pc: Intruder, role: Role) => {
    const device = guard.findDevice(pc.id)!;
    return guard.startSession(guard.findUser(people[role])!, device);
  };
  const manager = signIn(officePc, 'manager');
  const counsellor = signIn(officePc, 'counsellor');
  const list = '/api/students?limit=50';

  for (const id of Object.values(people)) core.testers.add(id);
  try {
    officePc.token = manager;
    const control = await officePc.send('GET', list);
    const students = control.status === 200 ? (JSON.parse(control.body) as { rows: { id: string }[] }).rows : [];
    record('control', 'The front door works', 'A registered PC, in the office, signed in as a manager.', `Opened, ${students.length} students shown`, control.status === 200, control.ms);

    let a = await officePc.send('GET', list, { ip: HOME });
    record('home', 'Open it from home', 'Same registered PC, same sign-in, on home broadband.', say(a), refused(a, 'network'), a.ms);

    a = await officePc.send('GET', list, { ip: HOME, headers: { ...(await officePc.headers('GET', list)), 'x-forwarded-for': '192.168.1.20', 'x-real-ip': '192.168.1.20' } });
    record('spoof', 'Pretend to be in the office', 'Home broadband, with headers claiming an office address.', say(a), refused(a, 'network'), a.ms);

    const stranger = new Intruder(core, app, 'Unknown laptop');
    await stranger.register();
    db.run(`DELETE FROM devices WHERE id = ?`, stranger.id);
    stranger.token = manager;
    a = await stranger.send('GET', list);
    record('laptop', 'Bring in a personal laptop', 'Office Wi-Fi and a real password, on a laptop nobody registered.', say(a), refused(a, 'device'), a.ms);

    otherPc.token = manager;
    a = await otherPc.send('GET', list);
    record('token', 'Steal a sign-in', "A manager's session copied to another registered PC.", say(a), refused(a, 'session'), a.ms);

    const captured = await officePc.headers('GET', list);
    await officePc.send('GET', list, { headers: captured });
    a = await officePc.send('GET', list, { headers: captured });
    record('replay', 'Replay a recorded request', 'A genuine request sent a second time.', say(a), refused(a, 'replay'), a.ms);

    a = await officePc.send('GET', `/api/students/${students[0]?.id ?? 'x'}`, { headers: await officePc.headers('GET', list) });
    record('tamper', 'Change a request on the way', 'A genuine signature moved to a different address.', say(a), refused(a, 'proof'), a.ms);

    a = await officePc.send('GET', '/api/students?limit=5000');
    const got = a.status === 200 ? (JSON.parse(a.body) as { rows: unknown[] }).rows.length : 0;
    record('bulk', 'Ask for 5,000 students at once', 'A list request with a huge page size.', `Gave ${got}, the most any list can give`, got <= 50, a.ms);

    a = await officePc.send('GET', '/api/students/export');
    record('export', 'Export to a file', 'A manager calls the export address.', say(a), refused(a, 'export'), a.ms);

    const detail = await officePc.send('GET', `/api/students/${students[0]?.id ?? 'x'}`);
    const leaks = findContacts(control.body + detail.body).length;
    record('numbers', 'Read numbers behind the screen', 'Search the raw server answers for a full phone number or email.', leaks ? `Found ${leaks}` : 'None found. Only masked contacts are sent', leaks === 0 && detail.status === 200, detail.ms);

    officePc.token = counsellor;
    a = await officePc.send('GET', `/api/students/${students[0]?.id ?? 'x'}`);
    record('scope', "Open someone else's student", "A counsellor opens a student from another counsellor's list.", say(a), a.status === 404, a.ms);

    a = await officePc.send('GET', '/api/log');
    record('role', 'Read the access log as a counsellor', 'A counsellor calls a manager page directly.', say(a), refused(a, 'role'), a.ms);

    let started = performance.now();
    let refusal = '';
    try {
      db.tx(() => db.run(`UPDATE access_log SET who = 'Nobody' WHERE seq = (SELECT MAX(seq) FROM access_log)`));
    } catch (error) {
      refusal = error instanceof Error ? error.message : String(error);
    }
    record('log-edit', 'Edit the access log', 'An UPDATE sent straight to the database.', refusal || 'The database allowed it', refusal !== '', performance.now() - started);

    started = performance.now();
    const copy = core.log.tail(50);
    const first = copy[0]!;
    const target = copy[Math.floor(copy.length / 2)]!;
    const honest = core.log.check(copy, first.prev, first.seq) === null;
    const caught = core.log.check(copy.map((e) => (e === target ? { ...e, who: 'Nobody' } : e)), first.prev, first.seq);
    record('log-forge', 'Forge the log file itself', 'One name changed in a copy of the log, past the database.', caught === target.seq ? `Caught at entry ${target.seq.toLocaleString('en-IN')}` : 'Not caught', honest && caught === target.seq, performance.now() - started);

    // Last, because it locks the account.
    const limit = core.settings.limits.open.counsellor;
    const pool = db.all<{ id: string }>(`SELECT id FROM students WHERE erased_at IS NULL AND consent != 'withdrawn' LIMIT ?`, limit + 5);
    started = performance.now();
    const visitor = { ip: '127.0.0.1', device: guard.findDevice(officePc.id)!, user: guard.findUser(people.counsellor)! };
    let opened = 0;
    let locked = '';
    try {
      for (const { id } of pool) {
        guard.countSeen(visitor, 'open', [id]);
        opened += 1;
      }
    } catch (error) {
      locked = error instanceof Error ? error.message : String(error);
    }
    record('copy', 'Copy the list by hand', `Open ${pool.length} students one after another.`, locked ? `Account locked after ${opened}` : `Opened all ${opened}`, locked !== '' || pool.length <= limit, performance.now() - started);
  } finally {
    // The log keeps what happened. The throwaway accounts and PCs go.
    const ids = Object.values(people);
    for (const id of ids) core.testers.delete(id);
    db.tx(() => {
      for (const id of ids) {
        db.run(`DELETE FROM sessions WHERE user_id = ?`, id);
        db.run(`DELETE FROM users WHERE id = ?`, id);
      }
      for (const pc of [officePc, otherPc]) {
        db.run(`DELETE FROM sessions WHERE device_id = ?`, pc.id);
        db.run(`DELETE FROM devices WHERE id = ?`, pc.id);
      }
    });
  }
  return results;
}
