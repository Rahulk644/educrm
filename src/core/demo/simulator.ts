import { Hono } from 'hono';
import { streamSSE } from 'hono/streaming';
import type { Channel } from '../types.ts';
import type { Core } from '../core.ts';
import { Refusal } from '../core.ts';
import type { Facts } from '../guard.ts';
import { isOffice } from '../guard.ts';
import { sign } from '../gateway/provider.ts';
import { roomByToken } from '../gateway/send.ts';
import { TOKEN } from '../timeline.ts';
import { randomToken } from '../vault.ts';
import { FIRST, FRESH, LAST, PLACES } from './people.ts';
import { DEMO_TABLE, demoPhone } from './seed.ts';

// Stand-ins for WhatsApp, Exotel and a mail server, plus the student's phone on the other end.
//
// EduCRM does not know it is talking to a simulator. It calls the same addresses with the same payloads,
// and gets back webhooks in the providers' own formats, signed the way they sign them. Going live means
// changing the base address and the keys in .env. This file is only loaded in demo mode.

type Call = { sid: string; studentId: string; elsewhere?: boolean; eventId: string; callback: string; state: 'ringing' | 'connected'; startedAt: number; incoming: boolean };
export type PhoneState = {
  id: string;
  name: string;
  phone: string;
  threads: Record<'whatsapp' | 'sms' | 'email', { id: string; at: number; mine: boolean; text: string; subject?: string }[]>;
  call: { sid: string; state: Call['state']; incoming: boolean; startedAt: number } | null;
  videoLink: string | null;
};

