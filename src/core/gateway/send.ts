import type { Channel, Consent, ContactKind, EventMeta, Template } from '../types.ts';
import { CHANNEL_NAME } from '../types.ts';
import type { Core } from '../core.ts';
import { DAY, HOUR, MINUTE, Refusal } from '../core.ts';
import type { Actor } from '../access-log.ts';
import { SYSTEM } from '../access-log.ts';
import { raiseAlert } from '../guard.ts';
import { givesContact, withoutContacts } from '../mask.ts';
import { TOKEN, addEvent, markContacted, setStatus } from '../timeline.ts';
import { whatsappWindow } from '../students.ts';
import { newId, randomToken, sha256Hex } from '../vault.ts';
import * as exotel from './exotel.ts';
import * as whatsapp from './whatsapp.ts';
import { ProviderError } from './provider.ts';
import { TEMPLATES, fill } from './templates.ts';

// The one door out. This is the only file that turns a stored contact back into a number or address,
// it does so at the moment of dialling or sending, and it logs each time.

type Student = { id: string; name: string; programme: string | null; consent: Consent; owner_id: string | null; owner_name: string | null };

function mustReach(core: Core, studentId: string): Student {
  const student = core.db.get<Student>(
    `SELECT s.id, s.name, s.programme, s.consent, s.owner_id, u.name AS owner_name FROM students s LEFT JOIN users u ON u.id = s.owner_id WHERE s.id = ? AND s.erased_at IS NULL`,
    studentId,
  );
  if (!student) throw new Refusal(404, 'missing', 'That student is not in EduCRM.');
  if (student.consent === 'withdrawn') throw new Refusal(409, 'consent', `${student.name} asked us to stop. We cannot contact them.`);
  return student;
}

function mustBeOn(core: Core, channel: Channel) {
  if (core.providers.off.includes(channel)) throw new Refusal(409, 'off', `${CHANNEL_NAME[channel]} is not connected yet. Your manager can add the account.`);
}

/** Where a message on this channel goes. WhatsApp falls back to its own id when the student hides their number. */
function addressFor(core: Core, studentId: string, channel: Channel, contactId?: string) {
  if (channel === 'email') return pickContact(core, studentId, 'email', contactId);
  const hidden = channel === 'whatsapp' && !contactId && !core.db.get(`SELECT 1 FROM contacts WHERE student_id = ? AND kind = 'phone'`, studentId);
  return pickContact(core, studentId, hidden ? 'whatsapp' : 'phone', contactId);
}

function pickContact(core: Core, studentId: string, kind: ContactKind, contactId?: string) {
  const contact = core.db.get<{ id: string }>(
    contactId
      ? `SELECT id FROM contacts WHERE student_id = ? AND kind = ? AND id = ?`
      : `SELECT id FROM contacts WHERE student_id = ? AND kind = ? ORDER BY is_primary DESC, created_at LIMIT 1`,
    ...(contactId ? [studentId, kind, contactId] : [studentId, kind]),
  );
  if (!contact) throw new Refusal(409, 'no-contact', kind === 'email' ? 'There is no email address for this student yet.' : 'There is no phone number for this student yet.');
  return contact.id;
}

function reveal(core: Core, contactId: string, studentId: string, channel: Channel, actor: Actor) {
  const row = core.db.get<{ value: string }>(`SELECT value FROM contacts WHERE id = ?`, contactId)!;
  core.log.write({ action: 'contact.used', actor, studentId, detail: { channel, contact: contactId } });
  return core.vault.openContact(row.value, contactId);
}

