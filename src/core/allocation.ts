import type { Core } from './core.ts';
import { DAY, MINUTE } from './core.ts';
import { addEvent, announce, firstContactDue } from './timeline.ts';

type Candidate = { id: string; name: string; team_id: string; capacity: number; last_assigned_at: number; programmes: string; languages: string; open: number };

const list = (json: string) => JSON.parse(json) as string[];

/**
 * Picks who gets a new lead: someone who handles the programme and speaks the language, with the most room.
 * If nobody fits both, language gives way first, then programme. The reason is saved on the timeline,
 * so nobody has to ask why a lead went where it did.
 */
export function pickCounsellor(core: Core, lead: { programme: string | null; language: string | null }, notUserId?: string) {
  const people = core.db.all<Candidate>(
    `SELECT u.id, u.name, u.team_id, u.capacity, u.last_assigned_at, u.programmes, u.languages,
            (SELECT COUNT(*) FROM students s WHERE s.owner_id = u.id AND s.stage NOT IN ('enrolled', 'lost') AND s.erased_at IS NULL) AS open
     FROM users u WHERE u.role = 'counsellor' AND u.available = 1 AND u.locked IS NULL AND u.team_id IS NOT NULL`,
  );
  const free = people.filter((p) => p.id !== notUserId && p.open < p.capacity);
  if (!free.length) return null;

  const { matchProgramme, matchLanguage } = core.settings;
  const handles = (p: Candidate) => !matchProgramme || !lead.programme || list(p.programmes).includes(lead.programme);
  const speaks = (p: Candidate) => !matchLanguage || !lead.language || list(p.languages).includes(lead.language);
  const both = free.filter((p) => handles(p) && speaks(p));
  const programmeOnly = free.filter(handles);
  const pool = both.length ? both : programmeOnly.length ? programmeOnly : free;
  const best = pool.reduce((a, b) => {
    const difference = a.open / a.capacity - b.open / b.capacity;
    return difference < 0 || (difference === 0 && a.last_assigned_at <= b.last_assigned_at) ? a : b;
  });

  const why = [
    matchProgramme && lead.programme && handles(best) ? `handles ${lead.programme}` : null,
    matchLanguage && lead.language && speaks(best) ? `speaks ${lead.language}` : null,
    `${best.open} of ${best.capacity} places taken`,
  ].filter(Boolean);
  return { person: best, reason: why.join(', ') };
}

export function assign(core: Core, studentId: string, userId: string, byUserId: string | null, reason: string) {
  const person = core.db.get<{ id: string; name: string; team_id: string | null }>(`SELECT id, name, team_id FROM users WHERE id = ?`, userId);
  if (!person) return;
  const before = core.db.get<{ owner_id: string | null; team_id: string | null; first_contacted_at: number | null }>(
    `SELECT owner_id, team_id, first_contacted_at FROM students WHERE id = ?`, studentId,
  );
  core.db.tx(() => {
    core.db.run(
      `UPDATE students SET owner_id = ?, team_id = ?, first_due_at = ? WHERE id = ?`,
      person.id, person.team_id, before?.first_contacted_at ? null : firstContactDue(core), studentId,
    );
    core.db.run(`UPDATE users SET last_assigned_at = ? WHERE id = ?`, core.now(), person.id);
    addEvent(core, { studentId, channel: null, direction: 'internal', kind: 'assigned', userId: byUserId, meta: { to: person.name, reason } });
  });
  if (before?.owner_id && before.owner_id !== person.id) {
    core.bus.publish({ type: 'student', id: studentId }, { userId: before.owner_id, teamId: before.team_id });
  }
  announce(core, studentId);
}

/** New leads nobody has contacted in time go to the next free counsellor. Runs every half minute. */
export function reassignOverdue(core: Core) {
  if (!core.settings.autoReassign) return 0;
  const now = core.now();
  const late = core.db.all<{ id: string; owner_id: string | null; programme: string | null; language: string | null; moves: number }>(
    `SELECT s.id, s.owner_id, s.programme, s.language,
            (SELECT COUNT(*) FROM events e WHERE e.student_id = s.id AND e.kind = 'assigned') AS moves
     FROM students s
     WHERE s.stage = 'new' AND s.first_contacted_at IS NULL AND s.first_due_at < ? AND s.created_at > ? AND s.consent != 'withdrawn' LIMIT 20`,
    now, now - DAY,
  );
  let moved = 0;
  for (const lead of late) {
    if (lead.moves >= 3) continue; // Three people have had it. It stays put and shows as overdue to the team lead.
    const pick = pickCounsellor(core, lead, lead.owner_id ?? undefined);
    if (!pick) continue;
    assign(core, lead.id, pick.person.id, null, `No contact in ${core.settings.firstContactMinutes} minutes. ${pick.person.name.split(' ')[0]} ${pick.reason}`);
    moved += 1;
  }
  return moved;
}

/** Someone leaves: their open students go to colleagues at once. Any that nobody has room for (`left`) show as "Nobody yet". */
export function handOver(core: Core, person: { id: string; name: string }, byUserId: string) {
  const open = core.db.all<{ id: string; programme: string | null; language: string | null }>(
    `SELECT id, programme, language FROM students WHERE owner_id = ? AND stage NOT IN ('enrolled', 'lost') AND consent != 'withdrawn' AND erased_at IS NULL`, person.id,
  );
  let moved = 0;
  for (const student of open) {
    const pick = pickCounsellor(core, student, person.id);
    if (pick) {
      assign(core, student.id, pick.person.id, byUserId, `${person.name.split(' ')[0]} has left. ${pick.person.name.split(' ')[0]} ${pick.reason}`);
      moved += 1;
    } else core.db.run(`UPDATE students SET owner_id = NULL WHERE id = ?`, student.id);
  }
  return { moved, left: open.length - moved };
}

/** Leads that arrived when everyone was full or away. */
export function assignUnassigned(core: Core) {
  const waiting = core.db.all<{ id: string; programme: string | null; language: string | null }>(
    `SELECT id, programme, language FROM students WHERE owner_id IS NULL AND stage = 'new' AND consent != 'withdrawn' AND erased_at IS NULL AND created_at < ? LIMIT 20`,
    core.now() - MINUTE,
  );
  for (const lead of waiting) {
    const pick = pickCounsellor(core, lead);
    if (!pick) return;
    assign(core, lead.id, pick.person.id, null, `${pick.person.name.split(' ')[0]} ${pick.reason}`);
  }
}
