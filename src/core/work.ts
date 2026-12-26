import type { Channel, ChannelHealth, CostNow, GatewayFailure, QueueItem, Report, Stage, TeamMember } from './types.ts';
import { CHANNELS, PATH } from './types.ts';
import type { Core } from './core.ts';
import { DAY, HOUR, MINUTE, startOfDay } from './core.ts';
import type { User } from './guard.ts';
import { rowsWhere, scope } from './students.ts';

// Numbers and lists that answer "what should I do next?" and "how are we doing?"

/** One list, most urgent first. Whoever is standing at reception always comes first. */
export function myDay(core: Core, user: User): QueueItem[] {
  const now = core.now();
  const items = new Map<string, QueueItem>();
  const add = (item: QueueItem) => {
    if (!items.has(item.student.id)) items.set(item.student.id, item);
  };
  const open = `s.stage NOT IN ('enrolled', 'lost')`;

  for (const student of rowsWhere(core, user, `s.last_channel = 'walkin' AND s.waiting_since IS NOT NULL`, [], 's.waiting_since', 20)) {
    add({ student, reason: 'desk', since: student.waitingSince!, due: student.waitingSince, overdue: now - student.waitingSince! > 5 * MINUTE });
  }
  for (const student of rowsWhere(core, user, `s.first_contacted_at IS NULL AND s.stage = 'new'`, [], 's.first_due_at', 40)) {
    const due = student.firstContactDueAt ?? student.createdAt;
    add({ student, reason: 'first', since: student.createdAt, due, overdue: due < now });
  }
  for (const student of rowsWhere(core, user, `s.waiting_since IS NOT NULL`, [], 's.waiting_since', 60)) {
    const due = student.waitingSince! + core.settings.replyMinutes * MINUTE;
    add({ student, reason: 'reply', since: student.waitingSince!, due, overdue: due < now });
  }
  for (const student of rowsWhere(core, user, `s.follow_up_at < ? AND ${open}`, [startOfDay(now) + DAY], 's.follow_up_at', 60)) {
    add({ student, reason: 'followup', since: student.followUpAt!, due: student.followUpAt, overdue: student.followUpAt! < now });
  }
  const urgent = [...items.values()].sort((a, b) => Number(b.reason === 'desk') - Number(a.reason === 'desk') || (a.due ?? 0) - (b.due ?? 0));
  if (urgent.length < 30) {
    for (const student of rowsWhere(core, user, `s.last_activity_at < ? AND s.follow_up_at IS NULL AND s.stage IN ('contacted', 'counselling', 'applied', 'offer')`, [now - 7 * DAY], 's.last_activity_at DESC', 15)) {
      if (!items.has(student.id)) urgent.push({ student, reason: 'quiet', since: student.lastActivityAt, due: null, overdue: false });
    }
  }
  return urgent;
}

const median = (values: number[]) => {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = sorted.length >> 1;
  return sorted.length % 2 ? sorted[middle]! : (sorted[middle - 1]! + sorted[middle]!) / 2;
};

export function team(core: Core, user: User): TeamMember[] {
  const now = core.now();
  const today = startOfDay(now);
  const only = user.role === 'manager' ? '' : `AND u.role != 'manager' AND u.team_id = ?`;
  const params = user.role === 'manager' ? [] : [user.team_id];
  const people = core.db.all<{
    id: string; name: string; role: TeamMember['role']; team_name: string | null; available: number; locked: string | null; programmes: string; languages: string; capacity: number;
    open: number; waiting: number; first_overdue: number; follow_overdue: number; contacts_today: number; enrolled30: number;
  }>(
    `SELECT u.id, u.name, u.role, t.name AS team_name, u.available, u.locked, u.programmes, u.languages, u.capacity,
       COALESCE(SUM(s.stage NOT IN ('enrolled', 'lost')), 0) AS open,
       COALESCE(SUM(s.waiting_since IS NOT NULL AND s.waiting_since < ?), 0) AS waiting,
       COALESCE(SUM(s.stage = 'new' AND s.first_contacted_at IS NULL AND s.first_due_at < ?), 0) AS first_overdue,
       COALESCE(SUM(s.follow_up_at < ? AND s.stage NOT IN ('enrolled', 'lost')), 0) AS follow_overdue,
       COALESCE(SUM(s.stage = 'enrolled' AND s.stage_at > ?), 0) AS enrolled30,
       (SELECT COUNT(DISTINCT e.student_id) FROM events e WHERE e.user_id = u.id AND e.at > ? AND e.direction = 'out') AS contacts_today
     FROM users u LEFT JOIN teams t ON t.id = u.team_id LEFT JOIN students s ON s.owner_id = u.id AND s.erased_at IS NULL AND s.consent != 'withdrawn'
     WHERE u.left_at IS NULL ${only} GROUP BY u.id ORDER BY t.name, u.role DESC, u.name`,
    now - core.settings.replyMinutes * MINUTE, now, now, now - 30 * DAY, today, ...params,
  );
  const speeds = firstReplies(core, user, now - 30 * DAY, now);
  return people.map((p) => ({
    id: p.id,
    name: p.name,
    role: p.role,
    teamName: p.team_name,
    available: p.available === 1,
    locked: p.locked,
    programmes: JSON.parse(p.programmes) as string[],
    languages: JSON.parse(p.languages) as string[],
    open: p.open,
    capacity: p.capacity,
    waiting: p.waiting,
    firstOverdue: p.first_overdue,
    followUpsOverdue: p.follow_overdue,
    contactsToday: p.contacts_today,
    enrolled30: p.enrolled30,
    firstReplyMinutes: median(speeds.filter((s) => s.owner === p.id).map((s) => s.minutes)),
  }));
}