/** Runs one provider call and records how it went, so the gateway page can show health and retry failures. */
async function through<T>(core: Core, channel: Channel, eventId: string, work: () => Promise<T>, attempts = 1): Promise<T | null> {
  const started = performance.now();
  const save = (ok: boolean, reason: string | null, next: number | null) =>
    core.db.run(
      `INSERT INTO gateway_log (id, at, channel, direction, ok, ms, reason, event_id, attempts, next_try_at) VALUES (?, ?, ?, 'out', ?, ?, ?, ?, ?, ?)`,
      newId('gwl'), core.now(), channel, ok ? 1 : 0, performance.now() - started, reason, eventId, attempts, next,
    );
  try {
    const result = await work();
    save(true, null, null);
    return result;
  } catch (error) {
    const reason = withoutContacts(error instanceof Error ? error.message : String(error));
    // Anything that is not a clear "no" from the provider (a dropped line, a timeout) is worth another try.
    const retry = (!(error instanceof ProviderError) || error.retry) && attempts < 5;
    save(false, reason, retry ? core.now() + 2 ** attempts * 30_000 : null);
    setStatus(core, eventId, retry ? 'retrying' : 'failed', { error: reason });
    return null;
  }
}

// ---------- Messages ----------

export type MessageInput = { channel: Channel; text?: string; templateId?: string; subject?: string; contactId?: string };

export async function sendMessage(core: Core, actor: Actor, studentId: string, input: MessageInput, auto = false) {
  const student = mustReach(core, studentId);
  const { channel } = input;
  mustBeOn(core, channel);
  const template = input.templateId ? TEMPLATES.find((t) => t.id === input.templateId) : undefined;
  if (input.templateId && !template) throw new Refusal(400, 'template', 'That template does not exist.');
  const text = (template ? fill(template.body, values(core, student)) : (input.text ?? '')).trim();
  if (!text) throw new Refusal(400, 'empty', 'Write a message first.');
  if (text.length > 4000) throw new Refusal(400, 'long', 'Keep the message under 4,000 characters.');
  if (!template) refuseContactSharing(core, actor, studentId, text);
  if (input.subject) refuseContactSharing(core, actor, studentId, input.subject);

  if (channel === 'whatsapp' && !whatsappWindow(core, studentId) && !template?.approvedFor.includes('whatsapp')) {
    throw new Refusal(409, 'window', `${student.name.split(' ')[0]} has not written on WhatsApp in the last 24 hours. Pick an approved message instead.`);
  }
  if (channel === 'sms' && !template?.approvedFor.includes('sms')) {
    throw new Refusal(409, 'template', 'Indian SMS rules allow approved templates only. Pick one.');
  }
  if (!['whatsapp', 'sms', 'email', 'webchat'].includes(channel)) throw new Refusal(400, 'channel', 'You cannot send a message on that channel.');

  const contactId = channel === 'webchat' ? undefined : addressFor(core, studentId, channel, input.contactId);
  if (channel === 'webchat' && !core.db.get(`SELECT 1 FROM chats WHERE student_id = ? AND created_at > ?`, studentId, core.now() - DAY)) {
    throw new Refusal(409, 'offline', `${student.name.split(' ')[0]} is no longer on the website chat. Use another channel.`);
  }

  const asked = channel === 'email' ? lastMail(core, studentId) : undefined;
  const meta: EventMeta = {
    ...(contactId ? { contact: contactId } : {}),
    ...(template ? { template: template.name, templateId: template.id } : {}),
    ...(channel === 'email' ? { subject: input.subject?.trim() || (asked?.subject ? `Re: ${asked.subject.replace(/^re:\s*/i, '')}` : `Your admission at ${core.settings.institute}`) } : {}),
    ...(auto ? { auto: true } : {}),
  };
  const eventId = addEvent(core, { studentId, channel, direction: 'out', kind: 'message', text, meta, userId: actor.userId, status: 'sending' });
  core.log.write({ action: 'message.send', actor, studentId, detail: { channel, ...(template ? { template: template.id } : {}) } });
  if (!auto) markContacted(core, studentId, actor.userId);
  await deliver(core, eventId, actor);
  return eventId;
}

