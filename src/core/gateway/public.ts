import type { Context } from 'hono';
import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { cors } from 'hono/cors';
import { streamSSE } from 'hono/streaming';
import type { Channel } from '../types.ts';
import type { Core } from '../core.ts';
import { DAY, MINUTE, Refusal } from '../core.ts';
import type { Facts, Guard } from '../guard.ts';
import { inNetwork, raiseAlert } from '../guard.ts';
import { SYSTEM } from '../access-log.ts';
import { normaliseEmail, normalisePhone } from '../mask.ts';
import { TOKEN } from '../timeline.ts';
import { newId, randomToken, sha256Hex } from '../vault.ts';
import * as email from './email.ts';
import * as exotel from './exotel.ts';
import { same } from './provider.ts';
import type { Inbound, Received } from './receive.ts';
import { applyStatus, receive, renameWhatsApp } from './receive.ts';
import { deskFor, roomByToken, sendNotice, videoEnded, videoStarted } from './send.ts';
import * as whatsapp from './whatsapp.ts';

// The internet-facing side. It listens on its own port and can only take things in: no route here
// reads a student record. A student on web chat or video sees their own session and nothing else.

export type PublicEnv = { Bindings: Facts };

const PROGRAMME_MAX = 60;

export function createPublicGateway(core: Core, guard: Guard) {
  const app = new Hono<PublicEnv>();
  const { providers } = core;
  const hits = new Map<string, number[]>();

  /** A visitor may start only so many chats or forms a minute. */
  const limit = (c: Context<PublicEnv>, key: string, max: number) => {
    // Only a tunnel or proxy on this same machine may say who the visitor is. Anyone else could write what they like there.
    const near = inNetwork(c.env.ip, '127.0.0.0/8') || inNetwork(c.env.ip, '::1/128');
    const ip = (near && (c.req.header('cf-connecting-ip') ?? c.req.header('x-forwarded-for')?.split(',').at(-1)?.trim())) || c.env.ip;
    const now = core.now();
    const recent = (hits.get(`${key}|${ip}`) ?? []).filter((at) => now - at < MINUTE);
    recent.push(now);
    hits.set(`${key}|${ip}`, recent);
    if (hits.size > 5000) hits.clear();
    if (recent.length > max) throw new Refusal(429, 'slow-down', 'Too many tries. Wait a minute and try again.');
  };

  /** Saves what came in and how long it took. If saving fails, the message is parked, encrypted, for a manager to replay. */
  const take = async (channel: Channel, raw: string, work: () => Received | null | Promise<Received | null>) => {
    const started = performance.now();
    const id = newId('gwl');
    try {
      const got = await work();
      if (got && !got.duplicate) {
        core.db.run(
          `INSERT INTO gateway_log (id, at, channel, direction, ok, ms, event_id) VALUES (?, ?, ?, 'in', 1, ?, ?)`,
          id, core.now(), channel, performance.now() - started, got.eventId,
        );
        if (got.isNew) await sendNotice(core, got.studentId, channel);
      }
      return got;
    } catch (error) {
      core.db.run(
        `INSERT INTO gateway_log (id, at, channel, direction, ok, ms, reason, payload) VALUES (?, ?, ?, 'in', 0, ?, ?, ?)`,
        id, core.now(), channel, performance.now() - started, error instanceof Error ? error.message : String(error), core.vault.sealText(raw, id),
      );
      if (!core.db.get(`SELECT 1 FROM alerts WHERE kind = 'gateway' AND seen = 0`)) raiseAlert(core, 'gateway', 'A message could not be saved', 'It is kept, encrypted, under Gateway. Try it again from there.');
      return null;
    }
  };

  /** One way to read each channel, so a parked message is read again exactly as it was the first time. */
  const read: Record<Exclude<Channel, 'whatsapp' | 'video' | 'walkin'>, (raw: string) => Inbound | null> = {
    call: (raw) => exotel.parseInboundCall(JSON.parse(raw) as exotel.Fields),
    sms: (raw) => exotel.parseSms(JSON.parse(raw) as exotel.Fields),
    email: email.parse,
    webchat: (raw) => JSON.parse(raw) as Inbound,
  };
  const takeOne = (channel: keyof typeof read, raw: string) =>
    take(channel, raw, () => {
      const inbound = read[channel](raw);
      return inbound && receive(core, inbound);
    });
  const fromWebsite = (inbound: Omit<Inbound, 'channel' | 'at'>) => takeOne('webchat', JSON.stringify({ ...inbound, channel: 'webchat', at: core.now() } satisfies Inbound));

  const forged = (c: Context<PublicEnv>, channel: Channel) => guard.refuse(c.env, 401, 'forged', 'Signature does not match.', {}, { channel });

  app.onError((error, c) => {
    if (error instanceof Refusal) return c.json({ error: error.message, code: error.code }, error.status);
    console.error(error);
    return c.json({ error: 'Something went wrong on our side.', code: 'server' }, 500);
  });
  app.use('*', bodyLimit({ maxSize: 256 * 1024, onError: () => { throw new Refusal(413, 'large', 'Too large.'); } }));
  app.use('*', async (c, next) => {
    await next();
    c.header('cache-control', 'no-store');
  });

  // ---------- WhatsApp ----------

  app.get('/gw/whatsapp', (c) => {
    const { 'hub.mode': mode, 'hub.verify_token': token, 'hub.challenge': challenge } = c.req.query();
    if (mode !== 'subscribe' || !same(token ?? '', providers.whatsapp.verifyToken)) return forged(c, 'whatsapp');
    return c.text(challenge ?? '');
  });
  app.post('/gw/whatsapp', async (c) => {
    const raw = await c.req.text();
    if (!whatsapp.isGenuine(providers.whatsapp, raw, c.req.header('x-hub-signature-256'))) return forged(c, 'whatsapp');
    await receiveWhatsApp(raw);
    return c.json({ ok: true });
  });
  const receiveWhatsApp = async (raw: string) => {
    let parsed: ReturnType<typeof whatsapp.parse> | undefined;
    await take('whatsapp', raw, () => ((parsed = whatsapp.parse(raw)), null));
    for (const message of parsed?.messages ?? []) await take('whatsapp', raw, () => receive(core, message));
    for (const status of parsed?.statuses ?? []) applyStatus(core, status);
    for (const { from, to } of parsed?.renamed ?? []) renameWhatsApp(core, from, to);
  };

  // ---------- Calls and SMS (Exotel) ----------

  const fields = async (c: Context<PublicEnv>): Promise<exotel.Fields> => {
    if (!same(c.req.param('secret') ?? '', providers.exotel.webhookSecret)) return forged(c, 'call');
    if (c.req.method === 'GET') return c.req.query();
    if (c.req.header('content-type')?.includes('json')) return (await c.req.json()) as exotel.Fields;
    return (await c.req.parseBody()) as exotel.Fields;
  };

  app.on(['GET', 'POST'], '/gw/voice/:secret/status', async (c) => {
    const update = exotel.parseCallStatus(await fields(c));
    if (update) applyStatus(core, update);
    return c.json({ ok: true });
  });
  app.on(['GET', 'POST'], '/gw/voice/:secret/inbound', async (c) => {
    await takeOne('call', JSON.stringify(await fields(c)));
    return c.text('OK');
  });
  // Exotel's Connect applet asks this address which phone to ring.
  app.get('/gw/voice/:secret/route', async (c) => {
    const data = await fields(c);
    const desk = deskFor(core, normalisePhone(data.CallFrom ?? '') ?? '');
    return c.json({ fetch_after_attempt: false, destination: { numbers: desk ? [desk] : [] } });
  });
  app.on(['GET', 'POST'], '/gw/sms/:secret/inbound', async (c) => {
    await takeOne('sms', JSON.stringify(await fields(c)));
    return c.text('OK');
  });
  app.on(['GET', 'POST'], '/gw/sms/:secret/status', async (c) => {
    const update = exotel.parseSmsStatus(await fields(c));
    if (update) applyStatus(core, update);
    return c.json({ ok: true });
  });

  // ---------- Email ----------

  app.post('/gw/email/:secret', async (c) => {
    if (!same(c.req.param('secret'), providers.mailbox.webhookSecret)) return forged(c, 'email');
    await takeOne('email', await c.req.text());
    return c.json({ ok: true });
  });

  // ---------- Website: enquiry form and chat ----------

  const website = cors({ origin: '*', allowHeaders: ['content-type', 'x-chat', 'x-room'], maxAge: 600 });
  for (const path of ['/gw/enquiry', '/gw/options', '/gw/chat/*', '/gw/video/*']) app.use(path, website);
  app.get('/gw/options', (c) => c.json({ institute: core.settings.institute, programmes: core.settings.programmes }));

  type Form = { name?: string; phone?: string; email?: string; programme?: string; city?: string; language?: string; message?: string; under18?: boolean; consent?: boolean; source?: string; website?: string };
  const readForm = async (c: Context<PublicEnv>) => {
    const form = (await c.req.json().catch(() => ({}))) as Form;
    const phone = normalisePhone(form.phone ?? '');
    const address = form.email ? normaliseEmail(form.email) : null;
    if (!form.name?.trim()) throw new Refusal(400, 'name', 'Tell us your name.');
    if (!phone && !address) throw new Refusal(400, 'contact', 'Add a 10-digit mobile number so we can reach you.');
    if (form.consent !== true) throw new Refusal(400, 'consent', 'Tick the box so we may contact you about your admission.');
    const inbound: Omit<Inbound, 'channel' | 'kind'> = {
      name: form.name,
      phone: phone ?? undefined,
      email: address ?? undefined,
      text: form.message?.trim() || undefined,
      consentGiven: true,
      lead: {
        programme: form.programme?.slice(0, PROGRAMME_MAX) || undefined,
        city: form.city?.slice(0, PROGRAMME_MAX) || undefined,
        language: form.language?.slice(0, PROGRAMME_MAX) || undefined,
        source: form.source?.slice(0, PROGRAMME_MAX) || 'Website',
        minor: form.under18 === true,
      },
    };
    return { inbound, isBot: Boolean(form.website) };
  };

  app.post('/gw/enquiry', async (c) => {
    limit(c, 'enquiry', 10);
    const { inbound, isBot } = await readForm(c);
    // The "website" field is hidden from people. Only a form-filling bot completes it, and it gets a polite nothing.
    if (!isBot) await fromWebsite({ ...inbound, kind: 'form' });
    return c.json({ ok: true });
  });

  app.post('/gw/chat/start', async (c) => {
    limit(c, 'chat', 10);
    const { inbound } = await readForm(c);
    const startedAt = core.now();
    const got = await fromWebsite({ ...inbound, kind: inbound.text ? 'message' : 'form' });
    if (!got) throw new Refusal(409, 'chat', 'The chat could not start. Please try again.');
    const token = randomToken(24);
    core.db.run(`INSERT INTO chats (token_hash, student_id, created_at) VALUES (?, ?, ?)`, sha256Hex(token), got.studentId, startedAt);
    return c.json({ token });
  });

  const chatOf = (c: Context<PublicEnv>) => {
    const chat = core.db.get<{ student_id: string; created_at: number }>(`SELECT student_id, created_at FROM chats WHERE token_hash = ? AND created_at > ?`, sha256Hex(c.req.header('x-chat') ?? ''), core.now() - DAY);
    if (!chat) throw new Refusal(401, 'chat', 'This chat has ended. Start a new one.');
    return chat;
  };

  app.post('/gw/chat/send', async (c) => {
    limit(c, 'chat-send', 40);
    const chat = chatOf(c);
    const { text } = (await c.req.json().catch(() => ({}))) as { text?: string };
    if (!text?.trim()) throw new Refusal(400, 'empty', 'Write a message first.');
    await fromWebsite({ kind: 'message', studentId: chat.student_id, text: text.trim() });
    return c.json({ ok: true });
  });

  /** Only this session's messages. Someone who types another person's number learns nothing about them. */
  const chatMessages = (chat: { student_id: string; created_at: number }) =>
    core.db
      .all<{ id: string; at: number; direction: string; body: string; who: string | null }>(
        `SELECT e.id, e.at, e.direction, e.body, u.name AS who FROM events e LEFT JOIN users u ON u.id = e.user_id
         WHERE e.student_id = ? AND e.channel = 'webchat' AND e.kind = 'message' AND e.at >= ? AND e.body IS NOT NULL ORDER BY e.at, e.rowid`,
        chat.student_id, chat.created_at,
      )
      .map((e) => ({ id: e.id, at: e.at, mine: e.direction === 'in', text: core.vault.openText(e.body, e.id).replace(TOKEN, '•••••'), who: e.who?.split(' ')[0] ?? null }));

  app.get('/gw/chat/messages', (c) => c.json(chatMessages(chatOf(c))));
  app.get('/gw/chat/stream', (c) => {
    const chat = chatOf(c);
    return streamSSE(c, async (stream) => {
      const stop = core.bus.subscribe((signal) => {
        if (signal.type === 'student' && signal.id === chat.student_id) void stream.writeSSE({ data: JSON.stringify(chatMessages(chat)) });
      });
      stream.onAbort(stop);
      await stream.writeSSE({ data: JSON.stringify(chatMessages(chat)) });
      while (!stream.aborted) {
        await stream.sleep(20_000);
        await stream.writeSSE({ event: 'ping', data: '' });
      }
      stop();
    });
  });

  // ---------- Video, student side ----------

  const roomOf = (c: Context<PublicEnv>) => {
    const room = roomByToken(core, c.req.header('x-room') ?? '');
    if (!room || room.ended_at) throw new Refusal(404, 'room', 'This video link has ended. Ask your counsellor for a new one.');
    return room;
  };
  app.get('/gw/video/room', (c) => {
    const room = roomOf(c);
    const host = core.db.get<{ name: string }>(`SELECT name FROM users WHERE id = ?`, room.user_id);
    return c.json({ host: host?.name.split(' ')[0] ?? 'Your counsellor', institute: core.settings.institute, iceServers: core.iceServers });
  });
  app.post('/gw/video/signal', async (c) => {
    limit(c, 'video', 300);
    const room = roomOf(c);
    const message = (await c.req.json()) as { type?: string };
    if (message.type === 'joined') videoStarted(core, room.id);
    if (message.type === 'left') videoEnded(core, room.id);
    core.bus.publish({ type: 'video', room: room.id, message }, { userId: room.user_id });
    return c.json({ ok: true });
  });
  app.get('/gw/video/stream', (c) => {
    const room = roomOf(c);
    return streamSSE(c, async (stream) => {
      const stop = core.bus.subscribe((signal) => {
        if (signal.type === 'video' && signal.room === `${room.id}/student`) void stream.writeSSE({ data: JSON.stringify(signal.message) });
      });
      stream.onAbort(stop);
      while (!stream.aborted) {
        await stream.writeSSE({ event: 'ping', data: '' });
        await stream.sleep(20_000);
      }
      stop();
    });
  });

  app.get('/gw/health', (c) => c.json({ ok: true }));

  /** Puts a parked message through again and says whether it was saved. Called from the office side by a manager. */
  const replay = async (id: string) => {
    const row = core.db.get<{ channel: Channel; payload: string | null }>(`SELECT channel, payload FROM gateway_log WHERE id = ? AND ok = 0 AND direction = 'in'`, id);
    if (!row?.payload) throw new Refusal(404, 'missing', 'There is nothing to replay.');
    const raw = core.vault.openText(row.payload, id);
    const started = core.now();
    if (row.channel === 'whatsapp') await receiveWhatsApp(raw);
    else await takeOne(row.channel as keyof typeof read, raw);
    // Only now does the old line go. If it failed again, takeOne() has parked it afresh.
    core.db.run(`DELETE FROM gateway_log WHERE id = ?`, id);
    core.log.write({ action: 'gateway.replay', actor: SYSTEM, detail: { channel: row.channel } });
    return !core.db.get(`SELECT 1 FROM gateway_log WHERE ok = 0 AND direction = 'in' AND channel = ? AND at >= ?`, row.channel, started);
  };

  return { app, replay, takeOne };
}
