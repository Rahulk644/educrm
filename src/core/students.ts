import type { Channel, EventMeta, MaskedContact, Stage, StudentDetail, StudentRow, TimelineEvent } from './types.ts';
import { CHANNELS, STAGES } from './types.ts';
import type { Core } from './core.ts';
import { DAY, HOUR, MINUTE } from './core.ts';
import type { User } from './guard.ts';
import type { Value } from './db.ts';
import { normaliseEmail, normalisePhone } from './mask.ts';
import { TOKEN } from './timeline.ts';

/** Which students a person may see. Every query about students goes through this. */
export function scope(user: User): { sql: string; params: Value[] } {
  if (user.role === 'manager') return { sql: `s.erased_at IS NULL`, params: [] };
  if (user.role === 'lead') return { sql: `s.erased_at IS NULL AND s.team_id = ? AND s.consent != 'withdrawn'`, params: [user.team_id] };
  return { sql: `s.erased_at IS NULL AND s.owner_id = ? AND s.consent != 'withdrawn'`, params: [user.id] };
}

type Raw = {
  id: string; name: string; programme: string | null; city: string | null; language: string | null; source: string;
  stage: Stage; stage_at: number; owner_id: string | null; owner_name: string | null; phone: string | null; email: string | null;
  created_at: number; last_activity_at: number; last_channel: Channel | null; last_event_id: string | null; last_body: string | null; last_body_channel: Channel | null;
  waiting_since: number | null; first_due_at: number | null; follow_up_at: number | null; follow_up_note: string | null;
  consent: StudentRow['consent']; minor: number; guardian_consent: number; consent_at: number | null; consent_via: string | null;
  lost_reason: string | null; erase_after: number | null;
};

// Lists read the masked copy of a contact. The encrypted value is not even selected.
const ROW = `
  SELECT s.*, u.name AS owner_name, e.body AS last_body, e.channel AS last_body_channel,
    (SELECT c.masked FROM contacts c WHERE c.student_id = s.id AND c.kind = 'phone' ORDER BY c.is_primary DESC, c.created_at LIMIT 1) AS phone,
    (SELECT c.masked FROM contacts c WHERE c.student_id = s.id AND c.kind = 'email' ORDER BY c.is_primary DESC, c.created_at LIMIT 1) AS email
  FROM students s LEFT JOIN users u ON u.id = s.owner_id LEFT JOIN events e ON e.id = s.last_event_id`;

function toRow(core: Core, raw: Raw): StudentRow {
  const last = raw.last_body && raw.last_event_id ? core.vault.openText(raw.last_body, raw.last_event_id) : null;
  return {
    id: raw.id,
    name: raw.name,
    programme: raw.programme,
    city: raw.city,
    language: raw.language,
    source: raw.source,
    stage: raw.stage,
    stageAt: raw.stage_at,
    owner: raw.owner_id ? { id: raw.owner_id, name: raw.owner_name ?? '' } : null,
    phone: raw.phone,
    email: raw.email,
    createdAt: raw.created_at,
    lastActivityAt: raw.last_activity_at,
    lastChannel: raw.last_channel,
    lastText: last ? last.replace(TOKEN, '•••••').slice(0, 140) : null,
    lastTextChannel: last ? raw.last_body_channel : null,
    waitingSince: raw.waiting_since,
    firstContactDueAt: raw.first_due_at,
    followUpAt: raw.follow_up_at,
    followUpNote: raw.follow_up_note,
    consent: raw.consent,
  };
}

export const PAGE = 50;

export type ListQuery = {
  q?: string;
  stage?: string;
  programme?: string;
  source?: string;
  owner?: string;
  waiting?: boolean;
  sort?: string;
  offset?: number;
  limit?: number;
};

const SORTS: Record<string, string> = {
  recent: 's.last_activity_at DESC',
  newest: 's.created_at DESC',
  name: 's.name COLLATE NOCASE',
  waiting: 's.waiting_since IS NULL, s.waiting_since',
};

