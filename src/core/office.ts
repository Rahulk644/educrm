import type { Context, MiddlewareHandler } from 'hono';
import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { streamSSE } from 'hono/streaming';
import type { AllocationSettings, DeviceRow, Gate, LogEntry, Me, Role, SecurityOverview, Stage, StudentDetail } from './types.ts';
import { LOST_REASONS, STAGES } from './types.ts';
import type { Core } from './core.ts';
import { DAY, MINUTE, Refusal, saveSettings, startOfDay } from './core.ts';
import type { Device, Facts, Guard, Visitor } from './guard.ts';
import { DEMO_PASSWORD } from './demo/logins.ts';
import { actorOf, checkPassword, hashPassword, isOffice, raiseAlert } from './guard.ts';
import { assign, handOver } from './allocation.ts';
import { normaliseEmail, normalisePhone } from './mask.ts';
import { addEvent, announce, markContacted, moveStage, setStatus, tokenise } from './timeline.ts';
import { isChannel, listStudents, openStudent, pipeline, rowsWhere } from './students.ts';
import { gatewayHealth, myDay, report, team } from './work.ts';
import { withdrawConsent, receive } from './gateway/receive.ts';
import { retry, sendMessage, startCall, startVideo, videoEnded } from './gateway/send.ts';
import { TEMPLATES } from './gateway/templates.ts';
import { newId, spokenCode } from './vault.ts';
import { runBreakIn } from './break-in.ts';

// The office side: the only API that can read student records. Every route below /api, apart from the
// gate itself, passes network, device and session checks before its handler runs.

export type OfficeEnv = { Bindings: Facts; Variables: { body: string; device: Device; visitor: Visitor } };
type C = Context<OfficeEnv>;

const OPEN_TO_ALL = ['/api/gate'];
const BEFORE_REGISTRATION = ['/api/devices/request'];
const BEFORE_SIGN_IN = ['/api/sign-in', '/api/demo/sign-in'];
/** Proxies and tunnels add these. A PC on the office network never sends them. */
const RELAYS = ['x-forwarded-for', 'x-real-ip', 'forwarded', 'via', 'cf-connecting-ip'];

export type OfficeOptions = {
  /** Printed on the server's own screen on first start. It registers the first PC, once. */
  setupCode?: string | null;
  replay(id: string): Promise<boolean>;
};

