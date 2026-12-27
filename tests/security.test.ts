import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { before, describe, test } from 'node:test';
import { DEFAULT_SETTINGS } from '../src/core/core.ts';
import { addTestLogins } from '../src/core/demo/logins.ts';
import type { BreakInResult, Gate, StudentDetail, StudentRow } from '../src/core/types.ts';
import { HOME, OFFICE, type Office, Pc, office, pc } from './harness.ts';

type List = { rows: StudentRow[]; total: number; next: number | null };
let o: Office;
let priya: Pc;
let arjun: Pc;
let kavita: Pc;
before(async () => {
  o = await office({ students: 120 });
  [priya, arjun, kavita] = [await pc(o, 'usr_priya'), await pc(o, 'usr_arjun'), await pc(o, 'usr_kavita')];
});

describe('only registered PCs on the office network', () => {
  test('home broadband is refused, even with a registered PC and a real sign-in', async () => {
    priya.ip = HOME;
    const answer = await priya.get('/api/students');
    priya.ip = OFFICE;
    assert.equal(answer.status, 403);
    assert.equal(answer.code, 'network');
  });

  test('a try from outside tells the manager, once an hour for each address', async () => {
    const told = (ip: string) => o.db.get<{ n: number }>(`SELECT COUNT(*) AS n FROM alerts WHERE kind = 'network' AND detail LIKE ?`, `%${ip}%`)!.n;
    const elsewhere = await pc(o, 'usr_priya');
    const from = async (ip: string) => {
      elsewhere.ip = ip;
      await elsewhere.get('/api/students');
      return told(ip);
    };
    assert.equal(await from('203.0.113.77'), 1);
    o.wait(20_000);
    assert.equal(await from('203.0.113.77'), 1, 'trying again does not fill the list');
    assert.equal(await from('203.0.113.78'), 1, 'another address is news');
    o.wait(61 * 60_000);
    assert.equal(await from('203.0.113.77'), 2, 'and so is the same one an hour later');
    o.wait(-61 * 60_000 - 20_000);
  });

  test('headers cannot fake an office address', async () => {
    priya.ip = HOME;
    const answer = await priya.send('GET', '/api/students', undefined, { ...(await priya.proof('GET', '/api/students')), 'x-forwarded-for': OFFICE, 'x-real-ip': OFFICE, forwarded: `for=${OFFICE}`, 'cf-connecting-ip': OFFICE });
    priya.ip = OFFICE;
    assert.equal(answer.code, 'network');
  });

  test('a proxy or tunnel pointed at the office side does not make the internet local', async () => {
    for (const header of ['x-forwarded-for', 'via', 'forwarded', 'cf-connecting-ip', 'x-real-ip']) {
      assert.equal((await priya.send('GET', '/api/students', undefined, { ...(await priya.proof('GET', '/api/students')), [header]: OFFICE })).code, 'network', header);
    }
  });

  test('a laptop nobody registered gets nothing', async () => {
    const stranger = new Pc(o);
    await stranger.register();
    assert.equal((await stranger.get('/api/students')).code, 'device-pending');
    stranger.id = 'dev_unknown';
    assert.equal((await stranger.get('/api/students')).code, 'device');
  });

  test('a new PC works only after a manager approves it, and stops when removed', async () => {
    const desk = new Pc(o);
    const { pairCode } = await desk.register('Desk 21');
    assert.match(pairCode!, /^[2-9A-Z]{3}-[2-9A-Z]{3}$/);
    assert.equal((await desk.post('/api/demo/sign-in', { userId: 'usr_neha' })).code, 'device-pending');
    assert.equal((await priya.post(`/api/devices/${desk.id}`, { action: 'approve' })).code, 'role');
    await kavita.post(`/api/devices/${desk.id}`, { action: 'approve' });
    await desk.signIn('usr_neha');
    assert.equal((await desk.get('/api/students')).status, 200);
    await kavita.post(`/api/devices/${desk.id}`, { action: 'remove' });
    assert.equal((await desk.get('/api/students')).code, 'device-revoked');
  });

  test('the setup code registers one PC and then dies', async () => {
    const first = new Pc(o);
    assert.equal((await first.register('Manager office', { setupCode: 'set-up1' })).pairCode, null);
    const second = new Pc(o);
    assert.equal((await second.register('Copycat', { setupCode: 'SET-UP1' })).status, 403);
  });

  test('a sign-in copied to another registered PC does not work', async () => {
    const other = await pc(o);
    other.token = kavita.token;
    assert.equal((await other.get('/api/students')).code, 'session');
  });

  test('a request cannot be replayed, altered or kept for later', async () => {
    const proof = await priya.proof('GET', '/api/me');
    assert.equal((await priya.send('GET', '/api/me', undefined, proof)).status, 200);
    assert.equal((await priya.send('GET', '/api/me', undefined, proof)).code, 'replay');
    assert.equal((await priya.send('GET', '/api/queue', undefined, await priya.proof('GET', '/api/me'))).code, 'proof');
    const twin = await priya.proof('GET', '/api/me');
    const both = await Promise.all([priya.send('GET', '/api/me', undefined, twin), priya.send('GET', '/api/me', undefined, twin)]);
    assert.deepEqual(both.map((a) => a.status).sort(), [200, 401], 'two copies sent at the same moment');
    const note = await priya.proof('POST', '/api/students/x/notes', '{"text":"a"}');
    assert.equal((await priya.send('POST', '/api/students/x/notes', { text: 'b' }, note)).code, 'proof');
    assert.equal((await priya.send('GET', '/api/me', undefined, await priya.proof('GET', '/api/me', '', o.core.now() - 5 * 60_000))).code, 'clock');
    assert.equal((await priya.send('GET', '/api/me', undefined, { 'x-device': priya.id, authorization: `Bearer ${priya.token}` })).code, 'proof');
  });

  test('the page outside the office learns nothing about the office', async () => {
    const outside = new Pc(o);
    outside.ip = HOME;
    const gate = (await outside.send<Gate>('GET', '/api/gate', undefined, {})).body;
    assert.deepEqual([gate.office, gate.device, gate.needsSetup, gate.demoAccounts, gate.demoPassword], [false, 'none', false, [], null]);
  });
});

