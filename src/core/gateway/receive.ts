import type { Channel, ContactKind, EventKind, EventMeta } from '../types.ts';
import type { Core } from '../core.ts';
import { DAY } from '../core.ts';
import { assign, pickCounsellor } from '../allocation.ts';
import { normaliseEmail, normalisePhone, withoutContacts } from '../mask.ts';
import { addEvent, firstContactDue, keepContact, markContacted, markWaiting, setStatus } from '../timeline.ts';
import { isStop, languageOf, programmeIn, topicOf } from '../topics.ts';
import { newId } from '../vault.ts';

/** What every channel is turned into before anything else happens. */
export type Inbound = {
  channel: Channel;
  kind: EventKind;
  /** The provider's own id. The same one twice is ignored. */
  providerId?: string;
  at?: number;
  phone?: string;
  email?: string;
  /** WhatsApp's own id for this person. Always sent, even when they keep their number hidden behind a username. */
  whatsappId?: string;
  name?: string;
  studentId?: string;
  text?: string;
  meta?: EventMeta;
  status?: string;
  lead?: { programme?: string; city?: string; language?: string; source?: string; minor?: boolean };
  consentGiven?: boolean;
};

export type StatusUpdate = { channel: Channel; providerId: string; eventId?: string; status: string; error?: string; seconds?: number };

export type Received = { studentId: string; eventId: string | null; isNew: boolean; duplicate: boolean };

const SOURCE: Record<Channel, string> = {
  whatsapp: 'WhatsApp',
  call: 'Phone call',
  sms: 'SMS',
  email: 'Email',
  webchat: 'Website chat',
  video: 'Video',
  walkin: 'Walk-in',
};

/** The one door in. Finds or creates the student, saves the event, and hands a new lead to a counsellor. */
export function receive(core: Core, inbound: Inbound): Received {
  const { db } = core;
  const at = Math.min(inbound.at ?? core.now(), core.now());
  const result = db.tx((): Received => {
    if (inbound.providerId) {
      const seen = db.get<{ id: string; student_id: string }>(`SELECT id, student_id FROM events WHERE channel = ? AND provider_id = ?`, inbound.channel, inbound.providerId);
      if (seen) return { studentId: seen.student_id, eventId: seen.id, isNew: false, duplicate: true };
    }
    const phone = inbound.phone ? normalisePhone(inbound.phone) : null;
    const email = inbound.email ? normaliseEmail(inbound.email) : null;
    const { whatsappId } = inbound;
    const known = inbound.studentId ?? findStudent(core, [['whatsapp', whatsappId], ['phone', phone], ['email', email]]);
    const { lead = {}, text: said = '' } = inbound;
    inbound = {
      ...inbound,
      name: tidy(inbound.name),
      lead: {
        ...lead,
        city: tidy(lead.city),
        source: tidy(lead.source),
        // What they wrote often says which programme and language, and both decide who should answer.
        programme: tidy(lead.programme) ?? programmeIn(said, core.settings.programmes),
        language: tidy(lead.language) ?? languageOf(said),
      },
    };
    const studentId = known ?? createLead(core, inbound, at);
    if (phone) keepContact(core, studentId, 'phone', phone, 'Own number', !hasContact(core, studentId, 'phone'));
    if (email) keepContact(core, studentId, 'email', email, 'Own email', !hasContact(core, studentId, 'email'));
    if (whatsappId) keepContact(core, studentId, 'whatsapp', whatsappId, 'On WhatsApp');
    if (known) fillGaps(core, studentId, inbound);

    const text = inbound.text?.slice(0, 4000);
    const topic = text && inbound.kind === 'message' ? topicOf(text) : undefined;
    const eventId = addEvent(core, {
      studentId,
      channel: inbound.channel,
      direction: 'in',
      kind: inbound.kind,
      text,
      at,
      meta: { ...inbound.meta, ...(topic ? { topic } : {}) },
      providerId: inbound.providerId,
      status: inbound.status ?? null,
    });
    if (text && inbound.kind === 'message' && isStop(text)) withdrawConsent(core, studentId, `Sent "${text.trim()}" on ${SOURCE[inbound.channel]}`);
    else if (inbound.kind === 'call' && inbound.status === 'completed') markContacted(core, studentId, null);
    else markWaiting(core, studentId, at);
    return { studentId, eventId, isNew: !known, duplicate: false };
  });
  if (result.duplicate) return result;

  if (result.isNew) allocate(core, result.studentId);
  const student = db.get<{ name: string; owner_id: string | null; team_id: string | null }>(`SELECT name, owner_id, team_id FROM students WHERE id = ?`, result.studentId)!;
  core.bus.publish({ type: 'incoming', studentId: result.studentId, channel: inbound.channel, name: student.name.split(' ')[0]! }, { userId: student.owner_id, teamId: student.team_id });
  return result;
}

/** Profile names and form fields are shown as they are, so a number or email inside one is taken out. */
const tidy = (value: string | undefined) => (value && withoutContacts(value).slice(0, 80)) || undefined;

/** One phone can belong to two students in a family. The one spoken to last is the likelier match. */
function findStudent(core: Core, contacts: [ContactKind, string | null | undefined][]) {
  for (const [kind, value] of contacts) {
    if (!value) continue;
    const match = core.db.get<{ id: string }>(
      `SELECT s.id FROM contacts c JOIN students s ON s.id = c.student_id WHERE c.lookup = ? AND s.erased_at IS NULL
       ORDER BY s.stage IN ('enrolled', 'lost'), c.is_primary DESC, s.last_activity_at DESC LIMIT 1`,
      core.vault.lookup(kind, value),
    );
    if (match) return match.id;
  }
  return null;
}

