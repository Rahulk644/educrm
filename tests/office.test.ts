import assert from 'node:assert/strict';
import { before, test } from 'node:test';
import type { DeviceRow, LogEntry, Me, QueueItem, Report, StudentDetail, StudentRow, TeamMember } from '../src/core/types.ts';
import { receive } from '../src/core/gateway/receive.ts';
import { raiseAlert } from '../src/core/guard.ts';
import { api, whenShutOut } from '../src/web/api.ts';
import { setTransport, transport } from '../src/web/transport.ts';
import { type Office, Pc, demoPhone, office, pc } from './harness.ts';

// What the office screens rely on: right answers, and a log that says what really happened.

let o: Office;
let priya: Pc;
let arjun: Pc;
let kavita: Pc;
before(async () => {
  o = await office({ students: 60 });
  [priya, arjun, kavita] = [await pc(o, 'usr_priya'), await pc(o, 'usr_arjun'), await pc(o, 'usr_kavita')];
});
const lastLog = async (action: string) => (await kavita.get<LogEntry[]>('/api/log')).body.find((entry) => entry.action === action)!;

test('an address with nothing after the "?", or with a space in it, is still signed correctly', async () => {
  for (const path of ['/api/students?', '/api/students?q=Aditi Sharma', '/api/students?programme=B.Com (Hons)', '/api/students?q=अदिति']) {
    assert.equal((await priya.get(path)).status, 200, path);
  }
});

test('a PC that is refused asks once what is wrong, and never goes round in circles', async () => {
  const real = transport();
  const asked: string[] = [];
  const refuse = async (path: string) => {
    asked.push(path);
    return Response.json({ error: "This PC's clock is wrong.", code: 'clock' }, { status: 401 });
  };
  setTransport({ office: refuse, gateway: refuse });
  // What the app does when it is refused: it looks up who is signed in, and is refused again.
  whenShutOut(() => void api('GET', '/api/me', undefined, { quiet: true }).catch(() => undefined));
  await assert.rejects(api('GET', '/api/queue'), { code: 'clock' });
  await new Promise((done) => setTimeout(done, 50));
  assert.deepEqual(asked, ['/api/queue', '/api/me']);
  whenShutOut(() => undefined);
  setTransport(real);
});

test('a record keeps only values that fit it', async () => {
  const id = (await priya.get<{ rows: StudentRow[] }>('/api/students')).body.rows[0]!.id;
  const patch = (body: object) => priya.send('PATCH', `/api/students/${id}`, body);
  const saved = async () => (await priya.get<StudentDetail>(`/api/students/${id}`)).body;
  const name = (await saved()).name;
  for (const bad of [{ name: null }, { name: '  ' }, { name: 5 }, { city: { a: 1 } }, { followUpAt: 'tomorrow' }, { followUpAt: true }, { owner: 'usr_neha' }, {}]) {
    assert.equal((await patch(bad)).status, 400, JSON.stringify(bad));
  }
  assert.equal((await saved()).name, name);
  assert.equal((await patch({ city: ' Mysuru ', owner: 'usr_neha' })).status, 200);
  assert.equal((await saved()).city, 'Mysuru');
  assert.deepEqual((await lastLog('student.edit')).detail, { fields: ['city'] }, 'the log lists what was saved, not what was sent');
  assert.equal((await patch({ city: null })).status, 200);
  assert.equal((await saved()).city, null);
});

test("a walk-in who belongs to a colleague: the desk learns whose student it is, not what the record says", async () => {
  const phone = demoPhone(81001);
  const add = (desk: Pc) => desk.post<{ id: string; isNew: boolean; token: number; owner: string; canOpen: boolean }>('/api/students', { name: 'Desk Visitor', phone, programme: 'BBA', here: true, consent: true });
  const first = (await add(priya)).body;
  o.db.run(`UPDATE students SET owner_id = 'usr_neha' WHERE id = ?`, first.id);
  const again = (await add(priya)).body;
  assert.deepEqual([again.id, again.isNew, again.owner, again.canOpen], [first.id, false, 'Neha Yadav', false]);
  assert.equal(again.token, first.token + 1);
  assert.equal((await priya.get(`/api/students/${first.id}`)).status, 404);
  assert.equal((await add(await pc(o, 'usr_neha'))).body.canOpen, true);
});