describe('each role sees its own students', () => {
  test('a counsellor sees only students given to her', async () => {
    const { rows } = (await priya.get<List>('/api/students')).body;
    assert.ok(rows.length > 5);
    assert.ok(rows.every((s) => s.owner?.id === 'usr_priya'));
    const other = o.db.get<{ id: string }>(`SELECT id FROM students WHERE owner_id = 'usr_imran' LIMIT 1`)!.id;
    assert.equal((await priya.get(`/api/students/${other}`)).status, 404);
    assert.ok(o.db.get(`SELECT 1 FROM access_log WHERE action = 'student.denied' AND student_id = ? AND who = 'Priya Nair' AND ok = 0`, other), 'the refused try is on record');
    for (const [path, body] of [['notes', { text: 'x' }], ['stage', { stage: 'enrolled' }], ['messages', { channel: 'whatsapp', text: 'x' }], ['call', {}], ['video', {}], ['consent', { action: 'withdraw' }]] as const) {
      assert.equal((await priya.post(`/api/students/${other}/${path}`, body)).status, 404, path);
    }
  });

  test('a team lead sees one team and cannot reach into another', async () => {
    const { rows, total } = (await arjun.get<List>('/api/students')).body;
    assert.equal(total, o.db.get<{ n: number }>(`SELECT COUNT(*) AS n FROM students WHERE team_id = 'team_ug'`)!.n);
    assert.ok(rows.length);
    const mine = rows[0]!.id;
    assert.equal((await arjun.post(`/api/students/${mine}/assign`, { userId: 'usr_ritwik' })).status, 400);
    assert.equal((await arjun.post('/api/team/usr_ritwik', { available: false })).status, 404);
  });

  test('manager pages are closed to everyone else', async () => {
    for (const path of ['/api/log', '/api/security', '/api/devices', '/api/gateway']) {
      assert.equal((await priya.get(path)).code, 'role', path);
      assert.equal((await arjun.get(path)).code, 'role', path);
      assert.equal((await kavita.get(path)).status, 200, path);
    }
    assert.equal((await priya.post(`/api/students/${(await priya.get<List>('/api/students')).body.rows[0]!.id}/assign`, { userId: 'usr_neha' })).code, 'role');
  });
});