export function createSimulator(core: Core, gateway: (request: Request) => Promise<Response>) {
  const { db, providers } = core;
  const calls = new Map<string, Call>();
  const watched = new Map<string, number>();
  const videoLinks = new Map<string, string>();
  const listeners = new Set<(studentId: string) => void>();
  db.exec(DEMO_TABLE);

  const changed = (studentId: string) => listeners.forEach((listener) => listener(studentId));
  const later = (ms: number, work: () => unknown) => void setTimeout(() => void work(), ms);
  const personByPhone = (phone: string) => db.get<{ student_id: string }>(`SELECT student_id FROM demo_people WHERE phone = ?`, phone)?.student_id;
  const person = (studentId: string) => {
    const row = db.get<{ phone: string; email: string; name: string }>(`SELECT d.phone, d.email, s.name FROM demo_people d JOIN students s ON s.id = d.student_id WHERE d.student_id = ?`, studentId);
    if (!row) throw new Refusal(404, 'missing', 'That phone is not in the demo.');
    return row;
  };
  const keepLink = (studentId: string | undefined, text: string) => {
    const link = text.match(/https?:\/\/\S+\/v\/\w+/)?.[0];
    if (link && studentId) videoLinks.set(studentId, link);
  };

  // ---------- What the providers would do ----------

  const post = (path: string, body: string, headers: Record<string, string>) =>
    gateway(new Request(`${core.publicUrl}${path}`, { method: 'POST', body, headers: { 'content-length': String(body.length), ...headers } }));

  const whatsappWebhook = (value: object) => {
    const body = JSON.stringify({
      object: 'whatsapp_business_account',
      entry: [{ id: 'demo', changes: [{ field: 'messages', value: { messaging_product: 'whatsapp', metadata: { phone_number_id: providers.whatsapp.phoneNumberId }, ...value } }] }],
    });
    return post('/gw/whatsapp', body, { 'content-type': 'application/json', 'x-hub-signature-256': `sha256=${sign(providers.whatsapp.appSecret, body)}` });
  };
  const exotelWebhook = (path: string, fields: Record<string, string>) =>
    post(path.replace(':secret', providers.exotel.webhookSecret), new URLSearchParams(fields).toString(), { 'content-type': 'application/x-www-form-urlencoded' });

  const network = new Hono();

  network.post('/whatsapp/:phoneId/messages', async (c) => {
    const message = (await c.req.json()) as { to: string; text?: { body: string } };
    const studentId = personByPhone(`+${message.to}`);
    const id = `wamid.demo.${randomToken(10)}`;
    keepLink(studentId, message.text?.body ?? '');
    later(350, () => whatsappWebhook({ statuses: [{ id, status: 'delivered', timestamp: String(Math.floor(core.now() / 1000)), recipient_id: message.to }] }));
    later(1600, () => whatsappWebhook({ statuses: [{ id, status: 'read', timestamp: String(Math.floor(core.now() / 1000)), recipient_id: message.to }] }));
    if (studentId) later(10, () => changed(studentId));
    return c.json({ messaging_product: 'whatsapp', messages: [{ id }] });
  });

  network.post('/exotel/v1/Accounts/:sid/Sms/send.json', async (c) => {
    const form = new URLSearchParams(await c.req.text());
    const studentId = personByPhone(form.get('To') ?? '');
    const id = `sms${randomToken(12)}`;
    keepLink(studentId, form.get('Body') ?? '');
    later(700, () => exotelWebhook('/gw/sms/:secret/status', { SmsSid: id, Status: 'delivered', DetailedStatus: 'DELIVERED_TO_HANDSET' }));
    if (studentId) later(10, () => changed(studentId));
    return c.json({ SMSMessage: { Sid: id, Status: 'queued' } });
  });

  network.post('/exotel/v1/Accounts/:sid/Calls/connect.json', async (c) => {
    const form = new URLSearchParams(await c.req.text());
    const own = personByPhone(form.get('To') ?? '');
    // A number shared in chat, such as a parent's, rings somewhere other than the phone on screen.
    const studentId = own ?? db.get<{ student_id: string }>(`SELECT student_id FROM events WHERE id = ?`, form.get('CustomField') ?? '')?.student_id;
    const sid = `call${randomToken(12)}`;
    if (studentId) {
      calls.set(sid, { sid, studentId, elsewhere: !own, eventId: form.get('CustomField') ?? '', callback: form.get('StatusCallback') ?? '', state: 'ringing', startedAt: core.now(), incoming: false });
      changed(studentId);
      // Nobody holding this phone in the demo? Then the student picks up by themselves.
      later(2600, () => (!own || !isWatched(studentId)) && answer(sid));
      later(30_000, () => calls.get(sid)?.state === 'ringing' && hangUp(sid));
    }
    return c.json({ Call: { Sid: sid, Status: 'in-progress' } });
  });

  const isWatched = (studentId: string) => core.now() - (watched.get(studentId) ?? 0) < 4000;

  const status = (call: Call, fields: Record<string, string | number>) => {
    const url = new URL(call.callback);
    return post(url.pathname, JSON.stringify({ CallSid: call.sid, CustomField: call.eventId, Direction: 'outbound-api', ...fields }), { 'content-type': 'application/json' });
  };

  const answer = async (sid: string) => {
    const call = calls.get(sid);
    if (!call || call.state === 'connected') return;
    call.state = 'connected';
    call.startedAt = core.now();
    if (!call.incoming) await status(call, { EventType: 'answered', Status: 'in-progress' });
    changed(call.studentId);
  };

  const hangUp = async (sid: string) => {
    const call = calls.get(sid);
    if (!call) return;
    calls.delete(sid);
    const seconds = call.state === 'connected' ? Math.max(1, Math.round((core.now() - call.startedAt) / 1000)) : 0;
    if (call.incoming) {
      await exotelWebhook('/gw/voice/:secret/inbound', { CallSid: sid, CallFrom: person(call.studentId).phone, Direction: 'incoming', DialCallStatus: seconds ? 'completed' : 'no-answer', DialCallDuration: String(seconds) });
    } else {
      await status(call, { EventType: 'terminal', Status: seconds ? 'completed' : 'no-answer', ConversationDuration: seconds });
    }
    changed(call.studentId);
  };

  // ---------- What a student does ----------

  const write = async (from: { phone: string; email: string; name: string }, channel: Channel, text: string) => {
    const id = randomToken(10);
    if (channel === 'whatsapp') {
      const number = from.phone.replace('+', '');
      return whatsappWebhook({
        contacts: [{ wa_id: number, user_id: `IN.${number}0000`, profile: { name: from.name } }],
        messages: [{ id: `wamid.in.${id}`, from: number, from_user_id: `IN.${number}0000`, timestamp: String(Math.floor(core.now() / 1000)), type: 'text', text: { body: text } }],
      });
    }
    if (channel === 'sms') return exotelWebhook('/gw/sms/:secret/inbound', { SmsSid: `in${id}`, From: from.phone, To: providers.exotel.callerId, Body: text });
    if (channel === 'email') {
      return post(`/gw/email/${providers.mailbox.webhookSecret}`, JSON.stringify({ FromFull: { Email: from.email, Name: from.name }, Subject: 'Admission question', TextBody: text, MessageID: id }), { 'content-type': 'application/json' });
    }
    throw new Refusal(400, 'channel', 'The demo phone cannot do that.');
  };

  const ring = async (studentId: string) => {
    const sid = `in${randomToken(12)}`;
    calls.set(sid, { sid, studentId, eventId: '', callback: '', state: 'ringing', startedAt: core.now(), incoming: true });
    changed(studentId);
    // Exotel asks where to ring. That is also what puts the caller on the counsellor's screen.
    const query = new URLSearchParams({ CallSid: sid, CallFrom: person(studentId).phone });
    await gateway(new Request(`${core.publicUrl}/gw/voice/${providers.exotel.webhookSecret}/route?${query}`));
    later(30_000, () => calls.get(sid)?.state === 'ringing' && hangUp(sid));
    return sid;
  };

  /** Someone new gets in touch. The channels come round in the same order, so a demo can be rehearsed. */
  let turn = 0;
  const newcomer = async (wanted?: Channel) => {
    const said = FRESH.find((f) => f.channel === wanted) ?? FRESH[turn++ % FRESH.length]!;
    const one = <T>(list: readonly T[]) => list[Math.floor(Math.random() * list.length)]!;
    const name = `${one(FIRST)} ${one(LAST)}`;
    const serial = 50_000 + Math.floor(Math.random() * 40_000);
    const from = { name, phone: demoPhone(serial), email: `${name.toLowerCase().replace(' ', '.')}${serial}@example.com` };
    if (said.channel === 'call') await exotelWebhook('/gw/voice/:secret/inbound', { CallSid: `in${randomToken(8)}`, CallFrom: from.phone, Direction: 'incoming', DialCallStatus: 'no-answer', DialCallDuration: '24' });
    else await write(from, said.channel, said.text);
    const [kind, value] = said.channel === 'email' ? (['email', from.email] as const) : (['phone', from.phone] as const);
    const found = db.get<{ student_id: string }>(`SELECT student_id FROM contacts WHERE lookup = ?`, core.vault.lookup(kind, value));
    if (!found) return null;
    db.run(`INSERT OR REPLACE INTO demo_people (student_id, phone, email) VALUES (?, ?, ?)`, found.student_id, from.phone, from.email);
    if (said.channel === 'call') db.run(`UPDATE students SET city = ?, language = 'Hindi' WHERE id = ? AND city IS NULL`, one(PLACES)[0], found.student_id);
    const owner = db.get<{ name: string }>(`SELECT u.name FROM students s JOIN users u ON u.id = s.owner_id WHERE s.id = ?`, found.student_id);
    return { studentId: found.student_id, channel: said.channel, name: said.channel === 'call' ? 'Someone new' : name, owner: owner?.name ?? null };
  };

  // ---------- The phone itself ----------

  const phone = (studentId: string): PhoneState => {
    const who = person(studentId);
    const rows = db.all<{ id: string; at: number; channel: 'whatsapp' | 'sms' | 'email'; direction: string; body: string; meta: string }>(
      `SELECT * FROM (SELECT id, at, channel, direction, body, meta, rowid AS n FROM events WHERE student_id = ? AND channel IN ('whatsapp', 'sms', 'email') AND kind = 'message' AND body IS NOT NULL
         AND COALESCE(status, '') NOT IN ('failed', 'retrying', 'sending') ORDER BY at DESC, n DESC LIMIT 60) ORDER BY at, n`, studentId,
    );
    const thread = (channel: string) =>
      rows.filter((r) => r.channel === channel).map((r) => ({
        id: r.id, at: r.at, mine: r.direction === 'in', text: core.vault.openText(r.body, r.id).replace(TOKEN, '98765 43210'), subject: (JSON.parse(r.meta) as { subject?: string }).subject,
      }));
    const call = [...calls.values()].find((c) => c.studentId === studentId && !c.elsewhere);
    return {
      id: studentId,
      name: who.name,
      phone: who.phone,
      threads: { whatsapp: thread('whatsapp'), sms: thread('sms'), email: thread('email') },
      call: call ? { sid: call.sid, state: call.state, incoming: call.incoming, startedAt: call.startedAt } : null,
      videoLink: openLink(studentId),
    };
  };
  /** The button to join goes away once that call has ended. */
  const openLink = (studentId: string) => {
    const link = videoLinks.get(studentId);
    const room = link && roomByToken(core, link.split('/v/')[1]!);
    return room && !room.ended_at ? link : null;
  };

  const sim = new Hono<{ Bindings: Facts }>();
  sim.onError((error, c) => c.json({ error: error instanceof Refusal ? error.message : 'The demo phone failed.', code: 'demo' }, error instanceof Refusal ? error.status : 500));
  sim.use('/sim/*', async (c, next) => {
    if (!isOffice(core, c.env)) throw new Refusal(403, 'network', 'The demo only opens in the office.');
    await next();
  });
  sim.get('/sim/phone/:id', (c) => {
    watched.set(c.req.param('id'), core.now());
    return c.json(phone(c.req.param('id')));
  });
  sim.post('/sim/phone/:id/send', async (c) => {
    const { channel, text } = (await c.req.json()) as { channel: Channel; text: string };
    await write(person(c.req.param('id')), channel, text);
    return c.json({ ok: true });
  });
  sim.post('/sim/phone/:id/ring', async (c) => c.json({ sid: await ring(c.req.param('id')) }));
  sim.post('/sim/call/:sid/:action', async (c) => {
    const { sid, action } = c.req.param();
    if (action === 'answer') await answer(sid);
    else await hangUp(sid);
    return c.json({ ok: true });
  });
  /** The counsellor puts the desk phone down. */
  sim.post('/sim/hang-up/:event', async (c) => {
    const call = [...calls.values()].find((one) => one.eventId === c.req.param('event'));
    if (call) await hangUp(call.sid);
    return c.json({ ok: true });
  });
  sim.post('/sim/newcomer', async (c) => c.json(await newcomer(((await c.req.json().catch(() => ({}))) as { channel?: Channel }).channel)));
  sim.post('/sim/video/:id/done', (c) => {
    videoLinks.delete(c.req.param('id'));
    return c.json({ ok: true });
  });
  sim.get('/sim/stream/:id', (c) => {
    const id = c.req.param('id');
    return streamSSE(c, async (stream) => {
      const send = () => void stream.writeSSE({ data: JSON.stringify(phone(id)) });
      const listener = (studentId: string) => studentId === id && send();
      const stop = core.bus.subscribe((signal) => signal.type === 'student' && signal.id === id && send());
      listeners.add(listener);
      stream.onAbort(() => void (listeners.delete(listener), stop()));
      send();
      while (!stream.aborted) {
        watched.set(id, core.now());
        await stream.sleep(1500);
        await stream.writeSSE({ event: 'ping', data: '' });
      }
      watched.delete(id);
      listeners.delete(listener);
      stop();
    });
  });

  /** Routes EduCRM's outgoing provider calls to the stand-ins above. */
  const http: typeof fetch = async (input, init) => {
    const request = new Request(input, init);
    const url = new URL(request.url);
    if (url.hostname !== 'providers.demo') return fetch(input, init);
    return network.fetch(request);
  };

  return { sim, http, newcomer, write, person, phone, answer, hangUp, ring };
}

/** Accounts that point at the stand-ins. Real ones come from .env. */
export function demoProviders(secret: () => string) {
  return {
    whatsapp: { base: 'http://providers.demo/whatsapp', phoneNumberId: '100000000000001', token: secret(), appSecret: secret(), verifyToken: secret() },
    exotel: { base: 'http://providers.demo/exotel', sid: 'tamarind', key: secret(), token: secret(), callerId: '+910000099999', smsFrom: 'TAMRND', dltEntityId: 'DLT-ENTITY', webhookSecret: secret() },
    mailbox: { address: 'admissions@tamarind.example', send: async () => undefined, webhookSecret: secret() },
    simulated: ['whatsapp', 'call', 'sms', 'email'] as Channel[],
    off: [] as Channel[],
  };
}