test('someone at reception counts as late after five minutes, not at once', async () => {
  const own = await office({ students: 0 });
  const desk = await pc(own, 'usr_priya');
  await desk.post('/api/students', { name: 'At Reception', phone: demoPhone(81002), here: true, consent: true });
  own.db.run(`UPDATE students SET owner_id = 'usr_priya'`);
  const first = async () => (await desk.get<QueueItem[]>('/api/queue')).body[0]!;
  const item = await first();
  assert.deepEqual([item.reason, item.overdue, item.due! - item.since], ['desk', false, 5 * 60_000]);
  own.wait(5 * 60_000 + 1000);
  assert.equal((await first()).overdue, true);
});

test('losing a student ends what was planned for them, and a later follow-up or message still shows', async () => {
  const own = await office({ students: 0 });
  const desk = await pc(own, 'usr_priya');
  const { id } = (await desk.post<{ id: string }>('/api/students', { name: 'Gone Elsewhere', phone: demoPhone(81003), here: true, consent: true })).body;
  own.db.run(`UPDATE students SET owner_id = 'usr_priya'`);
  const day = async () => (await desk.get<QueueItem[]>('/api/queue')).body.filter((item) => item.student.id === id).map((item) => item.reason);
  await desk.send('PATCH', `/api/students/${id}`, { followUpAt: own.core.now() - 1000, followUpNote: 'Call the father' });
  assert.deepEqual(await day(), ['desk']);
  assert.equal((await desk.post(`/api/students/${id}/stage`, { stage: 'lost' })).status, 400, 'a reason is needed');
  await desk.post(`/api/students/${id}/stage`, { stage: 'lost', reason: 'Joined elsewhere' });
  assert.deepEqual(await day(), []);
  const lost = (await desk.get<StudentDetail>(`/api/students/${id}`)).body;
  assert.deepEqual([lost.followUpAt, lost.followUpNote, lost.waitingSince, lost.lostReason], [null, null, null, 'Joined elsewhere']);
  await desk.send('PATCH', `/api/students/${id}`, { followUpAt: own.core.now() - 1000 });
  assert.deepEqual(await day(), ['followup']);
  receive(own.core, { channel: 'whatsapp', kind: 'message', phone: demoPhone(81003), text: 'Is it too late to join?' });
  assert.deepEqual(await day(), ['reply']);
});

test('when someone leaves, the manager hears how many students moved, and the bill counts who is left and what was sent', async () => {
  const own = await office({ students: 200 });
  const boss = await pc(own, 'usr_kavita');
  const open = own.db.get<{ n: number }>(`SELECT COUNT(*) AS n FROM students WHERE owner_id = 'usr_priya' AND stage NOT IN ('enrolled', 'lost') AND consent != 'withdrawn'`)!.n;
  // One colleague has room for two more. Everyone else is away.
  own.db.run(`UPDATE users SET available = 0 WHERE id != 'usr_neha'`);
  own.db.run(`UPDATE users SET capacity = 2 + (SELECT COUNT(*) FROM students WHERE owner_id = 'usr_neha' AND stage NOT IN ('enrolled', 'lost')) WHERE id = 'usr_neha'`);
  const bill = async () => (await boss.get<Report>('/api/report')).body.cost;
  const before = (await bill()).seats;
  assert.deepEqual((await boss.post('/api/people/usr_priya/left')).body, { moved: 2, left: open - 2 });
  assert.equal((await bill()).seats, before - 1, 'the cost per seat is for people who still work here');

  own.core.settings.rates = { whatsappReply: 2, whatsappTemplate: 3, whatsappFreeReplies: 2, sms: 5, callMinute: 10, platformMonthly: 500 };
  own.db.run('DELETE FROM events');
  let n = 0;
  const add = (channel: string, meta: object = {}, direction = 'out', daysAgo = 1) =>
    own.db.run(`INSERT INTO events (id, student_id, at, channel, direction, kind, meta) VALUES (?, (SELECT id FROM students LIMIT 1), ?, ?, ?, 'message', ?)`, `evt_bill${n += 1}`, own.core.now() - daysAgo * 86_400_000, channel, direction, JSON.stringify(meta));
  const lines = async () => (await bill()).lines.map((l) => [l.label, l.units, l.amount]);
  assert.deepEqual(await lines(), [['Calls', '0 minutes', 0], ['SMS', '0 sent', 0], ['WhatsApp', '0 sent, 0 free', 0]]);
  for (let i = 0; i < 3; i += 1) add('whatsapp');
  add('whatsapp', { templateId: 'fees' });
  add('sms');
  add('call', { seconds: 90 });
  // Not on the bill: what a student sent, a channel that is free, and anything older than 30 days.
  add('whatsapp', {}, 'in');
  add('email');
  add('sms', {}, 'out', 31);
  assert.deepEqual(await lines(), [['Calls', '2 minutes', 15], ['SMS', '1 sent', 5], ['WhatsApp', '4 sent, 2 free', 5]]);
  assert.equal((await bill()).usage, 25);
});

