import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { QueueItem, StudentDetail } from '../src/core/types.ts';
import { assignUnassigned, pickCounsellor, reassignOverdue } from '../src/core/allocation.ts';
import { receive } from '../src/core/gateway/receive.ts';
import { demoPhone, office, pc } from './harness.ts';

test('a lead goes to someone who handles the programme and speaks the language, with the most room', async () => {
  const o = await office({ students: 0 });
  const pick = (programme: string | null, language: string | null) => pickCounsellor(o.core, { programme, language });
  assert.equal(pick('BBA', 'Malayalam')!.person.name, 'Priya Nair');
  assert.equal(pick('MCA', 'Tamil')!.person.name, 'Joseph Mathew');
  assert.equal(pick('B.Tech CSE', 'Telugu')!.reason, 'handles B.Tech CSE, speaks Telugu, 0 of 60 places taken');
  assert.equal(pick('B.Des', 'Odia')!.reason.includes('speaks'), false, 'language gives way before programme');
  o.db.run(`UPDATE users SET capacity = 1 WHERE id = 'usr_neha'`);
  o.db.run(`UPDATE users SET available = 0 WHERE id = 'usr_priya'`);
  assert.equal(pick('BBA', 'Hindi')!.person.name, 'Neha Yadav');
  receive(o.core, { channel: 'webchat', kind: 'form', phone: demoPhone(1), name: 'A', lead: { programme: 'BBA', language: 'Hindi' } });
  assert.notEqual(pick('BBA', 'Hindi')!.person.name, 'Neha Yadav', 'full, so the programme rule gives way');
});

test('turning a rule off changes who gets the lead', async () => {
  const o = await office({ students: 0, settings: { matchLanguage: false, matchProgramme: false } });
  o.db.run(`UPDATE users SET last_assigned_at = 5 WHERE role = 'counsellor' AND id != 'usr_harsh'`);
  assert.equal(pickCounsellor(o.core, { programme: 'BBA', language: 'Hindi' })!.person.name, 'Harsh Vardhan');
});

test('a lead nobody calls in time moves on, at most three times, and says why', async () => {
  const o = await office({ students: 0 });
  const { studentId } = receive(o.core, { channel: 'webchat', kind: 'form', phone: demoPhone(2), name: 'Late Lead', lead: { programme: 'MBA', language: 'Hindi' } });
  const owner = () => o.db.get<{ owner_id: string }>(`SELECT owner_id FROM students WHERE id = ?`, studentId)!.owner_id;
  const owners = [owner()];
  assert.equal(reassignOverdue(o.core), 0, 'not late yet');
  for (let i = 0; i < 4; i += 1) {
    o.wait(16 * 60_000);
    reassignOverdue(o.core);
    owners.push(owner());
  }
  assert.equal(new Set(owners).size, 3);
  assert.equal(owners[3], owners[4], 'it stops moving');
  const kavita = await pc(o, 'usr_kavita');
  const student = (await kavita.get<StudentDetail>(`/api/students/${studentId}`)).body;
  assert.match(student.events.findLast((e) => e.kind === 'assigned')!.meta.reason!, /^No contact in 15 minutes\./);
});

test('first contact stops the clock', async () => {
  const o = await office({ students: 0 });
  const { studentId } = receive(o.core, { channel: 'whatsapp', kind: 'message', phone: demoPhone(3), name: 'Quick', text: 'BBA?', lead: { language: 'Hindi' } });
  const { owner_id: owner } = o.db.get<{ owner_id: string }>(`SELECT owner_id FROM students WHERE id = ?`, studentId)!;
  const desk = await pc(o, owner);
  await desk.post(`/api/students/${studentId}/messages`, { channel: 'whatsapp', text: 'Hi, yes it is open.' });
  o.wait(60 * 60_000);
  reassignOverdue(o.core);
  const after = o.db.get<{ stage: string; owner_id: string }>(`SELECT stage, owner_id FROM students WHERE id = ?`, studentId)!;
  assert.deepEqual({ ...after }, { stage: 'contacted', owner_id: owner });
});

test('when everyone is away a lead waits, then goes to the first person back', async () => {
  const o = await office({ students: 0 });
  o.db.run(`UPDATE users SET available = 0`);
  const { studentId } = receive(o.core, { channel: 'call', kind: 'call', status: 'missed', phone: demoPhone(4), providerId: 'c1' });
  const owner = () => o.db.get<{ owner_id: string | null }>(`SELECT owner_id FROM students WHERE id = ?`, studentId)!.owner_id;
  assert.equal(owner(), null);
  o.wait(120_000);
  assignUnassigned(o.core);
  assert.equal(owner(), null);
  o.db.run(`UPDATE users SET available = 1 WHERE id = 'usr_fatima'`);
  assignUnassigned(o.core);
  assert.equal(owner(), 'usr_fatima');
});

test('the day list puts reception first, then whoever is due soonest', async () => {
  const o = await office({ students: 20 });
  const priya = await pc(o, 'usr_priya');
  const queue = (await priya.get<QueueItem[]>('/api/queue')).body;
  assert.equal(queue[0]!.reason, 'desk');
  const dues = queue.slice(1).filter((i) => i.due !== null).map((i) => i.due!);
  assert.deepEqual(dues, [...dues].sort((a, b) => a - b));
  assert.equal(new Set(queue.map((i) => i.student.id)).size, queue.length, 'nobody is listed twice');
});
