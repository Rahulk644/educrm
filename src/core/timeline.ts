import type { Channel, ContactKind, EventKind, EventMeta, Stage } from './types.ts';
import { STAGES } from './types.ts';
import type { Core } from './core.ts';
import { MINUTE, Refusal } from './core.ts';
import { dropIdNumbers, maskContact, swapContacts } from './mask.ts';
import { newId } from './vault.ts';

// Every channel, note and stage change ends up here, as one row in `events`.

export type NewEvent = {
  studentId: string;
  channel: Channel | null;
  direction: 'in' | 'out' | 'internal';
  kind: EventKind;
  text?: string | null;
  meta?: EventMeta;
  userId?: string | null;
  providerId?: string | null;
  status?: string | null;
  at?: number;
};

/** Saves a contact in the vault, or finds it if this student already has it. */
export function keepContact(core: Core, studentId: string, kind: ContactKind, value: string, label: string, primary = false) {
  const lookup = core.vault.lookup(kind, value);
  const known = core.db.get<{ id: string }>(`SELECT id FROM contacts WHERE student_id = ? AND lookup = ?`, studentId, lookup);
  if (known) return known.id;
  const id = newId('con');
  core.db.run(
    `INSERT INTO contacts (id, student_id, kind, label, value, lookup, masked, is_primary, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    id, studentId, kind, label, core.vault.sealContact(value, id), lookup, maskContact(kind, value), primary ? 1 : 0, core.now(),
  );
  return id;
}

/**
 * Numbers and emails typed inside a message go to the vault. The text keeps a token in their place,
 * so staff see a masked contact they can call or message, but never the number itself.
 */
export function tokenise(core: Core, studentId: string, text: string) {
  return dropIdNumbers(swapContacts(text, (found) => `{{${keepContact(core, studentId, found.kind, found.value, 'Shared in chat')}}}`));
}

export const TOKEN = /\{\{(con_[a-z0-9]+)\}\}/g;

export function addEvent(core: Core, event: NewEvent): string {
  const { db, vault } = core;
  const id = newId('evt');
  const at = event.at ?? core.now();
  db.tx(() => {
    const text = event.text ? tokenise(core, event.studentId, event.text) : null;
    const subject = event.meta?.subject && tokenise(core, event.studentId, event.meta.subject).replace(TOKEN, '•••••');
    db.run(
      `INSERT INTO events (id, student_id, at, channel, direction, kind, body, meta, user_id, provider_id, status) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      id, event.studentId, at, event.channel, event.direction, event.kind, text === null ? null : vault.sealText(text, id),
      JSON.stringify({ ...event.meta, ...(subject ? { subject } : {}) }), event.userId ?? null, event.providerId ?? null, event.status ?? null,
    );
    if (event.direction !== 'internal') {
      // "Last said" keeps pointing at words. A call has none, so it only moves the time and channel.
      db.run(
        `UPDATE students SET last_activity_at = MAX(last_activity_at, ?), last_channel = ?, last_event_id = COALESCE(?, last_event_id) WHERE id = ?`,
        at, event.channel, text === null ? null : id, event.studentId,
      );
    }
  });
  announce(core, event.studentId);
  return id;
}

export function setStatus(core: Core, eventId: string, status: string, meta: EventMeta = {}, providerId?: string) {
  const event = core.db.get<{ student_id: string; meta: string }>(`SELECT student_id, meta FROM events WHERE id = ?`, eventId);
  if (!event) return;
  core.db.run(
    `UPDATE events SET status = ?, meta = ?, provider_id = COALESCE(?, provider_id) WHERE id = ?`,
    status, JSON.stringify({ ...JSON.parse(event.meta), ...meta }), providerId ?? null, eventId,
  );
  announce(core, event.student_id);
}

/** Tells the owner's and the team's open screens that something changed. */
export function announce(core: Core, studentId: string) {
  const student = core.db.get<{ owner_id: string | null; team_id: string | null }>(`SELECT owner_id, team_id FROM students WHERE id = ?`, studentId);
  core.bus.publish({ type: 'student', id: studentId }, { userId: student?.owner_id, teamId: student?.team_id });
}

/** The student wrote or called: someone now owes them an answer. */
export function markWaiting(core: Core, studentId: string, at: number) {
  core.db.run(`UPDATE students SET waiting_since = COALESCE(waiting_since, ?) WHERE id = ?`, at, studentId);
}

/** Staff reached the student: the wait is over, and a new lead becomes a contacted one. */
export function markContacted(core: Core, studentId: string, userId: string | null) {
  const student = core.db.get<{ stage: Stage; first_contacted_at: number | null }>(`SELECT stage, first_contacted_at FROM students WHERE id = ?`, studentId);
  if (!student) return;
  core.db.run(`UPDATE students SET waiting_since = NULL, first_contacted_at = COALESCE(first_contacted_at, ?), first_due_at = NULL WHERE id = ?`, core.now(), studentId);
  if (student.stage === 'new') moveStage(core, studentId, 'contacted', userId, 'First contact made');
}

export function moveStage(core: Core, studentId: string, to: Stage, userId: string | null, reason?: string) {
  const student = core.db.get<{ stage: Stage; furthest: number }>(`SELECT stage, furthest FROM students WHERE id = ?`, studentId);
  if (!student) throw new Refusal(404, 'missing', 'That student is not in EduCRM.');
  if (student.stage === to) return;
  const step = to === 'lost' ? student.furthest : Math.max(student.furthest, STAGES.indexOf(to));
  core.db.tx(() => {
    core.db.run(`UPDATE students SET stage = ?, stage_at = ?, furthest = ?, lost_reason = ? WHERE id = ?`, to, core.now(), step, to === 'lost' ? (reason ?? null) : null, studentId);
    // The chase is over, so what was planned for it goes. A follow-up set after this still counts, and so does a new message.
    if (to === 'lost' || to === 'enrolled') core.db.run(`UPDATE students SET follow_up_at = NULL, follow_up_note = NULL WHERE id = ?`, studentId);
    if (to === 'lost') core.db.run(`UPDATE students SET waiting_since = NULL, first_due_at = NULL WHERE id = ?`, studentId);
    addEvent(core, { studentId, channel: null, direction: 'internal', kind: 'stage', userId, meta: { from: student.stage, to, ...(reason ? { reason } : {}) } });
  });
}

export function firstContactDue(core: Core, at = core.now()) {
  return at + core.settings.firstContactMinutes * MINUTE;
}