export function createOffice(core: Core, guard: Guard, options: OfficeOptions) {
  const app = new Hono<OfficeEnv>();
  const { db, log } = core;
  let setupCode = options.setupCode ?? null;

  app.onError((error, c) => {
    if (error instanceof Refusal) return c.json({ error: error.message, code: error.code }, error.status);
    console.error(error);
    return c.json({ error: 'Something went wrong on the server. Try again.', code: 'server' }, 500);
  });
  app.notFound((c) => c.json({ error: 'There is nothing at this address.', code: 'missing' }, 404));

  app.use('/api/*', bodyLimit({ maxSize: 64 * 1024, onError: () => { throw new Refusal(413, 'large', 'That is too long to save.'); } }));
  app.use('/api/*', async (c, next) => {
    const path = c.req.path;
    c.env.relayed = RELAYS.some((name) => c.req.header(name) !== undefined);
    c.header('cache-control', 'no-store');
    c.header('x-content-type-options', 'nosniff');
    if (OPEN_TO_ALL.includes(path)) return next();
    guard.checkNetwork(c.env, path);
    const body = c.req.method === 'GET' ? '' : await c.req.text();
    c.set('body', body);
    if (BEFORE_REGISTRATION.includes(path)) return next();
    c.set('device', await guard.checkDevice(c.req.raw, body, c.env));
    if (BEFORE_SIGN_IN.includes(path)) return next();
    c.set('visitor', guard.checkSession(c.req.header('authorization')?.replace('Bearer ', ''), c.get('device'), c.env));
    return next();
  });

  const input = <T>(c: C) => {
    try {
      const value: unknown = JSON.parse(c.get('body') || '{}');
      if (value && typeof value === 'object') return value as Partial<T>;
    } catch {
      // Not JSON. Refused below, like anything else that cannot be read.
    }
    throw new Refusal(400, 'json', 'That request could not be read.');
  };
  const user = (c: C) => c.get('visitor').user;
  const actor = (c: C) => actorOf(c.get('visitor'));
  const only = (...roles: Role[]): MiddlewareHandler<OfficeEnv> => async (c, next) => {
    if (!roles.includes(user(c).role)) guard.refuse(c.env, 403, 'role', 'Your role cannot open this.', actor(c), { path: c.req.path });
    return next();
  };

  // ---------- Gate, registration, sign-in ----------

  app.get('/api/gate', (c) => {
    const office = isOffice(core, c.env);
    if (!office) {
      try {
        guard.checkNetwork(c.env, '/');
      } catch {
        // Logged. The page still needs an answer so it can say why it will not open.
      }
    }
    const device = office ? guard.findDevice(c.req.header('x-device')) : undefined;
    const demo = core.demo && office;
    return c.json({
      institute: core.settings.institute,
      office,
      device: device?.status ?? 'none',
      deviceLabel: device?.label ?? null,
      pairCode: device?.status === 'pending' ? device.pair_code : null,
      needsSetup: office && setupCode !== null,
      demo,
      homeUrl: demo ? core.homeUrl : null,
      demoAccounts: demo ? demoAccounts() : [],
      demoPassword: demo ? DEMO_PASSWORD : null,
    } satisfies Gate);
  });

  const demoAccounts = () => {
    const pick = (role: Role) => db.get<{ id: string; name: string; email: string; role: Role }>(`SELECT id, name, email, role FROM users WHERE role = ? ORDER BY rowid LIMIT 1`, role)!;
    const blurb: Record<Role, string> = { counsellor: 'Sees only their own students', lead: 'Sees one team', manager: 'Sees the office, its PCs and the log' };
    return (['counsellor', 'lead', 'manager'] as const).map((role) => ({ ...pick(role), blurb: blurb[role] }));
  };

  app.post('/api/devices/request', (c) => {
    const { label, publicKey, setupCode: code } = input<{ label: string; publicKey: JsonWebKey; setupCode: string }>(c);
    if (!label?.trim()) throw new Refusal(400, 'label', 'Give this PC a name, such as "Desk 4".');
    if (publicKey?.kty !== 'EC' || publicKey.crv !== 'P-256' || !publicKey.x || !publicKey.y) throw new Refusal(400, 'key', 'This browser could not create a key.');
    const first = Boolean(code) && setupCode !== null && code!.toUpperCase().trim() === setupCode;
    if (code !== undefined && !first) guard.refuse(c.env, 403, 'setup-code', 'That setup code is wrong or already used.');
    if (db.get<{ n: number }>(`SELECT COUNT(*) AS n FROM devices WHERE status = 'pending'`)!.n >= 20) throw new Refusal(429, 'pending', 'Too many PCs are waiting for approval. Ask a manager to clear the list.');
    // The same browser asking again takes the place of its earlier request, so the manager's list shows each PC once.
    db.run(`DELETE FROM devices WHERE id = ? AND status = 'pending'`, c.req.header('x-device') ?? '');
    const id = newId('dev');
    const pairCode = first ? null : spokenCode();
    const { kty, crv, x, y } = publicKey;
    db.run(
      `INSERT INTO devices (id, label, public_key, status, pair_code, requested_at, approved_by, approved_at, last_ip) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      id, label.trim().slice(0, 40), JSON.stringify({ kty, crv, x, y }), first ? 'active' : 'pending', pairCode, core.now(), first ? 'Setup code' : null, first ? core.now() : null, c.env.ip,
    );
    if (first) setupCode = null;
    log.write({ action: first ? 'device.setup' : 'device.request', actor: { userId: null, name: null, deviceId: id, device: label.trim().slice(0, 40), ip: c.env.ip } });
    if (!first) raiseAlert(core, 'device', `${label.trim().slice(0, 40)} asks to be registered`, 'Approve it under Registered PCs if its screen shows the same code.');
    return c.json({ id, pairCode });
  });

  app.post('/api/sign-in', async (c) => {
    const { email = '', password = '' } = input<{ email: string; password: string }>(c);
    const device = c.get('device');
    const key = `${email.toLowerCase()}|${device.id}`;
    if (guard.tooManyFailures(key)) throw new Refusal(429, 'slow-down', 'Too many wrong passwords. Wait 15 minutes, or ask your manager.');
    const row = db.get<{ id: string; password: string | null }>(`SELECT id, password FROM users WHERE email = ?`, email.toLowerCase().trim());
    if (!(await checkPassword(password, row?.password ?? null)) || !row) {
      guard.noteFailure(key);
      log.write({ action: 'sign-in.failed', actor: { userId: row?.id ?? null, name: null, deviceId: device.id, device: device.label, ip: c.env.ip }, ok: false });
      throw new Refusal(401, 'password', 'That email and password do not match.');
    }
    return signIn(c, row.id);
  });

  app.post('/api/demo/sign-in', (c) => {
    if (!core.demo) throw new Refusal(404, 'missing', 'There is nothing at this address.');
    return signIn(c, input<{ userId: string }>(c).userId ?? '');
  });

  const signIn = (c: C, userId: string) => {
    const person = guard.findUser(userId);
    if (!person) throw new Refusal(401, 'password', 'That email and password do not match.');
    if (person.locked) throw new Refusal(423, 'locked', person.locked);
    const device = c.get('device');
    const token = guard.startSession(person, device);
    log.write({ action: 'sign-in', actor: actorOf({ ip: c.env.ip, device, user: person }) });
    return c.json({ token });
  };

  app.post('/api/sign-out', (c) => {
    guard.endSession(c.req.header('authorization')!.replace('Bearer ', ''));
    log.write({ action: 'sign-out', actor: actor(c) });
    return c.json({ ok: true });
  });

  app.get('/api/me', (c) => {
    const { user: me, device } = c.get('visitor');
    return c.json({
      id: me.id,
      name: me.name,
      role: me.role,
      team: me.team_id ? { id: me.team_id, name: me.team_name ?? '' } : null,
      device: { id: device.id, label: device.label },
      institute: core.settings.institute,
      demo: core.demo,
      replyMinutes: core.settings.replyMinutes,
      firstContactMinutes: core.settings.firstContactMinutes,
      unseenAlerts: me.role === 'manager' ? db.get<{ n: number }>(`SELECT COUNT(*) AS n FROM alerts WHERE seen = 0`)!.n : 0,
    } satisfies Me);
  });

  // ---------- There is no export ----------

  const noExport = (c: C) => {
    log.write({ action: 'export.blocked', actor: actor(c), ok: false, detail: { path: c.req.path } });
    raiseAlert(core, 'export', `${user(c).name} tried to export students`, `Blocked on ${c.get('visitor').device.label}.`, user(c).id);
    throw new Refusal(403, 'export', 'EduCRM has no export. This try was logged.');
  };
  for (const path of ['/api/export', '/api/export/*', '/api/students/export', '/api/students.csv', '/api/download/*']) app.all(path, noExport);

  /** The screens stop someone copying a whole page of students, and say so here. */
  app.post('/api/copied', (c) => {
    log.write({ action: 'copy.blocked', actor: actor(c), ok: false, detail: { letters: Number(input<{ letters: number }>(c).letters) || 0 } });
    raiseAlert(core, 'copy', `${user(c).name} tried to copy a page of students`, `Blocked on ${c.get('visitor').device.label}.`, user(c).id);
    return c.json({ ok: true });
  });

  // ---------- Students ----------

  const recentViews = new Map<string, number>();
  /**
   * Every answer with student data leaves through here. The log entry is written first: if that fails, the
   * request fails and nothing is shown. A screen that refreshes itself within a minute is one view, not twenty.
   */
  const show = <T>(c: C, what: string, action: string, data: T, about: { studentId?: string; detail?: Record<string, unknown> } = {}) => {
    const key = `${user(c).id}|${c.get('visitor').device.id}|${what}`;
    if (core.now() - (recentViews.get(key) ?? 0) >= MINUTE) {
      log.write({ action, actor: actor(c), ...about });
      if (recentViews.size > 5000) recentViews.clear();
      recentViews.set(key, core.now());
    }
    return c.json(data as object);
  };
  const listed = (c: C, rows: { id: string }[]) => guard.countSeen(c.get('visitor'), 'list', rows.map((row) => row.id));

  app.get('/api/students', (c) => {
    const q = c.req.query();
    const query = {
      q: q.q, stage: q.stage, programme: q.programme, source: q.source, owner: q.owner, sort: q.sort,
      waiting: q.waiting === '1', offset: Number(q.offset) || 0, limit: Number(q.limit) || undefined,
    };
    const contact = q.q ? (normalisePhone(q.q) ?? normaliseEmail(q.q)) : null;
    if (contact) guard.countSeen(c.get('visitor'), 'find', [contact]);
    const data = listStudents(core, user(c), query);
    listed(c, data.rows);
    const filters = Object.fromEntries(Object.entries(q).filter(([key, value]) => value && !['q', 'limit'].includes(key)));
    const typed = contact ? 'a phone number or email' : q.q;
    return show(c, `list|${JSON.stringify(q)}`, q.q ? 'students.search' : 'students.list', data, { detail: { ...filters, ...(typed ? { typed } : {}), shown: data.rows.length } });
  });

  /** Loads a student the visitor may see, or refuses. Trying someone else's student is logged against that student. */
  const student = (c: C): StudentDetail => {
    const id = c.req.param('id')!;
    const found = openStudent(core, user(c), id);
    if (found) return found;
    const row = db.get<{ consent: string; owner_id: string | null; team_id: string | null; erased_at: number | null }>(`SELECT consent, owner_id, team_id, erased_at FROM students WHERE id = ?`, id);
    // Whoever had this student is told why the record closed. That is not someone trying another person's list.
    const theirs = row && (user(c).role === 'lead' ? row.team_id === user(c).team_id : row.owner_id === user(c).id);
    if (theirs && row.consent === 'withdrawn' && !row.erased_at) throw new Refusal(404, 'stopped', 'This student asked us to stop, so nobody can call or write to them.');
    if (row) log.write({ action: 'student.denied', actor: actor(c), studentId: id, ok: false });
    throw new Refusal(404, 'missing', 'That student is not in your list.');
  };

  app.get('/api/students/:id', (c) => {
    const found = student(c);
    guard.countSeen(c.get('visitor'), 'open', [found.id]);
    return show(c, found.id, 'student.open', found, { studentId: found.id });
  });

  app.post('/api/students', (c) => {
    const form = input<{ name: string; phone: string; email: string; programme: string; city: string; language: string; source: string; here: boolean; purpose: string; under18: boolean; consent: boolean }>(c);
    const phone = normalisePhone(form.phone ?? '');
    const email = form.email ? normaliseEmail(form.email) : null;
    if (!form.name?.trim()) throw new Refusal(400, 'name', "Add the student's name.");
    if (!phone && !email) throw new Refusal(400, 'contact', 'Add a 10-digit mobile number or an email.');
    if (!form.consent) throw new Refusal(400, 'consent', 'Ask the student if we may contact them, then tick the box.');
    guard.countSeen(c.get('visitor'), 'find', [(phone ?? email)!]);
    const token = (db.get<{ n: number | null }>(`SELECT MAX(json_extract(meta, '$.token')) AS n FROM events WHERE kind = 'visit' AND at >= ?`, startOfDay(core.now()))?.n ?? 0) + 1;
    const got = receive(core, {
      channel: 'walkin',
      kind: form.here ? 'visit' : 'form',
      status: form.here ? 'waiting' : undefined,
      name: form.name,
      phone: phone ?? undefined,
      email: email ?? undefined,
      text: form.purpose?.trim() || undefined,
      meta: form.here ? { token } : {},
      consentGiven: true,
      lead: { programme: form.programme || undefined, city: form.city || undefined, language: form.language || undefined, source: form.source || (form.here ? 'Walk-in' : 'Added at desk'), minor: form.under18 === true },
    });
    log.write({ action: 'student.add', actor: actor(c), studentId: got.studentId, detail: { here: form.here === true } });
    const owner = db.get<{ name: string }>(`SELECT u.name FROM students s JOIN users u ON u.id = s.owner_id WHERE s.id = ?`, got.studentId);
    const canOpen = rowsWhere(core, user(c), 's.id = ?', [got.studentId], 's.id', 1).length > 0;
    return c.json({ id: got.studentId, isNew: got.isNew, token: form.here ? token : null, owner: owner?.name ?? null, canOpen });
  });

  /** A time to follow up, or null for none. */
  const isTime = (value: unknown) => value === null || (typeof value === 'number' && Number.isFinite(value));

  app.patch('/api/students/:id', (c) => {
    const found = student(c);
    const change = input<{ name: string; programme: string | null; city: string | null; language: string | null; followUpAt: number | null; followUpNote: string | null }>(c);
    const columns = { name: 'name', programme: 'programme', city: 'city', language: 'language', followUpAt: 'follow_up_at', followUpNote: 'follow_up_note' } as const;
    const changed = (Object.keys(columns) as (keyof typeof columns)[]).filter((key) => change[key] !== undefined);
    if (!changed.length) throw new Refusal(400, 'empty', 'Nothing was changed.');
    db.tx(() => {
      for (const key of changed) {
        const value = change[key]!;
        if (key === 'followUpAt' ? !isTime(value) : value !== null && typeof value !== 'string') throw new Refusal(400, 'value', 'That cannot be saved. Pick another value.');
        if (key === 'name' && !String(value ?? '').trim()) throw new Refusal(400, 'name', 'A student needs a name.');
        db.run(`UPDATE students SET ${columns[key]} = ? WHERE id = ?`, typeof value === 'string' ? tokenise(core, found.id, value.trim().slice(0, 300)) || null : value, found.id);
      }
      log.write({ action: 'student.edit', actor: actor(c), studentId: found.id, detail: { fields: changed } });
    });
    announce(core, found.id);
    return c.json({ ok: true });
  });

  app.post('/api/students/:id/stage', (c) => {
    const found = student(c);
    const { stage, reason } = input<{ stage: Stage; reason: string }>(c);
    if (!stage || !STAGES.includes(stage)) throw new Refusal(400, 'stage', 'Pick a stage.');
    if (stage === 'lost' && !LOST_REASONS.includes(reason as (typeof LOST_REASONS)[number])) throw new Refusal(400, 'reason', 'Say why, so the team can learn from it.');
    moveStage(core, found.id, stage, user(c).id, reason);
    log.write({ action: 'student.stage', actor: actor(c), studentId: found.id, detail: { from: found.stage, to: stage } });
    return c.json({ ok: true });
  });

  app.post('/api/students/:id/assign', only('lead', 'manager'), (c) => {
    const found = student(c);
    const to = guard.findUser(input<{ userId: string }>(c).userId ?? '');
    if (!to || to.role !== 'counsellor' || (user(c).role === 'lead' && to.team_id !== user(c).team_id)) throw new Refusal(400, 'person', 'Pick a counsellor from your team.');
    assign(core, found.id, to.id, user(c).id, `Moved by ${user(c).name}`);
    log.write({ action: 'student.assign', actor: actor(c), studentId: found.id, detail: { to: to.name } });
    return c.json({ ok: true });
  });

  app.post('/api/students/:id/notes', (c) => {
    const found = student(c);
    const text = input<{ text: string }>(c).text?.trim();
    if (!text) throw new Refusal(400, 'empty', 'Write a note first.');
    addEvent(core, { studentId: found.id, channel: null, direction: 'internal', kind: 'note', text: text.slice(0, 4000), userId: user(c).id });
    log.write({ action: 'note.add', actor: actor(c), studentId: found.id });
    return c.json({ ok: true });
  });

  app.post('/api/students/:id/messages', async (c) => {
    const found = student(c);
    const { channel, text, templateId, subject, contactId } = input<{ channel: string; text: string; templateId: string; subject: string; contactId: string }>(c);
    if (!isChannel(channel)) throw new Refusal(400, 'channel', 'Pick a channel.');
    return c.json({ id: await sendMessage(core, actor(c), found.id, { channel, text, templateId, subject, contactId }) });
  });

  app.post('/api/students/:id/call', async (c) => c.json({ id: await startCall(core, actor(c), student(c).id, input<{ contactId: string }>(c).contactId) }));

  app.post('/api/students/:id/calls/:event/outcome', (c) => {
    const found = student(c);
    const { outcome, note, followUpAt } = input<{ outcome: string; note: string; followUpAt: number | null }>(c);
    const call = found.events.find((e) => e.id === c.req.param('event') && e.kind === 'call');
    if (!call) throw new Refusal(404, 'missing', 'That call is not on this timeline.');
    if (followUpAt !== undefined && !isTime(followUpAt)) throw new Refusal(400, 'value', 'Pick a day and time to follow up.');
    db.tx(() => {
      setStatus(core, call.id, call.status ?? 'completed', { outcome: outcome?.slice(0, 40) });
      if (note?.trim()) addEvent(core, { studentId: found.id, channel: null, direction: 'internal', kind: 'note', text: note.trim().slice(0, 4000), userId: user(c).id });
      if (followUpAt !== undefined) db.run(`UPDATE students SET follow_up_at = ?, follow_up_note = ? WHERE id = ?`, followUpAt, followUpAt ? 'Call back' : null, found.id);
      if (outcome === 'Interested' && ['new', 'contacted'].includes(found.stage)) moveStage(core, found.id, 'counselling', user(c).id, 'Interested on call');
    });
    announce(core, found.id);
    return c.json({ ok: true });
  });

  app.post('/api/students/:id/met', (c) => {
    const found = student(c);
    const visit = found.events.findLast((e) => e.kind === 'visit' && e.status === 'waiting');
    if (visit) setStatus(core, visit.id, 'met');
    markContacted(core, found.id, user(c).id);
    announce(core, found.id);
    return c.json({ ok: true });
  });

  app.post('/api/students/:id/consent', (c) => {
    const found = student(c);
    const { action } = input<{ action: string }>(c);
    if (action === 'withdraw') withdrawConsent(core, found.id, `Asked ${user(c).name.split(' ')[0]} to stop`, user(c).id);
    else if (action === 'guardian') db.run(`UPDATE students SET guardian_consent = 1 WHERE id = ?`, found.id);
    else throw new Refusal(400, 'action', 'Pick what changed.');
    log.write({ action: action === 'withdraw' ? 'consent.withdrawn' : 'consent.guardian', actor: actor(c), studentId: found.id });
    announce(core, found.id);
    return c.json({ ok: true });
  });

  app.get('/api/students/:id/seen-by', only('lead', 'manager'), (c) =>
    c.json(
      db.all<{ who: string; device: string; at: number; times: number }>(
        `SELECT who, device, MAX(at) AS at, COUNT(*) AS times FROM access_log WHERE student_id = ? AND action = 'student.open' GROUP BY user_id, device_id ORDER BY at DESC LIMIT 30`,
        student(c).id,
      ),
    ),
  );

  // ---------- Video, counsellor side ----------

  app.post('/api/students/:id/video', async (c) => c.json({ ...(await startVideo(core, actor(c), student(c).id)), iceServers: core.iceServers }));
  const ownRoom = (c: C) => {
    const room = db.get<{ id: string }>(`SELECT id FROM rooms WHERE id = ? AND user_id = ?`, c.req.param('room')!, user(c).id);
    if (!room) throw new Refusal(404, 'room', 'That video call has ended.');
    return room.id;
  };
  app.post('/api/video/:room/signal', (c) => {
    core.bus.publish({ type: 'video', room: `${ownRoom(c)}/student`, message: input<unknown>(c) });
    return c.json({ ok: true });
  });
  app.post('/api/video/:room/end', (c) => {
    const room = ownRoom(c);
    videoEnded(core, room);
    core.bus.publish({ type: 'video', room: `${room}/student`, message: { type: 'left' } });
    return c.json({ ok: true });
  });

  // ---------- Day, board, team, reports ----------

  app.get('/api/queue', (c) => {
    const queue = myDay(core, user(c));
    listed(c, queue.map((item) => item.student));
    const screen = user(c).role === 'counsellor' ? 'My day' : 'Who is waiting';
    return show(c, screen, 'students.list', queue, { detail: { screen } });
  });
  app.get('/api/pipeline', (c) => {
    const board = pipeline(core, user(c), { programme: c.req.query('programme'), owner: c.req.query('owner') });
    listed(c, board.flatMap((column) => column.students));
    return show(c, 'Pipeline', 'students.list', board, { detail: { screen: 'Pipeline' } });
  });
  app.get('/api/templates', (c) => c.json(TEMPLATES.filter((t) => t.id !== 'video_invite').map(({ dltId: _, ...template }) => template)));
  app.get('/api/options', (c) => {
    const distinct = (column: string) => db.all<{ value: string }>(`SELECT DISTINCT ${column} AS value FROM students WHERE ${column} IS NOT NULL ORDER BY value`).map((r) => r.value);
    const people = db.all<{ id: string; name: string }>(
      user(c).role === 'manager' ? `SELECT id, name FROM users WHERE role = 'counsellor' AND left_at IS NULL ORDER BY name` : `SELECT id, name FROM users WHERE role = 'counsellor' AND left_at IS NULL AND team_id = ? ORDER BY name`,
      ...(user(c).role === 'manager' ? [] : [user(c).team_id]),
    );
    return c.json({ programmes: core.settings.programmes, sources: distinct('source'), languages: distinct('language'), counsellors: user(c).role === 'counsellor' ? [] : people });
  });
  app.get('/api/team', only('lead', 'manager'), (c) => c.json(team(core, user(c))));
  const colleague = (c: C) => {
    const person = guard.findUser(c.req.param('id')!);
    const mine = person && !person.left_at && person.id !== user(c).id && (user(c).role === 'manager' || (person.role === 'counsellor' && person.team_id === user(c).team_id));
    if (!mine) throw new Refusal(404, 'missing', 'That person is not in your team.');
    return person;
  };
  app.post('/api/team/:id', only('lead', 'manager'), (c) => {
    const person = colleague(c);
    const { available, unlock, capacity } = input<{ available: boolean; unlock: boolean; capacity: number }>(c);
    const places = capacity === undefined ? undefined : Math.min(Math.max(Math.round(capacity), 5), 500);
    if (places !== undefined && !Number.isFinite(places)) throw new Refusal(400, 'capacity', 'Say how many students they can take, from 5 to 500.');
    // The log gets only what was really done, so nobody can write another name or story into it.
    const done = { ...(available === undefined ? {} : { available: available === true }), ...(places === undefined ? {} : { capacity: places }), ...(unlock === true ? { unlock } : {}) };
    if (!Object.keys(done).length) throw new Refusal(400, 'empty', 'Nothing was changed.');
    db.tx(() => {
      if (available !== undefined) db.run(`UPDATE users SET available = ? WHERE id = ?`, available === true ? 1 : 0, person.id);
      if (places !== undefined) db.run(`UPDATE users SET capacity = ? WHERE id = ?`, places, person.id);
      if (unlock === true) db.run(`UPDATE users SET locked = NULL WHERE id = ?`, person.id);
      log.write({ action: unlock === true ? 'account.unlocked' : 'team.change', actor: actor(c), detail: { ...done, person: person.name } });
    });
    core.bus.publish({ type: 'queue' }, { teamId: person.team_id });
    return c.json({ ok: true });
  });
  app.post('/api/people/:id/password', only('manager'), async (c) => {
    const person = colleague(c);
    db.run(`UPDATE users SET password = ? WHERE id = ?`, await hashPassword(firstPassword(input<{ password: string }>(c).password)), person.id);
    guard.signOutEverywhere(person.id);
    log.write({ action: 'team.change', actor: actor(c), detail: { person: person.name, password: 'new' } });
    return c.json({ ok: true });
  });
  app.post('/api/people/:id/left', only('manager'), (c) => {
    const person = colleague(c);
    const handed = db.tx(() => {
      db.run(`UPDATE users SET left_at = ?, available = 0, password = NULL, locked = 'This account is closed.' WHERE id = ?`, core.now(), person.id);
      guard.signOutEverywhere(person.id);
      log.write({ action: 'team.change', actor: actor(c), detail: { person: person.name, left: true } });
      return handOver(core, person, user(c).id);
    });
    core.bus.publish({ type: 'queue' }, { everyone: true });
    return c.json(handed);
  });
  const firstPassword = (password = '') => {
    if (password.length < 12) throw new Refusal(400, 'password', 'Give them a first password of at least 12 characters.');
    return password;
  };
  app.get('/api/teams', only('manager'), (c) => c.json(db.all<{ id: string; name: string }>(`SELECT id, name FROM teams ORDER BY name`)));
  app.post('/api/people', only('manager'), async (c) => {
    const p = input<{ name: string; email: string; role: Role; team: string; programmes: string[]; languages: string; deskPhone: string; password: string }>(c);
    const email = normaliseEmail(p.email ?? '');
    const desk = p.deskPhone ? normalisePhone(p.deskPhone) : null;
    const teamName = p.team?.trim();
    if (!p.name?.trim()) throw new Refusal(400, 'name', 'Add their name.');
    if (!email) throw new Refusal(400, 'email', 'Add their work email.');
    if (db.get(`SELECT 1 FROM users WHERE email = ?`, email)) throw new Refusal(409, 'email', 'Someone already signs in with that email.');
    if (p.role !== 'counsellor' && p.role !== 'lead' && p.role !== 'manager') throw new Refusal(400, 'role', 'Pick a role.');
    if (p.role !== 'manager' && !teamName) throw new Refusal(400, 'team', 'Say which team they are in.');
    if (p.role === 'counsellor' && !desk) throw new Refusal(400, 'desk', 'Add their desk phone. Calls ring there first.');
    const hash = await hashPassword(firstPassword(p.password));
    const id = newId('usr');
    db.tx(() => {
      let teamId = teamName ? db.get<{ id: string }>(`SELECT id FROM teams WHERE name = ? COLLATE NOCASE`, teamName)?.id : undefined;
      if (teamName && !teamId) {
        teamId = newId('team');
        db.run(`INSERT INTO teams (id, name) VALUES (?, ?)`, teamId, teamName);
      }
      db.run(
        `INSERT INTO users (id, name, email, role, team_id, password, programmes, languages, desk_phone) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        id, p.name!.trim().slice(0, 80), email, p.role!, p.role === 'manager' ? null : (teamId ?? null), hash,
        JSON.stringify(p.programmes ?? []), JSON.stringify((p.languages ?? '').split(',').map((l) => l.trim()).filter(Boolean)), desk ? core.vault.sealContact(desk, id) : null,
      );
      log.write({ action: 'team.change', actor: actor(c), detail: { person: p.name, added: p.role } });
    });
    return c.json({ id });
  });
  app.get('/api/report', only('lead', 'manager'), (c) => c.json(report(core, user(c))));

  // ---------- Manager: security ----------

  app.get('/api/security', only('manager'), (c) => {
    const count = (sql: string, ...params: number[]) => db.get<{ n: number }>(`SELECT COUNT(*) AS n FROM ${sql}`, ...params)!.n;
    const day = core.now() - DAY;
    return c.json({
      networks: core.settings.officeNetworks,
      devices: { active: count(`devices WHERE status = 'active'`), pending: count(`devices WHERE status = 'pending'`) },
      blocked24h: count(`access_log WHERE ok = 0 AND at > ? AND json_extract(detail, '$.check') IS NULL AND COALESCE(device, '') NOT LIKE 'Security check%'`, day),
      views24h: count(`access_log WHERE action IN ('student.open', 'students.list', 'students.search') AND at > ?`, day),
      chain: log.verify(),
      alerts: db
        .all<{ id: string; at: number; kind: string; title: string; detail: string; user_id: string | null; seen: number }>(`SELECT * FROM alerts ORDER BY at DESC LIMIT 20`)
        .map((a) => ({ id: a.id, at: a.at, kind: a.kind, title: a.title, detail: a.detail, userId: a.user_id, seen: a.seen === 1 })),
    } satisfies SecurityOverview);
  });
  app.post('/api/alerts/seen', only('manager'), (c) => {
    db.run(`UPDATE alerts SET seen = 1`);
    return c.json({ ok: true });
  });

  app.get('/api/log', only('manager'), (c) => {
    const { before, who, only: filter } = c.req.query();
    const where = ['1 = 1'];
    const params: (string | number)[] = [];
    if (before) { where.push('l.seq < ?'); params.push(Number(before)); }
    if (who) { where.push('l.user_id = ?'); params.push(who); }
    if (filter === 'blocked') where.push('l.ok = 0');
    if (filter === 'views') where.push(`l.action = 'student.open'`);
    const rows = db.all<{ seq: number; at: number; who: string | null; device: string | null; ip: string | null; action: string; student_id: string | null; student: string | null; ok: number; detail: string }>(
      `SELECT l.seq, l.at, l.who, l.device, l.ip, l.action, l.student_id, s.name AS student, l.ok, l.detail
       FROM access_log l LEFT JOIN students s ON s.id = l.student_id WHERE ${where.join(' AND ')} ORDER BY l.seq DESC LIMIT 50`,
      ...params,
    );
    return show(c, 'log', 'log.view', rows.map((r): LogEntry => ({
      seq: r.seq, at: r.at, who: r.who, device: r.device, ip: r.ip, action: r.action,
      student: r.student_id ? { id: r.student_id, name: r.student ?? 'Erased' } : null, ok: r.ok === 1, detail: JSON.parse(r.detail) as Record<string, unknown>,
    })));
  });
  app.post('/api/log/verify', only('manager'), (c) => c.json(log.verify()));

  app.get('/api/devices', only('manager'), (c) =>
    c.json(
      db
        .all<{ id: string; label: string; status: DeviceRow['status']; pair_code: string | null; requested_at: number; approved_by: string | null; last_seen_at: number | null; last_ip: string | null; last_user: string | null }>(
          `SELECT * FROM devices ORDER BY status = 'pending' DESC, status = 'active' DESC, last_seen_at DESC LIMIT 200`,
        )
        .map((d): DeviceRow => ({
          id: d.id, label: d.label, status: d.status, pairCode: d.pair_code, requestedAt: d.requested_at, approvedBy: d.approved_by,
          lastSeenAt: d.last_seen_at, lastIp: d.last_ip, lastUser: d.last_user, current: d.id === c.get('device').id,
        })),
    ),
  );
  app.post('/api/devices/:id', only('manager'), (c) => {
    const device = guard.findDevice(c.req.param('id'));
    const { action } = input<{ action: string }>(c);
    if (!device) throw new Refusal(404, 'missing', 'That PC is not on the list.');
    if (action === 'approve') {
      if (device.status !== 'pending') throw new Refusal(409, 'state', 'That PC is not waiting for approval.');
      db.run(`UPDATE devices SET status = 'active', pair_code = NULL, approved_by = ?, approved_at = ? WHERE id = ?`, user(c).name, core.now(), device.id);
    } else if (action === 'remove') {
      if (device.id === c.get('device').id) throw new Refusal(409, 'self', 'You are using this PC. Remove it from another one.');
      db.run(`UPDATE devices SET status = 'revoked', pair_code = NULL WHERE id = ?`, device.id);
      guard.forgetDevice(device.id);
    } else throw new Refusal(400, 'action', 'Approve or remove.');
    log.write({ action: `device.${action === 'approve' ? 'approved' : 'removed'}`, actor: actor(c), detail: { pc: device.label } });
    return c.json({ ok: true });
  });

  app.post('/api/break-in', only('manager'), async (c) => {
    log.write({ action: 'break-in.run', actor: actor(c) });
    return c.json(await runBreakIn(core, guard, app));
  });

  // ---------- Manager: gateway and allocation ----------

  app.get('/api/gateway', only('manager'), (c) => c.json(gatewayHealth(core)));
  app.post('/api/gateway/:id/again', only('manager'), async (c) => {
    const row = db.get<{ id: string; direction: string; event_id: string | null; attempts: number }>(`SELECT id, direction, event_id, attempts FROM gateway_log WHERE id = ? AND ok = 0`, c.req.param('id'));
    if (!row) throw new Refusal(404, 'missing', 'That one already went through.');
    const went = row.direction === 'in' ? await options.replay(row.id) : row.event_id !== null && (await retry(core, { id: row.id, event_id: row.event_id, attempts: 0 }));
    return c.json({ ok: went });
  });
  app.get('/api/allocation', only('lead', 'manager'), (c) => {
    const { matchProgramme, matchLanguage, firstContactMinutes, replyMinutes, autoReassign } = core.settings;
    return c.json({ matchProgramme, matchLanguage, firstContactMinutes, replyMinutes, autoReassign } satisfies AllocationSettings);
  });
  app.post('/api/allocation', only('manager'), (c) => {
    const change = input<AllocationSettings>(c);
    const minutes = (value: unknown, now: number) => (typeof value === 'number' && Number.isFinite(value) ? Math.min(Math.max(Math.round(value), 1), 24 * 60) : now);
    const rule = (value: unknown, now: boolean) => (typeof value === 'boolean' ? value : now);
    const next = {
      matchProgramme: rule(change.matchProgramme, core.settings.matchProgramme),
      matchLanguage: rule(change.matchLanguage, core.settings.matchLanguage),
      autoReassign: rule(change.autoReassign, core.settings.autoReassign),
      firstContactMinutes: minutes(change.firstContactMinutes, core.settings.firstContactMinutes),
      replyMinutes: minutes(change.replyMinutes, core.settings.replyMinutes),
    };
    saveSettings(core, next);
    log.write({ action: 'settings.change', actor: actor(c), detail: next });
    // Everyone signed in works to these times, so their screens take them over at once.
    core.bus.publish({ type: 'settings' }, { everyone: true });
    core.bus.publish({ type: 'queue' }, { everyone: true });
    return c.json({ ok: true });
  });

  // ---------- Live updates ----------

  app.get('/api/stream', (c) => {
    const { user: me, device } = c.get('visitor');
    const token = c.req.header('authorization')?.replace('Bearer ', '');
    return streamSSE(c, async (stream) => {
      const stop = core.bus.subscribe((signal, audience) => {
        const mine = audience.userId === me.id || audience.everyone;
        const ours = me.role === 'lead' && audience.teamId === me.team_id;
        const all = me.role === 'manager' && !['call', 'video', 'locked'].includes(signal.type);
        if (mine || ours || all) void stream.writeSSE({ data: JSON.stringify(signal) });
      });
      stream.onAbort(stop);
      while (!stream.aborted) {
        await stream.writeSSE({ event: 'ping', data: '' });
        await stream.sleep(20_000);
        // A removed PC or a locked account loses its live feed too.
        try {
          guard.checkSession(token, guard.findDevice(device.id) ?? device, c.env);
          if (guard.findDevice(device.id)?.status !== 'active') break;
        } catch {
          break;
        }
      }
      stop();
    });
  });

  return { app, hasSetupCode: () => setupCode !== null };
}