function firstReplies(core: Core, user: User, from: number, to: number) {
  const visible = scope(user);
  return core.db
    .all<{ owner: string | null; ms: number }>(
      `SELECT s.owner_id AS owner, s.first_contacted_at - s.created_at AS ms FROM students s
       WHERE ${visible.sql} AND s.created_at BETWEEN ? AND ? AND s.first_contacted_at IS NOT NULL`,
      ...visible.params, from, to,
    )
    .map((row) => ({ owner: row.owner, minutes: row.ms / MINUTE }));
}

export function report(core: Core, user: User): Report {
  const now = core.now();
  const visible = scope(user);
  const count = (sql: string, ...params: number[]) => core.db.get<{ n: number }>(`SELECT COUNT(*) AS n FROM students s WHERE ${visible.sql} AND ${sql}`, ...visible.params, ...params)!.n;
  const month = now - 30 * DAY;
  const before = now - 60 * DAY;
  const speeds = firstReplies(core, user, month, now).map((s) => s.minutes);
  const created = `s.created_at > ? AND s.created_at <= ?`;
  const reached = core.db.all<{ furthest: number; n: number }>(`SELECT s.furthest, COUNT(*) AS n FROM students s WHERE ${visible.sql} GROUP BY s.furthest`, ...visible.params);
  const today = startOfDay(now);
  const days = core.db.all<{ day: number; n: number }>(
    `SELECT CAST((? - s.created_at) / ${DAY} AS INTEGER) AS day, COUNT(*) AS n FROM students s WHERE ${visible.sql} AND s.created_at > ? GROUP BY day`,
    today + DAY - 1, ...visible.params, today - 29 * DAY,
  );
  return {
    leads30: count(created, month, now),
    leadsPrev30: count(created, before, month),
    enrolled30: count(`s.stage = 'enrolled' AND s.stage_at > ? AND s.stage_at <= ?`, month, now),
    enrolledPrev30: count(`s.stage = 'enrolled' AND s.stage_at > ? AND s.stage_at <= ?`, before, month),
    firstReplyMinutes: median(speeds),
    firstReplyPrev: median(firstReplies(core, user, before, month).map((s) => s.minutes)),
    inTimePct: speeds.length ? Math.round((100 * speeds.filter((m) => m <= core.settings.firstContactMinutes).length) / speeds.length) : null,
    funnel: PATH.map((stage, i) => ({ stage: stage as Stage, reached: reached.filter((r) => r.furthest >= i).reduce((sum, r) => sum + r.n, 0) })),
    sources: core.db.all<{ source: string; leads: number; enrolled: number }>(
      `SELECT s.source, COUNT(*) AS leads, SUM(s.stage = 'enrolled') AS enrolled FROM students s WHERE ${visible.sql} GROUP BY s.source ORDER BY leads DESC LIMIT 8`, ...visible.params,
    ),
    channels: channelMix(core, user, month),
    daily: Array.from({ length: 30 }, (_, i) => ({ day: today - (29 - i) * DAY, leads: days.find((d) => d.day === 29 - i)?.n ?? 0 })),
    cost: costNow(core),
  };
}

function channelMix(core: Core, user: User, from: number) {
  const visible = scope(user);
  const rows = core.db.all<{ channel: Channel; direction: string; n: number }>(
    `SELECT e.channel, e.direction, COUNT(*) AS n FROM events e JOIN students s ON s.id = e.student_id
     WHERE ${visible.sql} AND e.at > ? AND e.channel IS NOT NULL GROUP BY e.channel, e.direction`,
    ...visible.params, from,
  );
  const of = (channel: Channel, direction: string) => rows.find((r) => r.channel === channel && r.direction === direction)?.n ?? 0;
  return CHANNELS.map((channel) => ({ channel, inbound: of(channel, 'in'), outbound: of(channel, 'out') }));
}