describe('contacts stay masked and nothing leaves in bulk', () => {
  test('no answer from any address holds a real number or email', async () => {
    const real = o.db.all<{ phone: string; email: string }>(`SELECT phone, email FROM demo_people`).flatMap((p) => [p.phone, p.phone.slice(3), p.email]);
    real.push('9876543210', '98765 43210');
    for (const who of [priya, arjun, kavita]) {
      const list = (await who.get<List>('/api/students')).body.rows;
      const paths = ['/api/me', '/api/queue', '/api/pipeline', '/api/options', '/api/templates', '/api/team', '/api/report', '/api/security', '/api/log', '/api/devices', '/api/gateway', '/api/allocation', '/api/students?q=a', '/api/students?sort=name', ...list.slice(0, 25).map((s) => `/api/students/${s.id}`)];
      for (const path of paths) {
        // Averages and timings end in digits like 3.0000000000195, which are nobody's number. Contacts are always quoted.
        const text = (await who.get(path)).text.replace(/:-?\d+\.\d+(e-\d+)?/g, ':0');
        for (const value of real) assert.ok(!text.includes(value), `${path} leaks ${value}`);
      }
    }
  });

  test('the database file holds no readable number, email or message', () => {
    const tables = o.db.all<{ name: string }>(`SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT IN ('demo_people', 'sqlite_stat1')`);
    const dump = tables.map(({ name }) => JSON.stringify(o.db.all(`SELECT * FROM ${name}`))).join('\n');
    for (const { phone, email } of o.db.all<{ phone: string; email: string }>(`SELECT phone, email FROM demo_people`)) {
      assert.ok(!dump.includes(phone.slice(3)) && !dump.includes(email));
    }
    assert.ok(!dump.includes('Scholarship ka kab tak pata chalega'));
  });

  test('stored contacts are opened in one place only', () => {
    const files = readdirSync('src', { recursive: true, encoding: 'utf8' }).filter((name) => /\.tsx?$/.test(name));
    const users = files.filter((name) => readFileSync(join('src', name), 'utf8').includes('openContact(')).map((name) => name.replaceAll('\\', '/'));
    assert.deepEqual(users.sort(), ['core/gateway/send.ts', 'core/vault.ts']);
  });

  test('a list never gives more than 50, whatever is asked', async () => {
    for (const limit of ['5000', '-1', 'abc', '51']) {
      assert.ok((await kavita.get<List>(`/api/students?limit=${limit}`)).body.rows.length <= 50, limit);
    }
  });

  test('every export address is refused, logged and raised to the manager', async () => {
    for (const path of ['/api/export', '/api/students/export', '/api/students.csv', '/api/download/all']) assert.equal((await kavita.get(path)).code, 'export', path);
    assert.equal(o.db.get<{ n: number }>(`SELECT COUNT(*) AS n FROM access_log WHERE action = 'export.blocked'`)!.n, 4);
    assert.ok(o.db.get(`SELECT 1 FROM alerts WHERE kind = 'export'`));
  });

  test('opening student after student locks the account until a lead unlocks it', async () => {
    const fresh = await office({ students: 700, settings: { limits: { ...DEFAULT_SETTINGS.limits, open: { counsellor: 12, lead: 120, manager: 200 } } } });
    const desk = await pc(fresh, 'usr_priya');
    const boss = await pc(fresh, 'usr_arjun');
    const ids = (await desk.get<List>('/api/students')).body.rows.map((s) => s.id);
    let opened = 0;
    for (const id of ids) {
      const { code } = await desk.get(`/api/students/${id}`);
      if (code === 'locked') break;
      opened += 1;
    }
    assert.equal(opened, 12);
    assert.equal((await desk.get('/api/queue')).status, 423);
    await boss.post('/api/team/usr_priya', { unlock: true });
    assert.equal((await desk.get('/api/queue')).status, 200);
  });

  test('paging through lists, or guessing numbers one by one, locks the account too', async () => {
    const small = await office({ students: 300, settings: { limits: { ...DEFAULT_SETTINGS.limits, list: { counsellor: 9, lead: 9, manager: 120 } } } });
    const boss = await pc(small, 'usr_kavita');
    const pages = [];
    for (let offset = 0; offset < 250; offset += 50) pages.push((await boss.get(`/api/students?sort=name&offset=${offset}`)).status);
    assert.deepEqual(pages, [200, 200, 423, 423, 423]);
    const guesser = await pc(small, 'usr_priya');
    let tried = 0;
    while (tried < 100 && (await guesser.get(`/api/students?q=${7_000_000_000 + tried}`)).status === 200) tried += 1;
    assert.equal(tried, 30);
    assert.match(small.db.get<{ detail: string }>(`SELECT detail FROM alerts WHERE kind = 'locked' ORDER BY at DESC, rowid DESC LIMIT 1`)!.detail, /^Looked up 31 numbers or emails in 10 minutes/);
  });

  test('copying a whole page is logged and raised to the manager', async () => {
    await arjun.post('/api/copied', { letters: 2400 });
    assert.ok(o.db.get(`SELECT 1 FROM alerts WHERE kind = 'copy' AND title = 'Arjun Mehta tried to copy a page of students'`));
    assert.ok(o.db.get(`SELECT 1 FROM access_log WHERE action = 'copy.blocked' AND who = 'Arjun Mehta' AND ok = 0`));
  });

  test('looking a student up by full number works without showing the number', async () => {
    const { student_id: id, phone } = o.db.get<{ student_id: string; phone: string }>(`SELECT d.* FROM demo_people d JOIN students s ON s.id = d.student_id WHERE s.owner_id = 'usr_priya' LIMIT 1`)!;
    const found = await priya.get<List>(`/api/students?q=${phone.slice(3)}`);
    assert.deepEqual(found.body.rows.map((s) => s.id), [id]);
    assert.ok(!o.db.get<{ detail: string }>(`SELECT detail FROM access_log WHERE action = 'students.search' ORDER BY seq DESC LIMIT 1`)!.detail.includes(phone.slice(3)));
  });
});