/** Sends a saved message. Used for the first try and for every retry. */
export async function deliver(core: Core, eventId: string, actor: Actor = SYSTEM, attempts = 1) {
  const event = core.db.get<{ student_id: string; channel: Channel; body: string; meta: string }>(`SELECT student_id, channel, body, meta FROM events WHERE id = ?`, eventId);
  if (!event) return;
  const meta = JSON.parse(event.meta) as EventMeta;
  const text = core.vault.openText(event.body, eventId).replace(TOKEN, 'our office line');
  if (event.channel === 'webchat') {
    core.db.run(`INSERT INTO gateway_log (id, at, channel, direction, ok, ms, event_id) VALUES (?, ?, 'webchat', 'out', 1, 0, ?)`, newId('gwl'), core.now(), eventId);
    return setStatus(core, eventId, 'delivered');
  }
  const student = mustReach(core, event.student_id);
  const to = reveal(core, meta.contact!, event.student_id, event.channel, actor);
  const id = await through(core, event.channel, eventId, () => carry(core, event.channel, to, text, student, meta, eventId), attempts);
  if (id) setStatus(core, eventId, 'sent', {}, id);
}

function carry(core: Core, channel: Channel, to: string, text: string, student: Student, meta: EventMeta, eventId: string): Promise<string> {
  const { providers, http } = core;
  const template = TEMPLATES.find((t) => t.id === meta.templateId);
  if (channel === 'whatsapp') {
    const body = !template || whatsappWindow(core, student.id) ? { text } : { template: template.id, values: order(template, values(core, student)) };
    return whatsapp.send(providers.whatsapp, http, to, body);
  }
  if (channel === 'sms') {
    return exotel.sendSms(providers.exotel, http, { to, text, dltTemplateId: template?.dltId ?? '', callback: `${core.publicUrl}/gw/sms/${providers.exotel.webhookSecret}/status` });
  }
  const messageId = `<${eventId}@${providers.mailbox.address.split('@')[1]}>`;
  const inReplyTo = lastMail(core, student.id)?.id;
  return providers.mailbox.send({ to, subject: meta.subject ?? '', text, messageId, ...(inReplyTo?.startsWith('<') ? { inReplyTo } : {}) }).then(() => messageId);
}

/** The email being answered, so the reply lands in the same thread in the student's inbox. */
const lastMail = (core: Core, studentId: string) =>
  core.db.get<{ id: string; subject: string | null }>(
    `SELECT provider_id AS id, json_extract(meta, '$.subject') AS subject FROM events WHERE student_id = ? AND channel = 'email' AND direction = 'in' AND provider_id IS NOT NULL ORDER BY at DESC LIMIT 1`, studentId,
  );

function values(core: Core, student: Student): Record<string, string> {
  return {
    name: student.name.split(' ')[0]!,
    programme: student.programme ?? 'your programme',
    counsellor: student.owner_name?.split(' ')[0] ?? 'the admissions team',
    institute: core.settings.institute,
  };
}
const order = (template: Template, all: Record<string, string>) => [...template.body.matchAll(/\{\{(\w+)\}\}/g)].map((m) => all[m[1]!] ?? '');

/** Moving a chat to a personal phone usually starts with someone typing a number, so numbers and addresses cannot be sent. */
function refuseContactSharing(core: Core, actor: Actor, studentId: string, text: string) {
  // Half a number now and the other half in the next message is still a number.
  const last = core.db.get<{ id: string; body: string }>(
    `SELECT id, body FROM events WHERE student_id = ? AND user_id = ? AND kind = 'message' AND at > ? AND body IS NOT NULL ORDER BY at DESC, rowid DESC LIMIT 1`,
    studentId, actor.userId, core.now() - 10 * MINUTE,
  );
  if (!givesContact(text) && !(last && givesContact(`${core.vault.openText(last.body, last.id)} ${text}`))) return;
  core.log.write({ action: 'message.blocked', actor, studentId, ok: false, detail: { reason: 'contact in message' } });
  raiseAlert(core, 'contact', `${actor.name ?? 'Someone'} tried to send a phone number or email`, 'The message was not sent.', actor.userId);
  throw new Refusal(409, 'contact-sharing', 'Phone numbers and emails cannot be sent to students. Ask them to use this chat or the office line.');
}