/** What this office has spent in the last 30 days, from its own timeline and the rate card in settings. */
export function costNow(core: Core): CostNow {
  const from = core.now() - 30 * DAY;
  const { rates } = core.settings;
  const count = (sql: string) => core.db.get<{ n: number | null }>(`SELECT ${sql} FROM events WHERE at > ?`, from)?.n ?? 0;
  const replies = count(`SUM(channel = 'whatsapp' AND direction = 'out' AND json_extract(meta, '$.templateId') IS NULL) AS n`);
  const templates = count(`SUM(channel = 'whatsapp' AND direction = 'out' AND json_extract(meta, '$.templateId') IS NOT NULL) AS n`);
  const sms = count(`SUM(channel = 'sms' AND direction = 'out') AS n`);
  const seconds = count(`SUM(CASE WHEN channel = 'call' THEN json_extract(meta, '$.seconds') END) AS n`);
  const seats = core.db.get<{ n: number }>(`SELECT COUNT(*) AS n FROM users WHERE role = 'counsellor'`)!.n;
  const paid = Math.max(0, replies - rates.whatsappFreeReplies);
  const lines = [
    { label: 'WhatsApp replies', units: `${replies.toLocaleString('en-IN')} sent, first ${rates.whatsappFreeReplies.toLocaleString('en-IN')} free`, amount: paid * rates.whatsappReply },
    { label: 'WhatsApp templates', units: `${templates.toLocaleString('en-IN')} sent`, amount: templates * rates.whatsappTemplate },
    { label: 'SMS', units: `${sms.toLocaleString('en-IN')} sent`, amount: sms * rates.sms },
    { label: 'Calls', units: `${Math.round(seconds / 60).toLocaleString('en-IN')} minutes`, amount: (seconds / 60) * rates.callMinute },
    { label: 'Email, web chat, video, walk-ins', units: 'no charge per use', amount: 0 },
  ];
  const usage = lines.reduce((sum, line) => sum + line.amount, 0);
  return { seats, platform: rates.platformMonthly, usage, perSeat: seats ? (rates.platformMonthly + usage) / seats : 0, lines };
}

const PROVIDER: Record<Channel, string> = {
  whatsapp: 'WhatsApp Cloud API',
  call: 'Exotel',
  sms: 'Exotel',
  email: 'Office mailbox',
  webchat: 'EduCRM',
  video: 'EduCRM',
  walkin: 'EduCRM',
};

export function gatewayHealth(core: Core): { channels: ChannelHealth[]; failures: GatewayFailure[] } {
  const from = core.now() - 24 * HOUR;
  const events = core.db.all<{ channel: Channel; direction: string; n: number; last: number }>(
    `SELECT channel, direction, COUNT(*) AS n, MAX(at) AS last FROM events WHERE channel IS NOT NULL AND at > ? GROUP BY channel, direction`, from,
  );
  const logs = core.db.all<{ channel: Channel; ok: number; ms: number }>(`SELECT channel, ok, ms FROM gateway_log WHERE at > ?`, from);
  const lastEver = core.db.all<{ channel: Channel; last: number }>(`SELECT channel, MAX(at) AS last FROM events WHERE channel IS NOT NULL GROUP BY channel`);
  return {
    channels: CHANNELS.map((channel) => {
      const builtIn = ['webchat', 'video', 'walkin'].includes(channel);
      return {
        channel,
        mode: builtIn ? 'built-in' : core.providers.off.includes(channel) ? 'off' : core.providers.simulated.includes(channel) ? 'simulated' : 'live',
        provider: PROVIDER[channel],
        in24h: events.find((e) => e.channel === channel && e.direction === 'in')?.n ?? 0,
        out24h: events.find((e) => e.channel === channel && e.direction === 'out')?.n ?? 0,
        failed24h: logs.filter((l) => l.channel === channel && !l.ok).length,
        lastAt: lastEver.find((e) => e.channel === channel)?.last ?? null,
        medianMs: median(logs.filter((l) => l.channel === channel && l.ok).map((l) => l.ms)),
      };
    }),
    failures: core.db
      .all<{ id: string; at: number; channel: Channel; direction: 'in' | 'out'; reason: string; attempts: number }>(
        `SELECT id, at, channel, direction, reason, attempts FROM gateway_log WHERE ok = 0 AND at > ? ORDER BY at DESC LIMIT 30`, core.now() - 7 * DAY,
      ),
  };
}