describe('every view is logged, and the log cannot be changed', () => {
  test('opening a student writes who, when, which PC and which student', async () => {
    const id = (await arjun.get<List>('/api/students')).body.rows[3]!.id;
    o.wait(61_000); // a second look within a minute counts as the same view
    await arjun.get(`/api/students/${id}`);
    const entry = o.db.get<{ who: string; device: string; ip: string }>(`SELECT who, device, ip FROM access_log WHERE action = 'student.open' AND student_id = ? ORDER BY seq DESC LIMIT 1`, id)!;
    assert.deepEqual({ ...entry }, { who: 'Arjun Mehta', device: 'Test PC', ip: OFFICE });
    const seen = await arjun.get<{ who: string }[]>(`/api/students/${id}/seen-by`);
    assert.ok(seen.body.some((s) => s.who === 'Arjun Mehta'));
  });

  test('if the log cannot be written, the student is not shown', async () => {
    const id = (await kavita.get<List>('/api/students?sort=name')).body.rows.at(-1)!.id; // one she has not opened yet
    o.db.exec(`CREATE TRIGGER disk_full BEFORE INSERT ON access_log BEGIN SELECT RAISE(ABORT, 'disk full'); END`);
    const quiet = console.error;
    console.error = () => undefined;
    const answers = [await kavita.get(`/api/students/${id}`), await kavita.get(`/api/students/${id}`)];
    console.error = quiet;
    o.db.exec('DROP TRIGGER disk_full');
    for (const answer of answers) {
      assert.equal(answer.status, 500);
      assert.ok(!answer.text.includes('contacts'));
    }
  });

  test('the database refuses to change or delete an entry', () => {
    assert.throws(() => o.db.run(`UPDATE access_log SET who = 'Nobody' WHERE seq = 1`), /cannot be changed/);
    assert.throws(() => o.db.run(`DELETE FROM access_log WHERE seq = 1`), /cannot be deleted/);
  });

  test('a change made behind the database is found at the exact entry', async () => {
    const own = await office({ students: 10 });
    assert.equal(own.core.log.verify().ok, true);
    own.db.exec('DROP TRIGGER access_log_no_update; DROP TRIGGER access_log_no_delete');
    own.db.run(`UPDATE access_log SET who = 'Nobody' WHERE seq = 40`);
    assert.equal(own.core.log.verify().firstBad, 40);
    const other = await office({ students: 10 });
    other.db.exec('DROP TRIGGER access_log_no_delete');
    other.db.run(`DELETE FROM access_log WHERE seq = 25`);
    assert.equal(other.core.log.verify().firstBad, 25);
  });

  test('cutting off the newest entries is noticed as well', async () => {
    const own = await office({ students: 10 });
    const { entries } = own.core.log.verify();
    own.db.exec('DROP TRIGGER access_log_no_delete');
    own.db.run(`DELETE FROM access_log WHERE seq > ?`, entries - 3);
    assert.deepEqual([own.core.log.verify().ok, own.core.log.verify().firstBad], [false, entries - 2]);
    own.db.run(`DELETE FROM access_log`);
    assert.equal(own.core.log.verify().ok, false, 'nor can the whole log go');
  });
});