/** WhatsApp gives people a new id when they change number, and tells us both. The new one is added to the same student. */
export function renameWhatsApp(core: Core, from: string, to: string) {
  const studentId = findStudent(core, [['whatsapp', from]]);
  if (studentId) keepContact(core, studentId, 'whatsapp', to, 'On WhatsApp');
}

const hasContact = (core: Core, studentId: string, kind: ContactKind) =>
  core.db.get(`SELECT 1 FROM contacts WHERE student_id = ? AND kind = ?`, studentId, kind) !== undefined;

function createLead(core: Core, inbound: Inbound, at: number) {
  const id = newId('stu');
  const { lead = {} } = inbound;
  core.db.run(
    `INSERT INTO students (id, name, programme, city, language, source, stage, stage_at, created_at, first_due_at, last_activity_at, minor, consent, consent_at, consent_via)
     VALUES (?, ?, ?, ?, ?, ?, 'new', ?, ?, ?, ?, ?, ?, ?, ?)`,
    id, inbound.name ?? 'New enquiry', lead.programme ?? null, lead.city ?? null, lead.language ?? null, lead.source ?? SOURCE[inbound.channel],
    at, at, firstContactDue(core, at), at, lead.minor ? 1 : 0, inbound.consentGiven ? 'given' : 'notice', at,
    inbound.consentGiven ? `Ticked on ${SOURCE[inbound.channel].toLowerCase()} form` : `Wrote to us by ${SOURCE[inbound.channel]}`,
  );
  return id;
}

/** A known student who fills a form may tell us something we did not have. Never overwrites. */
function fillGaps(core: Core, studentId: string, { lead, consentGiven }: Inbound) {
  core.db.run(
    `UPDATE students SET programme = COALESCE(programme, ?), city = COALESCE(city, ?), language = COALESCE(language, ?) WHERE id = ?`,
    lead?.programme ?? null, lead?.city ?? null, lead?.language ?? null, studentId,
  );
  // Someone who opted out and now contacts us again has reopened the conversation themselves.
  core.db.run(
    `UPDATE students SET consent = ?, consent_at = ?, erase_after = NULL, consent_via = 'Contacted us again' WHERE id = ? AND consent = 'withdrawn'`,
    consentGiven ? 'given' : 'notice', core.now(), studentId,
  );
}

export function allocate(core: Core, studentId: string) {
  const lead = core.db.get<{ programme: string | null; language: string | null }>(`SELECT programme, language FROM students WHERE id = ?`, studentId);
  const pick = lead && pickCounsellor(core, lead);
  if (pick) assign(core, studentId, pick.person.id, null, `${pick.person.name.split(' ')[0]} ${pick.reason}`);
}

/** Closes the record to everyone but managers and sets the day it is erased. */
export function withdrawConsent(core: Core, studentId: string, via: string, userId: string | null = null) {
  const eraseAfter = core.now() + core.settings.keepDays * DAY;
  core.db.run(
    `UPDATE students SET consent = 'withdrawn', consent_at = ?, consent_via = ?, erase_after = ?, waiting_since = NULL, first_due_at = NULL, follow_up_at = NULL WHERE id = ?`,
    core.now(), via, eraseAfter, studentId,
  );
  addEvent(core, { studentId, channel: null, direction: 'internal', kind: 'consent', userId, meta: { reason: via } });
}

/** Removes everything personal from records whose time is up. Counts for reports survive; the person does not. */
export function eraseDue(core: Core) {
  const due = core.db.all<{ id: string }>(`SELECT id FROM students WHERE erase_after < ? AND erased_at IS NULL`, core.now());
  for (const { id } of due) {
    core.db.tx(() => {
      core.db.run(`DELETE FROM contacts WHERE student_id = ?`, id);
      core.db.run(`DELETE FROM chats WHERE student_id = ?`, id);
      core.db.run(`UPDATE events SET body = NULL, meta = '{}' WHERE student_id = ?`, id);
      core.db.run(`UPDATE students SET name = 'Erased', city = NULL, language = NULL, follow_up_note = NULL, erased_at = ? WHERE id = ?`, core.now(), id);
    });
  }
  return due.length;
}

export function applyStatus(core: Core, update: StatusUpdate) {
  const event =
    core.db.get<{ id: string; student_id: string; kind: string; status: string | null; user_id: string | null }>(
      `SELECT id, student_id, kind, status, user_id FROM events WHERE channel = ? AND provider_id = ?`, update.channel, update.providerId,
    ) ??
    (update.eventId
      ? core.db.get<{ id: string; student_id: string; kind: string; status: string | null; user_id: string | null }>(`SELECT id, student_id, kind, status, user_id FROM events WHERE id = ?`, update.eventId)
      : undefined);
  if (!event) return false;
  // Providers do not promise order. "Delivered" must not undo "read".
  const order = ['sending', 'sent', 'delivered', 'read'];
  if (event.kind === 'message' && order.includes(update.status) && order.indexOf(update.status) <= order.indexOf(event.status ?? '')) return true;
  setStatus(core, event.id, update.status, {
    ...(update.error ? { error: withoutContacts(update.error) } : {}),
    ...(update.seconds ? { seconds: update.seconds } : {}),
  });
  if (event.kind === 'call') {
    if (update.status === 'completed') markContacted(core, event.student_id, event.user_id);
    core.bus.publish({ type: 'call', id: event.id, studentId: event.student_id, status: update.status }, { userId: event.user_id });
  }
  return true;
}