// ---------- Calls ----------

export async function startCall(core: Core, actor: Actor, studentId: string, contactId?: string) {
  mustReach(core, studentId);
  mustBeOn(core, 'call');
  const contact = pickContact(core, studentId, 'phone', contactId);
  const desk = core.db.get<{ id: string; desk_phone: string | null }>(`SELECT id, desk_phone FROM users WHERE id = ?`, actor.userId);
  if (!desk?.desk_phone) throw new Refusal(409, 'desk', 'Your desk phone is not set up yet. Ask your manager to add it.');
  const { exotel: account } = core.providers;
  const eventId = addEvent(core, { studentId, channel: 'call', direction: 'out', kind: 'call', userId: actor.userId, meta: { contact }, status: 'ringing' });
  core.log.write({ action: 'call.start', actor, studentId });
  const student = reveal(core, contact, studentId, 'call', actor);
  const id = await through(core, 'call', eventId, () =>
    exotel.connectCall(account, core.http, {
      desk: core.vault.openContact(desk.desk_phone!, desk.id),
      student,
      reference: eventId,
      callback: `${core.publicUrl}/gw/voice/${account.webhookSecret}/status`,
    }), 5);
  if (!id) throw new Refusal(409, 'call-failed', 'The call could not be placed. Try again in a minute.');
  // The provider may have reported progress before its own reply reached us, so only the id is added here.
  core.db.run(`UPDATE events SET provider_id = ? WHERE id = ?`, id, eventId);
  return eventId;
}

/** Where a student's incoming call should ring: their own counsellor's desk, if that person is in. */
export function deskFor(core: Core, phone: string) {
  const row = core.db.get<{ id: string; desk_phone: string; student_id: string; name: string }>(
    `SELECT u.id, u.desk_phone, s.id AS student_id, s.name FROM contacts c JOIN students s ON s.id = c.student_id JOIN users u ON u.id = s.owner_id
     WHERE c.lookup = ? AND u.available = 1 AND u.desk_phone IS NOT NULL ORDER BY s.last_activity_at DESC LIMIT 1`,
    core.vault.lookup('phone', phone),
  );
  if (!row) return null;
  // The counsellor's screen shows who is calling while the desk phone is still ringing.
  core.bus.publish({ type: 'incoming', studentId: row.student_id, channel: 'call', name: row.name.split(' ')[0]! }, { userId: row.id });
  return core.vault.openContact(row.desk_phone, row.id);
}

// ---------- Video ----------

export async function startVideo(core: Core, actor: Actor, studentId: string) {
  const student = mustReach(core, studentId);
  const token = randomToken(16);
  const room = newId('room');
  const link = `${core.publicUrl}/v/${token}`;
  const invite = TEMPLATES.find((t) => t.id === 'video_invite')!;
  const text = fill(invite.body, { ...values(core, student), link });
  const online = core.db.get(`SELECT 1 FROM chats WHERE student_id = ? AND created_at > ?`, studentId, core.now() - 10 * MINUTE);
  const channel: Channel = online ? 'webchat' : whatsappWindow(core, studentId) ? 'whatsapp' : 'sms';
  mustBeOn(core, channel);
  const contact = channel === 'webchat' ? undefined : addressFor(core, studentId, channel);
  const eventId = addEvent(core, { studentId, channel: 'video', direction: 'out', kind: 'video', userId: actor.userId, status: 'invited', meta: { via: channel } });
  core.db.run(`INSERT INTO rooms (id, token_hash, student_id, user_id, event_id, created_at) VALUES (?, ?, ?, ?, ?, ?)`, room, sha256Hex(token), studentId, actor.userId, eventId, core.now());
  core.log.write({ action: 'video.start', actor, studentId, detail: { via: channel } });
  if (channel === 'webchat') {
    addEvent(core, { studentId, channel: 'webchat', direction: 'out', kind: 'message', text, userId: actor.userId, status: 'delivered', meta: { auto: true } });
  } else {
    const to = reveal(core, contact!, studentId, channel, actor);
    await through(core, channel, eventId, () =>
      channel === 'whatsapp'
        ? whatsapp.send(core.providers.whatsapp, core.http, to, { text })
        : exotel.sendSms(core.providers.exotel, core.http, { to, text, dltTemplateId: invite.dltId, callback: `${core.publicUrl}/gw/sms/${core.providers.exotel.webhookSecret}/status` }), 5);
  }
  return { room, eventId, link: core.demo ? link : null };
}

