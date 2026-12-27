import assert from 'node:assert/strict';
import { before, describe, test } from 'node:test';
import type { ChannelHealth, GatewayFailure, StudentDetail, TimelineEvent } from '../src/core/types.ts';
import { sign } from '../src/core/gateway/provider.ts';
import { retryFailed } from '../src/core/gateway/send.ts';
import { demoPhone, type Office, type Pc, office, pause, pc } from './harness.ts';

let o: Office;
let kavita: Pc;
let priya: Pc;
before(async () => {
  o = await office({ students: 30 });
  [kavita, priya] = [await pc(o, 'usr_kavita'), await pc(o, 'usr_priya')];
});

const json = { 'content-type': 'application/json' };
const form = { 'content-type': 'application/x-www-form-urlencoded' };
const post = (path: string, body: string, headers: Record<string, string>) => o.toGateway(new Request(`http://gateway.test${path}`, { method: 'POST', body, headers }));
const whatsapp = (value: object, secret = o.core.providers.whatsapp.appSecret) => {
  const body = JSON.stringify({ object: 'whatsapp_business_account', entry: [{ changes: [{ field: 'messages', value }] }] });
  return post('/gw/whatsapp', body, { ...json, 'x-hub-signature-256': `sha256=${sign(secret, body)}` });
};
const says = (from: string, text: string, id = `wamid.${Math.random()}`, name = 'Test Student') =>
  whatsapp({ contacts: [{ wa_id: from, profile: { name } }], messages: [{ id, from, timestamp: String(Math.floor(o.core.now() / 1000)), type: 'text', text: { body: text } }] });
const voice = (path: string, fields: Record<string, string>) => post(`/gw/voice/${o.core.providers.exotel.webhookSecret}/${path}`, new URLSearchParams(fields).toString(), form);
const sms = (path: string, fields: Record<string, string>) => post(`/gw/sms/${o.core.providers.exotel.webhookSecret}/${path}`, new URLSearchParams(fields).toString(), form);
const byPhone = (phone: string) => o.db.all<{ student_id: string }>(`SELECT student_id FROM contacts WHERE lookup = ?`, o.core.vault.lookup('phone', phone)).map((r) => r.student_id);
const open = async (id: string) => (await kavita.get<StudentDetail>(`/api/students/${id}`)).body;
const last = (s: StudentDetail, kind = 'message') => s.events.findLast((e: TimelineEvent) => e.kind === kind)!;

test('seven channels, one student, one timeline', async () => {
  const phone = demoPhone(70001);
  const digits = phone.slice(1);
  await says(digits, 'Hello, BBA admission open?', 'wamid.one', 'Meena Joshi');
  const [id] = byPhone(phone);
  assert.ok(id);
  await sms('inbound', { SmsSid: 'sms-1', From: phone, To: 'x', Body: 'Pls call after 4' });
  await voice('inbound', { CallSid: 'call-1', CallFrom: phone, DialCallStatus: 'completed', DialCallDuration: '95' });
  const chat = (await (await post('/gw/chat/start', JSON.stringify({ name: 'Meena Joshi', phone, email: 'meena.joshi@example.com', message: 'Hi from the website', consent: true }), json)).json()) as { token: string };
  await post(`/gw/email/${o.core.providers.mailbox.webhookSecret}`, JSON.stringify({ FromFull: { Email: 'Meena.Joshi@example.com', Name: 'Meena' }, Subject: 'Fees', TextBody: 'Please send the fee structure.\n\nOn Mon, 21 Dec 2026 Priya wrote:\n> earlier text', MessageID: 'mail-1' }), json);
  await kavita.post('/api/students', { name: 'Meena Joshi', phone, here: true, consent: true });
  await kavita.post(`/api/students/${id}/video`);
  assert.deepEqual(byPhone(phone), [id], 'still one student');
  const student = await open(id);
  assert.deepEqual([...new Set(student.events.map((e) => e.channel).filter(Boolean))].sort(), ['call', 'email', 'sms', 'video', 'walkin', 'webchat', 'whatsapp']);
  assert.equal(student.events.find((e) => e.channel === 'email')!.text, 'Please send the fee structure.');
  assert.ok(chat.token);
});