test('the break-in checks on the Security page all hold, and clean up after themselves', async () => {
  const before = o.db.get<{ users: number; devices: number; alerts: number }>(`SELECT (SELECT COUNT(*) FROM users) AS users, (SELECT COUNT(*) FROM devices) AS devices, (SELECT COUNT(*) FROM alerts) AS alerts`);
  const { body } = await kavita.post<BreakInResult[]>('/api/break-in');
  assert.equal(body.length, 15);
  for (const result of body) assert.ok(result.blocked, `${result.title}: ${result.answer}`);
  assert.deepEqual(o.db.get(`SELECT (SELECT COUNT(*) FROM users) AS users, (SELECT COUNT(*) FROM devices) AS devices, (SELECT COUNT(*) FROM alerts) AS alerts`), before);
});

test('a real alert still comes through while the break-in test runs', async () => {
  const count = () => o.db.get<{ n: number }>(`SELECT COUNT(*) AS n FROM alerts WHERE kind = 'export' AND user_id = 'usr_arjun'`)!.n;
  const before = count();
  await Promise.all([kavita.post('/api/break-in'), arjun.get('/api/students/export')]);
  assert.equal(count(), before + 1);
});

test('passwords: wrong ones are refused and five in a row make that name wait', async () => {
  const added = await kavita.post<{ id: string }>('/api/people', { name: 'Test Person', email: 'test@tamarind.example', role: 'counsellor', team: 'Undergraduate', programmes: ['BBA'], languages: 'English, Hindi', deskPhone: '0000099123', password: 'correct horse battery' });
  assert.equal(added.status, 200);
  const desk = await pc(o);
  assert.equal((await desk.post('/api/sign-in', { email: 'test@tamarind.example', password: 'correct horse battery' })).status, 200);
  for (let i = 0; i < 5; i += 1) assert.equal((await desk.post('/api/sign-in', { email: 'test@tamarind.example', password: 'guess' })).code, 'password');
  assert.equal((await desk.post('/api/sign-in', { email: 'test@tamarind.example', password: 'correct horse battery' })).code, 'slow-down');

  // The demo's test logins go through this same door.
  await addTestLogins(o.core);
  const gate = (await desk.get<Gate>('/api/gate')).body;
  for (const { email } of gate.demoAccounts) assert.equal((await desk.post('/api/sign-in', { email, password: gate.demoPassword })).status, 200);
});