test('only a manager is told about new alerts, until they have looked', async () => {
  const unseen = async (desk: Pc) => (await desk.get<Me>('/api/me')).body.unseenAlerts;
  await kavita.post('/api/alerts/seen');
  raiseAlert(o.core, 'copy', 'Someone tried to copy a page of students', 'Blocked on Desk 03.');
  assert.deepEqual([await unseen(priya), await unseen(arjun), await unseen(kavita)], [0, 0, 1]);
  await kavita.post('/api/alerts/seen');
  assert.equal(await unseen(kavita), 0);
});

test('the log names the account that was really changed, whatever the request claims', async () => {
  o.db.run(`UPDATE users SET locked = 'Opened too many' WHERE id = 'usr_neha'`);
  assert.equal((await arjun.post('/api/team/usr_neha', { unlock: true, person: 'Priya Nair', story: 'nothing to see' })).status, 200);
  assert.deepEqual((await lastLog('account.unlocked')).detail, { unlock: true, person: 'Neha Yadav' });
  const places = async () => (await arjun.get<TeamMember[]>('/api/team')).body.find((p) => p.id === 'usr_neha')!.capacity;
  const before = await places();
  assert.equal((await arjun.post('/api/team/usr_neha', { capacity: 'many' })).status, 400);
  assert.equal((await arjun.post('/api/team/usr_neha', {})).status, 400);
  assert.equal(await places(), before);
});

test('a PC that asks twice is on the list once, and the manager is told', async () => {
  const own = await office({ students: 0 });
  const boss = await pc(own, 'usr_kavita');
  const desk = new Pc(own);
  const waiting = async () => (await boss.get<DeviceRow[]>('/api/devices')).body.filter((d) => d.status === 'pending' && d.label.startsWith('Desk 4')).map((d) => d.label);
  await boss.post('/api/alerts/seen');
  await desk.register('Desk 4');
  assert.equal((await boss.get<Me>('/api/me')).body.unseenAlerts, 1);
  // Only a right code registers a PC at once. A wrong or empty one adds nothing.
  for (const setupCode of ['', 'WRONG1']) assert.equal((await new Pc(own).register('Desk 4 again', { setupCode })).status, 403);
  assert.deepEqual(await waiting(), ['Desk 4']);
  const { publicKey } = JSON.parse(own.db.get<{ row: string }>(`SELECT json_object('publicKey', json(public_key)) AS row FROM devices WHERE id = ?`, desk.id)!.row) as { publicKey: object };
  await desk.raw('POST', '/api/devices/request', JSON.stringify({ label: 'Desk 4, window side', publicKey }), { 'x-device': desk.id });
  assert.deepEqual(await waiting(), ['Desk 4, window side']);
});

test('a PC that was removed stays removed, and the log does not say otherwise', async () => {
  const desk = new Pc(o);
  await desk.register('Old laptop');
  await kavita.post(`/api/devices/${desk.id}`, { action: 'remove' });
  assert.equal((await kavita.post(`/api/devices/${desk.id}`, { action: 'approve' })).status, 409);
  assert.equal((await kavita.get<DeviceRow[]>('/api/devices')).body.find((d) => d.id === desk.id)!.status, 'revoked');
  assert.equal((await lastLog('device.removed')).detail.pc, 'Old laptop');
});

test('the lead rules ignore an answer that makes no sense, and everyone hears of a new one', async () => {
  const rules = async () => (await kavita.get<Record<string, unknown>>('/api/allocation')).body;
  const before = await rules();
  await kavita.post('/api/allocation', { firstContactMinutes: 'soon', replyMinutes: null, matchProgramme: 'yes' });
  assert.deepEqual(await rules(), before);
  const heard: string[] = [];
  const stop = o.core.bus.subscribe((signal, audience) => audience.everyone && heard.push(signal.type));
  await kavita.post('/api/allocation', { firstContactMinutes: 0, matchLanguage: false });
  stop();
  assert.deepEqual(await rules(), { ...before, firstContactMinutes: 1, matchLanguage: false });
  assert.deepEqual(heard, ['settings', 'queue']);
  await kavita.post('/api/allocation', before);
  assert.equal((await kavita.send('POST', '/api/allocation', undefined, await kavita.proof('POST', '/api/allocation'))).status, 200, 'an empty request changes nothing');
});