describe('what comes in is genuine and counted once', () => {
  test('a WhatsApp webhook with the wrong signature is refused and logged', async () => {
    const body = JSON.stringify({ entry: [] });
    assert.equal((await post('/gw/whatsapp', body, { 'x-hub-signature-256': `sha256=${sign('guess', body)}` })).status, 401);
    assert.equal((await post('/gw/whatsapp', body, {})).status, 401);
    assert.equal((await post('/gw/voice/guess/inbound', 'CallSid=1', form)).status, 401);
    assert.equal((await post('/gw/email/guess', '{}', json)).status, 401);
    assert.ok(o.db.get(`SELECT 1 FROM access_log WHERE action = 'blocked.forged'`));
  });

  test("Meta's address check is answered only with the right token", async () => {
    const ask = (token: string) => o.toGateway(new Request(`http://gateway.test/gw/whatsapp?hub.mode=subscribe&hub.verify_token=${token}&hub.challenge=4242`));
    assert.equal(await (await ask(o.core.providers.whatsapp.verifyToken)).text(), '4242');
    assert.equal((await ask('nope')).status, 401);
  });

  test('the same message delivered three times is saved once', async () => {
    const phone = demoPhone(70002);
    for (let i = 0; i < 3; i += 1) await says(phone.slice(1), 'Is hostel available?', 'wamid.same');
    const [id] = byPhone(phone);
    assert.equal((await open(id!)).events.filter((e) => e.direction === 'in').length, 1);
  });

  test('a number inside a message goes to the vault and can still be called', async () => {
    const phone = demoPhone(70003);
    await says(phone.slice(1), 'Call my father on 98765 43210 after 6');
    const student = await open(byPhone(phone)[0]!);
    const father = student.contacts.find((c) => c.label === 'Shared in chat')!;
    assert.equal(last(student).text === null, false);
    assert.equal(student.events.find((e) => e.direction === 'in')!.text, `Call my father on {{${father.id}}} after 6`);
    assert.equal(father.masked, '+91 ••••• ••210');
    const dialled: string[] = [];
    const real = o.core.http;
    o.core.http = async (_, init) => { dialled.push(new URLSearchParams(String(init!.body)).get('To')!); return Response.json({ Call: { Sid: 'call-father' } }); };
    assert.equal((await kavita.post(`/api/students/${student.id}/call`, { contactId: father.id })).status, 200);
    o.core.http = real;
    assert.deepEqual(dialled, ['+919876543210'], 'the provider gets the real number, the screen never does');
  });

  test('a number or email used as a name, a place or a subject is hidden as well', async () => {
    const phone = demoPhone(70010);
    await says(phone.slice(1), 'Hi', 'wamid.name', 'Riya 98765 43210');
    const riya = await open(byPhone(phone)[0]!);
    assert.equal(riya.name, 'Riya');
    await post(`/gw/email/${o.core.providers.mailbox.webhookSecret}`, JSON.stringify({ FromFull: { Email: 'dev.k@example.com', Name: 'dev.k@example.com' }, Subject: 'Call 98111 22334', TextBody: 'Fees?', MessageID: 'mail-name' }), json);
    const { student_id: id } = o.db.get<{ student_id: string }>(`SELECT student_id FROM contacts WHERE lookup = ?`, o.core.vault.lookup('email', 'dev.k@example.com'))!;
    const dev = await open(id);
    assert.equal(dev.name, 'New enquiry');
    assert.equal(dev.events.find((e) => e.channel === 'email')!.meta.subject, 'Call •••••');
    assert.deepEqual(dev.contacts.map((c) => c.masked).sort(), ['+91 ••••• ••334', 'd••••@example.com']);
    await post('/gw/enquiry', JSON.stringify({ name: 'Ira', phone: demoPhone(70011), city: 'Pune 98765 43210', consent: true }), json);
    assert.equal((await open(byPhone(demoPhone(70011))[0]!)).city, 'Pune');
  });

  test('someone who hides their number behind a WhatsApp username still gets one timeline and a reply', async () => {
    const hidden = (id: string, text: string) => whatsapp({ contacts: [{ user_id: 'IN.13491208655302741918', profile: { name: 'Riya S', username: 'riya.s' } }], messages: [{ id, from_user_id: 'IN.13491208655302741918', timestamp: '1', type: 'text', text: { body: text } }] });
    await hidden('wamid.h1', 'Hi, MBA fees?');
    await hidden('wamid.h2', 'Hello?');
    const ids = o.db.all<{ student_id: string }>(`SELECT DISTINCT student_id FROM contacts WHERE lookup = ?`, o.core.vault.lookup('whatsapp', 'IN.13491208655302741918'));
    assert.equal(ids.length, 1);
    const student = await open(ids[0]!.student_id);
    assert.deepEqual(student.contacts.map((c) => c.kind), ['whatsapp']);
    const sent: unknown[] = [];
    const real = o.core.http;
    o.core.http = async (_, init) => { sent.push(JSON.parse(String(init!.body))); return Response.json({ messages: [{ id: 'wamid.out' }] }); };
    await kavita.post(`/api/students/${student.id}/messages`, { channel: 'whatsapp', templateId: 'fee_details' });
    o.core.http = real;
    assert.equal((sent[0] as { recipient: string }).recipient, 'IN.13491208655302741918');
    assert.equal('to' in (sent[0] as object), false);
    // Changing number gives a new id. WhatsApp says so, and it is still the same student.
    await whatsapp({ messages: [{ id: 'sys1', timestamp: '1', type: 'system', system: { type: 'user_changed_user_id', previous_user_id: 'IN.13491208655302741918', user_id: 'IN.777' } }] });
    await whatsapp({ contacts: [{ user_id: 'IN.777', profile: { name: 'Riya S' } }], messages: [{ id: 'wamid.h3', from_user_id: 'IN.777', timestamp: '1', type: 'text', text: { body: 'New phone' } }] });
    assert.ok((await open(student.id)).events.some((e) => e.text === 'New phone'));
  });

  test('a new lead is read for programme and language, then greeted with a privacy notice', async () => {
    const phone = demoPhone(70004);
    await says(phone.slice(1), 'B.Com ki fees kitni hai?');
    const student = await open(byPhone(phone)[0]!);
    assert.equal(student.programme, 'B.Com (Hons)');
    assert.equal(student.language, 'Hindi');
    assert.ok(['Priya Nair', 'Gurpreet Kaur'].includes(student.owner!.name), student.owner!.name);
    assert.match(last(student).text!, /Reply STOP/);
    assert.equal(last(student).meta.auto, true);
    assert.equal(student.stage, 'new', 'an automatic notice is not first contact');
  });

  test('STOP ends contact at once', async () => {
    const phone = demoPhone(70005);
    await says(phone.slice(1), 'MBA?');
    await says(phone.slice(1), 'Stop');
    const student = await open(byPhone(phone)[0]!);
    assert.equal(student.consent, 'withdrawn');
    assert.equal((await kavita.post(`/api/students/${student.id}/messages`, { channel: 'whatsapp', text: 'Please reconsider' })).code, 'consent');
    await says(phone.slice(1), 'Sorry, I do want to know about MBA');
    assert.equal((await open(student.id)).consent, 'notice', 'writing again reopens the conversation');
  });

  test('a form filled by a bot, or without permission, creates nobody', async () => {
    const before = o.db.get<{ n: number }>(`SELECT COUNT(*) AS n FROM students`)!.n;
    assert.equal((await post('/gw/enquiry', JSON.stringify({ name: 'Bot', phone: demoPhone(70009), consent: true, website: 'http://spam' }), json)).status, 200);
    assert.equal((await post('/gw/enquiry', JSON.stringify({ name: 'No tick', phone: demoPhone(70008) }), json)).status, 400);
    assert.equal(o.db.get<{ n: number }>(`SELECT COUNT(*) AS n FROM students`)!.n, before);
  });

  test('one visitor cannot flood the form, even by claiming other addresses', async () => {
    const own = await office({ students: 0 });
    const send = (i: number) => own.toGateway(new Request('http://gateway.test/gw/enquiry', { method: 'POST', headers: { ...json, 'cf-connecting-ip': `198.51.100.${i}`, 'x-forwarded-for': `198.51.100.${i}` }, body: JSON.stringify({ name: 'Flood', phone: demoPhone(i), consent: true }) }));
    const answers = [];
    for (let i = 0; i < 12; i += 1) answers.push((await send(i)).status);
    assert.deepEqual(answers, [...Array<number>(10).fill(200), 429, 429]);
  });

  test('the website chat shows a visitor only their own session', async () => {
    const phone = demoPhone(70006);
    await says(phone.slice(1), 'A private WhatsApp message');
    const start = await post('/gw/chat/start', JSON.stringify({ name: 'Someone', phone, message: 'Hi', consent: true }), json);
    const { token } = (await start.json()) as { token: string };
    const messages = await (await o.toGateway(new Request('http://gateway.test/gw/chat/messages', { headers: { 'x-chat': token } }))).text();
    assert.ok(messages.includes('Hi') && !messages.includes('private WhatsApp'));
    assert.equal((await o.toGateway(new Request('http://gateway.test/gw/chat/messages', { headers: { 'x-chat': 'guess' } }))).status, 401);
  });

  test('the internet side has no way to read a student', async () => {
    const id = byPhone(demoPhone(70001))[0]!;
    for (const path of ['/api/students', `/api/students/${id}`, '/api/log', '/api/gate', `/gw/students/${id}`]) assert.equal((await o.toGateway(new Request(`http://gateway.test${path}`))).status, 404, path);
  });
});