test('someone who leaves is shut out at once and their students go to colleagues', async () => {
  const own = await office({ students: 200 });
  const boss = await pc(own, 'usr_kavita');
  const lead = await pc(own, 'usr_arjun');
  const desk = await pc(own, 'usr_priya');
  const open = () => own.db.get<{ n: number }>(`SELECT COUNT(*) AS n FROM students WHERE owner_id = 'usr_priya' AND stage NOT IN ('enrolled', 'lost')`)!.n;
  const before = open();
  assert.ok(before > 5);
  assert.equal((await lead.post('/api/people/usr_priya/left')).code, 'role', 'only a manager closes accounts');
  assert.equal((await boss.post('/api/people/usr_kavita/left')).status, 404, 'and never their own');
  assert.equal((await boss.post<{ moved: number }>('/api/people/usr_priya/left')).body.moved, before);
  assert.equal(open(), 0);
  assert.equal((await desk.get('/api/queue')).status, 401);
  assert.equal((await desk.post('/api/demo/sign-in', { userId: 'usr_priya' })).status, 423);
  const reason = own.db.get<{ meta: string }>(`SELECT meta FROM events WHERE kind = 'assigned' ORDER BY at DESC, rowid DESC LIMIT 1`)!.meta;
  assert.match(reason, /Priya has left\./);
});

test('consent: a student who says stop disappears from staff and is erased after a year', async () => {
  const id = (await priya.get<List>('/api/students?sort=name')).body.rows[0]!.id;
  await priya.post(`/api/students/${id}/consent`, { action: 'withdraw' });
  const imran = await pc(o, 'usr_imran');
  const denied = () => o.db.get<{ n: number }>(`SELECT COUNT(*) AS n FROM access_log WHERE action = 'student.denied' AND student_id = ?`, id)!.n;
  for (const [who, code] of [[priya, 'stopped'], [arjun, 'stopped'], [imran, 'missing']] as const) {
    const answer = await who.get<{ code: string }>(`/api/students/${id}`);
    assert.deepEqual([answer.status, answer.body.code], [404, code], 'only the people who had this student are told why');
  }
  assert.equal(denied(), 1, 'a screen that was already open is not logged as a break-in attempt');
  const seen = (await kavita.get<StudentDetail>(`/api/students/${id}`)).body;
  assert.equal(seen.consent, 'withdrawn');
  assert.equal((await kavita.post(`/api/students/${id}/messages`, { channel: 'whatsapp', templateId: 'follow_up' })).code, 'consent');
  assert.equal((await kavita.post(`/api/students/${id}/call`)).code, 'consent');
  const { eraseDue } = await import('../src/core/gateway/receive.ts');
  assert.equal(eraseDue(o.core), 0);
  o.db.run(`UPDATE students SET erase_after = ? WHERE id = ?`, o.core.now() - 1, id);
  assert.equal(eraseDue(o.core), 1);
  assert.equal(o.db.get<{ n: number }>(`SELECT COUNT(*) AS n FROM contacts WHERE student_id = ?`, id)!.n, 0);
  assert.equal(o.db.get<{ n: number }>(`SELECT COUNT(*) AS n FROM events WHERE student_id = ? AND body IS NOT NULL`, id)!.n, 0);
  assert.ok(o.db.get(`SELECT 1 FROM access_log WHERE student_id = ?`, id), 'the log outlives the record');
  assert.equal(o.core.log.verify().ok, true);
});