export function listStudents(core: Core, user: User, query: ListQuery) {
  const limit = Math.min(Math.max(1, query.limit || PAGE), PAGE);
  const offset = Math.max(0, query.offset || 0);
  const visible = scope(user);
  const where = [visible.sql];
  const params = [...visible.params];
  const add = (sql: string, ...values: Value[]) => {
    where.push(sql);
    params.push(...values);
  };
  if (query.stage && STAGES.includes(query.stage as Stage)) add('s.stage = ?', query.stage);
  if (query.programme) add('s.programme = ?', query.programme);
  if (query.source) add('s.source = ?', query.source);
  if (query.owner === 'none') add('s.owner_id IS NULL');
  else if (query.owner) add('s.owner_id = ?', query.owner);
  if (query.waiting) add('s.waiting_since IS NOT NULL');
  let order = SORTS[query.sort ?? ''] ?? SORTS.recent!;
  const orderParams: Value[] = [];
  const q = query.q?.trim();
  if (q) {
    const phone = normalisePhone(q);
    const email = normaliseEmail(q);
    if (phone || email) {
      // A full number or email finds its student without anyone seeing the stored one.
      add(`s.id IN (SELECT student_id FROM contacts WHERE lookup = ?)`, core.vault.lookup(phone ? 'phone' : 'email', (phone ?? email)!));
    } else {
      const like = `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
      add(`(s.name LIKE ? ESCAPE '\\' OR s.city LIKE ? ESCAPE '\\')`, like, like);
      // Names that start with what was typed come first.
      order = `(s.name LIKE ? ESCAPE '\\') DESC, (s.name LIKE ? ESCAPE '\\') DESC, ${order}`;
      orderParams.push(like.slice(1), `% ${like.slice(1)}`);
    }
  }
  const filter = where.join(' AND ');
  const total = core.db.get<{ n: number }>(`SELECT COUNT(*) AS n FROM students s WHERE ${filter}`, ...params)!.n;
  const rows = core.db.all<Raw>(`${ROW} WHERE ${filter} ORDER BY ${order} LIMIT ? OFFSET ?`, ...params, ...orderParams, limit, offset);
  return { rows: rows.map((raw) => toRow(core, raw)), total, next: offset + rows.length < total ? offset + rows.length : null };
}

export function rowsWhere(core: Core, user: User, sql: string, params: Value[], order: string, limit: number) {
  const visible = scope(user);
  return core.db
    .all<Raw>(`${ROW} WHERE ${visible.sql} AND ${sql} ORDER BY ${order} LIMIT ?`, ...visible.params, ...params, limit)
    .map((raw) => toRow(core, raw));
}

/** Returns nothing when the student does not exist or belongs to someone else. The two look the same from outside. */
export function openStudent(core: Core, user: User, id: string): StudentDetail | undefined {
  const visible = scope(user);
  const raw = core.db.get<Raw>(`${ROW} WHERE s.id = ? AND ${visible.sql}`, id, ...visible.params);
  if (!raw) return undefined;
  const contacts = core.db
    .all<{ id: string; kind: MaskedContact['kind']; label: string; masked: string; is_primary: number }>(
      `SELECT id, kind, label, masked, is_primary FROM contacts WHERE student_id = ? ORDER BY kind DESC, is_primary DESC, created_at`, id,
    )
    // The WhatsApp id matters to the screen only when it is all we have.
    .filter((c, _, all) => c.kind !== 'whatsapp' || !all.some((other) => other.kind === 'phone'))
    .map((c): MaskedContact => ({ id: c.id, kind: c.kind, label: c.label, masked: c.masked, primary: c.is_primary === 1 }));
  return {
    ...toRow(core, raw),
    contacts,
    events: timeline(core, id),
    minor: raw.minor === 1,
    guardianConsent: raw.guardian_consent === 1,
    consentAt: raw.consent_at,
    consentVia: raw.consent_via,
    lostReason: raw.lost_reason,
    whatsappUntil: whatsappWindow(core, id),
    webchatOnline: core.db.get(`SELECT 1 FROM chats WHERE student_id = ? AND created_at > ?`, id, core.now() - DAY) !== undefined,
    eraseAfter: raw.erase_after,
  };
}

function timeline(core: Core, studentId: string): TimelineEvent[] {
  return core.db
    .all<{ id: string; at: number; channel: Channel | null; direction: TimelineEvent['direction']; kind: TimelineEvent['kind']; body: string | null; meta: string; user_id: string | null; user_name: string | null; status: string | null }>(
      `SELECT * FROM (
         SELECT e.id, e.at, e.channel, e.direction, e.kind, e.body, e.meta, e.user_id, u.name AS user_name, e.status, e.rowid AS n
         FROM events e LEFT JOIN users u ON u.id = e.user_id WHERE e.student_id = ? ORDER BY e.at DESC, e.rowid DESC LIMIT 200
       ) ORDER BY at, n`,
      studentId,
    )
    .map((e) => ({
      id: e.id,
      at: e.at,
      channel: e.channel,
      direction: e.direction,
      kind: e.kind,
      text: e.body ? core.vault.openText(e.body, e.id) : null,
      by: e.user_id ? { id: e.user_id, name: e.user_name ?? '' } : null,
      status: e.status,
      meta: JSON.parse(e.meta) as EventMeta,
    }));
}

/** WhatsApp lets a business reply freely for 24 hours after the student last wrote. After that, only approved templates. */
export function whatsappWindow(core: Core, studentId: string) {
  const last = core.db.get<{ at: number | null }>(
    `SELECT MAX(at) AS at FROM events WHERE student_id = ? AND channel = 'whatsapp' AND direction = 'in'`, studentId,
  )?.at;
  const until = last ? last + 24 * HOUR : 0;
  return until > core.now() + MINUTE ? until : null;
}

export function pipeline(core: Core, user: User, filters: { programme?: string; owner?: string }) {
  const where: string[] = [];
  const params: Value[] = [];
  if (filters.programme) { where.push('s.programme = ?'); params.push(filters.programme); }
  if (filters.owner) { where.push('s.owner_id = ?'); params.push(filters.owner); }
  const extra = where.length ? ` AND ${where.join(' AND ')}` : '';
  const visible = scope(user);
  const counts = core.db.all<{ stage: Stage; n: number }>(`SELECT s.stage, COUNT(*) AS n FROM students s WHERE ${visible.sql}${extra} GROUP BY s.stage`, ...visible.params, ...params);
  return STAGES.map((stage) => ({
    stage,
    count: counts.find((c) => c.stage === stage)?.n ?? 0,
    students: rowsWhere(core, user, `s.stage = ?${extra}`, [stage, ...params], 's.waiting_since IS NULL, s.waiting_since, s.last_activity_at DESC', 12),
  }));
}

export const isChannel = (value: unknown): value is Channel => CHANNELS.includes(value as Channel);