describe('what goes out follows the rules of each channel', () => {
  const mine = () => o.db.get<{ student_id: string }>(`SELECT id AS student_id FROM students WHERE name = 'Aditi Sharma'`)!.student_id;

  test('WhatsApp: free text inside 24 hours, approved templates after', async () => {
    const id = mine();
    assert.equal((await priya.post(`/api/students/${id}/messages`, { channel: 'whatsapp', text: 'Monday, Aditi.' })).status, 200);
    await pause(20);
    const sent = last((await priya.get<StudentDetail>(`/api/students/${id}`)).body);
    assert.equal(sent.status, 'sent');
    await pause(1800);
    assert.equal(last((await priya.get<StudentDetail>(`/api/students/${id}`)).body).status, 'read');
    const quiet = o.db.get<{ id: string }>(`SELECT id FROM students WHERE name = 'Khushi Agarwal'`)!.id;
    assert.equal((await priya.post(`/api/students/${quiet}/messages`, { channel: 'whatsapp', text: 'Hello' })).code, 'window');
    assert.equal((await priya.post(`/api/students/${quiet}/messages`, { channel: 'whatsapp', templateId: 'follow_up' })).status, 200);
  });

  test('SMS: approved templates only', async () => {
    assert.equal((await priya.post(`/api/students/${mine()}/messages`, { channel: 'sms', text: 'Hi' })).code, 'template');
    assert.equal((await priya.post(`/api/students/${mine()}/messages`, { channel: 'sms', templateId: 'visit' })).status, 200);
  });

  test('staff cannot move a chat to their own phone', async () => {
    for (const text of ['Call me on 98765 43210', 'my number is 98 76 54 32 10', 'mail priya@gmail.com']) assert.equal((await priya.post(`/api/students/${mine()}/messages`, { channel: 'email', text })).code, 'contact-sharing', text);
    assert.ok(o.db.get(`SELECT 1 FROM alerts WHERE kind = 'contact' AND user_id = 'usr_priya'`));
    assert.equal((await priya.post(`/api/students/${mine()}/messages`, { channel: 'email', subject: 'Call me, 98765 43210', text: 'Hi' })).code, 'contact-sharing', 'in the subject');
    assert.equal((await priya.post(`/api/students/${mine()}/messages`, { channel: 'email', text: 'It is 98765' })).status, 200);
    assert.equal((await priya.post(`/api/students/${mine()}/messages`, { channel: 'email', text: '43210' })).code, 'contact-sharing', 'the second half of a split number');
  });

  test('a late "delivered" does not undo "read"', async () => {
    const event = o.db.get<{ id: string; provider_id: string }>(`SELECT id, provider_id FROM events WHERE status = 'read' AND provider_id IS NOT NULL LIMIT 1`)!;
    await whatsapp({ statuses: [{ id: event.provider_id, status: 'delivered' }] });
    assert.equal(o.db.get<{ status: string }>(`SELECT status FROM events WHERE id = ?`, event.id)!.status, 'read');
  });

  test('a provider outage: the message waits, tries again and arrives', async () => {
    const real = o.core.http;
    o.core.http = async () => new Response('{}', { status: 503 });
    const { body } = await priya.post<{ id: string }>(`/api/students/${mine()}/messages`, { channel: 'whatsapp', text: 'Did you get the letter?' });
    const state = () => o.db.get<{ status: string }>(`SELECT status FROM events WHERE id = ?`, body.id)!.status;
    assert.equal(state(), 'retrying');
    const { failures } = (await kavita.get<{ channels: ChannelHealth[]; failures: GatewayFailure[] }>('/api/gateway')).body;
    assert.equal(failures.length, 1);
    o.core.http = real;
    o.wait(120_000);
    await retryFailed(o.core);
    assert.equal(state(), 'sent');
    assert.equal((await kavita.get<{ failures: GatewayFailure[] }>('/api/gateway')).body.failures.length, 0);
  });

  test('a clear "no" from the provider is not retried', async () => {
    const real = o.core.http;
    o.core.http = async () => Response.json({ error: { message: 'Recipient is not on WhatsApp' } }, { status: 400 });
    const { body } = await priya.post<{ id: string }>(`/api/students/${mine()}/messages`, { channel: 'whatsapp', text: 'Hello' });
    o.core.http = real;
    const event = o.db.get<{ status: string; meta: string }>(`SELECT status, meta FROM events WHERE id = ?`, body.id)!;
    assert.equal(event.status, 'failed');
    assert.match(event.meta, /not on WhatsApp/);
  });

  test('a failed message is not sent later to someone who has asked us to stop', async () => {
    const phone = demoPhone(70031);
    await sms('inbound', { SmsSid: 'sms-stop-1', From: phone, Body: 'Is there a hostel?' });
    const id = byPhone(phone)[0]!;
    const real = o.core.http;
    o.core.http = async () => { throw new Error('line dropped'); };
    const { body } = await kavita.post<{ id: string }>(`/api/students/${id}/messages`, { channel: 'sms', templateId: 'follow_up' });
    o.core.http = real;
    const failed = o.db.get<{ id: string }>(`SELECT id FROM gateway_log WHERE event_id = ? AND ok = 0`, body.id)!;
    await kavita.post(`/api/students/${id}/consent`, { action: 'withdraw' });
    assert.deepEqual((await kavita.post(`/api/gateway/${failed.id}/again`)).body, { ok: false });
    const event = o.db.get<{ status: string; meta: string }>(`SELECT status, meta FROM events WHERE id = ?`, body.id)!;
    assert.equal(event.status, 'failed');
    assert.match(event.meta, /asked us to stop/);
  });

  test('a message that cannot be read is parked, encrypted, and can be replayed', async () => {
    const phone = demoPhone(70007);
    o.db.exec(`CREATE TRIGGER broken BEFORE INSERT ON events BEGIN SELECT RAISE(ABORT, 'disk full'); END`);
    await sms('inbound', { SmsSid: 'sms-parked', From: phone, Body: 'Secret question' });
    o.db.exec('DROP TRIGGER broken');
    const parked = o.db.get<{ id: string; payload: string }>(`SELECT id, payload FROM gateway_log WHERE ok = 0 AND direction = 'in'`)!;
    assert.ok(!parked.payload.includes('Secret'));
    assert.equal(byPhone(phone).length, 0);
    assert.deepEqual((await kavita.post(`/api/gateway/${parked.id}/again`)).body, { ok: true });
    assert.equal(byPhone(phone).length, 1);
  });

  test('a website form or an email that could not be saved also comes back with "Try again"', async () => {
    const phone = demoPhone(70021);
    const address = 'parked.mail@example.com';
    o.db.exec(`CREATE TRIGGER broken BEFORE INSERT ON events BEGIN SELECT RAISE(ABORT, 'disk full'); END`);
    await post('/gw/enquiry', JSON.stringify({ name: 'Parked Form', phone, programme: 'BBA', message: 'Is the hostel full?', consent: true }), json);
    await post(`/gw/email/${o.core.providers.mailbox.webhookSecret}`, JSON.stringify({ FromFull: { Email: address, Name: 'Parked Mail' }, Subject: 'Fees', TextBody: 'What is the fee?', MessageID: 'mail-parked' }), json);
    const rows = () => o.db.all<{ id: string }>(`SELECT id FROM gateway_log WHERE ok = 0 AND direction = 'in'`);
    assert.equal(rows().length, 2);
    // Trying again while the fault is still there loses nothing.
    for (const { id } of rows()) assert.deepEqual((await kavita.post(`/api/gateway/${id}/again`)).body, { ok: false });
    assert.equal(rows().length, 2);
    o.db.exec('DROP TRIGGER broken');
    for (const { id } of rows()) await kavita.post(`/api/gateway/${id}/again`);
    assert.equal(rows().length, 0);
    const named = (name: string) => o.db.get<{ programme: string | null }>(`SELECT programme FROM students WHERE name = ?`, name);
    assert.equal(named('Parked Form')?.programme, 'BBA');
    assert.ok(named('Parked Mail'));
  });
});