export function roomByToken(core: Core, token: string) {
  return core.db.get<{ id: string; student_id: string; user_id: string; event_id: string; started_at: number | null; ended_at: number | null }>(
    `SELECT id, student_id, user_id, event_id, started_at, ended_at FROM rooms WHERE token_hash = ? AND created_at > ?`, sha256Hex(token), core.now() - 2 * HOUR,
  );
}

export function videoStarted(core: Core, roomId: string) {
  const room = core.db.get<{ event_id: string; student_id: string; user_id: string; started_at: number | null }>(`SELECT event_id, student_id, user_id, started_at FROM rooms WHERE id = ?`, roomId);
  if (!room || room.started_at) return;
  core.db.run(`UPDATE rooms SET started_at = ? WHERE id = ?`, core.now(), roomId);
  setStatus(core, room.event_id, 'live');
  markContacted(core, room.student_id, room.user_id);
}

export function videoEnded(core: Core, roomId: string) {
  const room = core.db.get<{ event_id: string; started_at: number | null; ended_at: number | null }>(`SELECT event_id, started_at, ended_at FROM rooms WHERE id = ?`, roomId);
  if (!room || room.ended_at) return;
  core.db.run(`UPDATE rooms SET ended_at = ? WHERE id = ?`, core.now(), roomId);
  setStatus(core, room.event_id, room.started_at ? 'completed' : 'missed', room.started_at ? { seconds: Math.round((core.now() - room.started_at) / 1000) } : {});
}

// ---------- Automatic ----------

/** The first reply to someone who writes to us: who we are, what we use their details for, and how to stop. */
export async function sendNotice(core: Core, studentId: string, channel: Channel) {
  if (channel !== 'whatsapp') return;
  await sendMessage(core, SYSTEM, studentId, { channel, templateId: 'welcome_notice' }, true).catch(() => undefined);
}

export async function retryFailed(core: Core) {
  const due = core.db.all<{ id: string; event_id: string; attempts: number }>(
    `SELECT id, event_id, attempts FROM gateway_log WHERE ok = 0 AND direction = 'out' AND next_try_at < ? LIMIT 10`, core.now(),
  );
  for (const row of due) {
    await retry(core, row);
  }
}

/** Sends once more and says whether it went. */
export async function retry(core: Core, row: { id: string; event_id: string; attempts: number }) {
  core.db.run(`DELETE FROM gateway_log WHERE id = ?`, row.id); // deliver() writes a fresh line with the outcome
  try {
    await deliver(core, row.event_id, SYSTEM, row.attempts + 1);
  } catch (error) {
    // We may no longer write to them, for example because they asked us to stop since the first try.
    setStatus(core, row.event_id, 'failed', { error: error instanceof Refusal ? error.message : 'It could not be sent.' });
    return false;
  }
  return !core.db.get(`SELECT 1 FROM gateway_log WHERE event_id = ? AND ok = 0`, row.event_id);
}