describe('calls and video', () => {
  test('a call rings the desk, reaches the student, and lands on the timeline with its length', async () => {
    const id = o.db.get<{ id: string }>(`SELECT id FROM students WHERE name = 'Dev Choudhary'`)!.id;
    const { body } = await priya.post<{ id: string }>(`/api/students/${id}/call`);
    const event = () => o.db.get<{ status: string; meta: string; provider_id: string }>(`SELECT status, meta, provider_id FROM events WHERE id = ?`, body.id)!;
    assert.equal(event().status, 'ringing');
    await o.sim.answer(event().provider_id);
    assert.equal(event().status, 'connected');
    o.wait(65_000);
    await o.sim.hangUp(event().provider_id);
    assert.equal(event().status, 'completed');
    assert.equal(JSON.parse(event().meta).seconds >= 65, true);
    await priya.post(`/api/students/${id}/calls/${body.id}/outcome`, { outcome: 'Interested', note: 'His own number is 98111 22334', followUpAt: null });
    const student = (await priya.get<StudentDetail>(`/api/students/${id}`)).body;
    assert.equal(student.stage, 'counselling');
    assert.ok(!last(student, 'note').text!.includes('98111'), 'numbers in notes are hidden too');
  });

  test('an unanswered incoming call is missed, however long it rang', async () => {
    const phone = demoPhone(70012);
    await voice('inbound', { CallSid: 'call-2', CallFrom: phone, DialCallStatus: 'no-answer', DialCallDuration: '24' });
    const student = await open(byPhone(phone)[0]!);
    const call = student.events.find((e) => e.kind === 'call')!;
    assert.deepEqual([call.status, call.meta.seconds, student.waitingSince !== null], ['missed', undefined, true]);
  });

  test('SMS delivery reports are understood in both of the forms Exotel documents', async () => {
    const id = o.db.get<{ id: string }>(`SELECT id FROM students WHERE name = 'Ria Fernandes'`)!.id;
    for (const [status, shown] of [['delivered', 'delivered'], ['sent', 'delivered'], ['failed', 'failed'], ['failed-dnd', 'failed']] as const) {
      const real = o.core.http;
      o.core.http = async () => Response.json({ SMSMessage: { Sid: `sid-${status}` } });
      const { body } = await kavita.post<{ id: string }>(`/api/students/${id}/messages`, { channel: 'sms', templateId: 'visit' });
      o.core.http = real;
      await sms('status', { SmsSid: `sid-${status}`, Status: status, DetailedStatus: 'x' });
      assert.equal(o.db.get<{ status: string }>(`SELECT status FROM events WHERE id = ?`, body.id)!.status, shown, status);
    }
  });

  test("a student's incoming call rings their own counsellor", async () => {
    const phone = o.db.get<{ phone: string }>(`SELECT d.phone FROM demo_people d JOIN students s ON s.id = d.student_id WHERE s.name = 'Aditi Sharma'`)!.phone;
    const ask = async (from: string) => (await (await o.toGateway(new Request(`http://gateway.test/gw/voice/${o.core.providers.exotel.webhookSecret}/route?${new URLSearchParams({ CallSid: 'x', CallFrom: from })}`))).json()) as { destination: { numbers: string[] } };
    assert.deepEqual((await ask(phone)).destination.numbers, ['+910000099000']);
    assert.deepEqual((await ask('+919999999999')).destination.numbers, []);
  });

  test('a video link opens one room, once, for two hours', async () => {
    const id = o.db.get<{ id: string }>(`SELECT id FROM students WHERE name = 'Nandini Pillai'`)!.id;
    const { body } = await priya.post<{ link: string; eventId: string }>(`/api/students/${id}/video`);
    const token = body.link.split('/v/')[1]!;
    const signal = (type: string, key = token) => o.toGateway(new Request('http://gateway.test/gw/video/signal', { method: 'POST', headers: { 'x-room': key }, body: JSON.stringify({ type }) }));
    assert.equal((await signal('joined', 'guess')).status, 404);
    assert.equal((await signal('joined')).status, 200);
    o.wait(180_000);
    await signal('left');
    const event = o.db.get<{ status: string; meta: string }>(`SELECT status, meta FROM events WHERE id = ?`, body.eventId)!;
    assert.equal(event.status, 'completed');
    assert.equal((JSON.parse(event.meta) as { seconds: number }).seconds >= 180, true);
    assert.equal((await signal('joined')).status, 404, 'an ended room stays shut');
  });
});
