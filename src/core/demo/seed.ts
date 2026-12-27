import type { Channel, EventMeta, Stage } from '../types.ts';
import { LOST_REASONS, STAGES } from '../types.ts';
import type { Core } from '../core.ts';
import { DAY, HOUR, MINUTE, startOfDay } from '../core.ts';
import type { Actor } from '../access-log.ts';
import { SYSTEM } from '../access-log.ts';
import { TEMPLATES, fill } from '../gateway/templates.ts';
import { addEvent, keepContact } from '../timeline.ts';
import { topicOf } from '../topics.ts';
import { newId } from '../vault.ts';
import type { Line } from './people.ts';
import { CALL_NOTES, CHATS, EMAILS, FIRST, LAST, OPENERS, PLACES, PROGRAMMES, SOURCES, STAFF, TEAMS } from './people.ts';

/** The same start gives the same office every time. */
function mulberry32(state: number) {
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Where the simulated phones live. Only the demo writes this table; a real office never has it. */
export const DEMO_TABLE = `CREATE TABLE IF NOT EXISTS demo_people (student_id TEXT PRIMARY KEY, phone TEXT NOT NULL, email TEXT NOT NULL)`;
export const demoPhone = (n: number) => `+9100000${String(n).padStart(5, '0')}`;

export async function seed(core: Core, { students = 420 } = {}) {
  const { db, vault } = core;
  const random = mulberry32(20261228);
  const now = core.now();
  const pick = <T>(list: readonly T[]) => list[Math.floor(random() * list.length)]!;
  const between = (a: number, b: number) => a + random() * (b - a);
  const chance = (p: number) => random() < p;
  const weighted = <T>(list: readonly (readonly [T, number])[]) => {
    let roll = random() * list.reduce((sum, [, w]) => sum + w, 0);
    return (list.find(([, w]) => (roll -= w) <= 0) ?? list[0]!)[0];
  };
  /** A moment in office hours, `days` ago, never in the future. */
  const officeTime = (days: number) => {
    const at = Math.round(startOfDay(now) - Math.floor(days) * DAY + between(9.5 * HOUR, 19 * HOUR));
    return at < now - 4 * HOUR ? at : at - DAY;
  };

  /** Nobody counsels at 2 am: a time at night moves to the next morning. */
  const awake = (at: number) => {
    const hour = (at - startOfDay(at)) / HOUR;
    return hour >= 9.5 && hour < 20 ? at : startOfDay(at) + (hour < 9.5 ? 0 : DAY) + between(9.5, 11) * HOUR;
  };
  const earlier = now - 5 * HOUR;
  const latest = awake(earlier) === earlier ? earlier : startOfDay(earlier) + (earlier - startOfDay(earlier) < 9.5 * HOUR ? -DAY : 0) + 20 * HOUR;

  db.exec(DEMO_TABLE);
  const { kty, crv, x, y } = await crypto.subtle.exportKey('jwk', (await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'])).publicKey);
  const publicKey = JSON.stringify({ kty, crv, x, y });

  db.tx(() => {
    for (const team of TEAMS) db.run(`INSERT INTO teams (id, name) VALUES (?, ?)`, team.id, team.name);
    STAFF.forEach((person, i) => {
      db.run(
        `INSERT INTO users (id, name, email, role, team_id, programmes, languages, capacity, desk_phone) VALUES (?, ?, ?, ?, ?, ?, ?, 60, ?)`,
        person.id, person.name, `${person.name.toLowerCase().replace(' ', '.')}@tamarind.example`, person.role, person.team,
        JSON.stringify(person.programmes), JSON.stringify(person.languages), vault.sealContact(`+9100000990${String(i).padStart(2, '0')}`, person.id),
      );
    });

    // ---------- Registered PCs ----------
    const counsellors = STAFF.filter((p) => p.role === 'counsellor');
    const pcs = STAFF.map((person, i) => ({ id: newId('dev'), label: person.role === 'manager' ? 'Admissions office' : `Desk ${i < 9 ? '0' : ''}${i + 1}`, person }));
    for (const pc of pcs) {
      db.run(
        `INSERT INTO devices (id, label, public_key, status, requested_at, approved_by, approved_at, last_seen_at, last_ip, last_user) VALUES (?, ?, ?, 'active', ?, 'Seed', ?, ?, ?, ?)`,
        pc.id, pc.label, publicKey, now - 70 * DAY, now - 70 * DAY, now - Math.round(between(2, 200) * MINUTE), `192.168.1.${20 + pcs.indexOf(pc)}`, pc.person.name,
      );
    }
    db.run(`INSERT INTO devices (id, label, public_key, status, pair_code, requested_at, last_ip) VALUES (?, 'Reception 2', ?, 'pending', 'K7F-9QX', ?, '192.168.1.48')`, newId('dev'), publicKey, now - 26 * MINUTE);

    // ---------- Students ----------
    let serial = 100;
    const load = new Map(counsellors.map((c) => [c.id, 0]));
    const usedNames = new Set<string>(['Aditi Sharma', 'Mohit Saini', 'Sana Khan', 'Kabir Malhotra', 'Nandini Pillai', 'Yash Tiwari', 'Ria Fernandes', 'Dev Choudhary', 'Khushi Agarwal']);

    const say = (studentId: string, at: number, channel: Channel, direction: 'in' | 'out', text: string, userId: string | null, meta: EventMeta = {}) =>
      addEvent(core, {
        studentId, at, channel, direction, kind: 'message', text, userId: direction === 'out' ? userId : null,
        status: direction === 'out' ? (channel === 'whatsapp' ? 'read' : 'delivered') : null,
        meta: { ...meta, ...(direction === 'in' && topicOf(text) ? { topic: topicOf(text) } : {}) },
      });
    const template = (id: string, person: { name: string }, first: string, programme: string) =>
      fill(TEMPLATES.find((t) => t.id === id)!.body, { name: first, programme, counsellor: person.name.split(' ')[0]!, institute: core.settings.institute });

    const create = (s: { name: string; programme: string; city: string; language: string; source: string; at: number; ownerId: string; minor?: boolean; consent?: 'given' | 'notice' }) => {
      const id = newId('stu');
      const phone = demoPhone(serial);
      const email = `${s.name.toLowerCase().replace(/[^a-z]+/g, '.')}${serial}@example.com`;
      serial += 1;
      const owner = STAFF.find((p) => p.id === s.ownerId)!;
      const consent = s.consent ?? (['WhatsApp', 'Phone call'].includes(s.source) ? 'notice' : 'given');
      db.run(
        `INSERT INTO students (id, name, programme, city, language, source, stage, stage_at, owner_id, team_id, created_at, last_activity_at, minor, consent, consent_at, consent_via)
         VALUES (?, ?, ?, ?, ?, ?, 'new', ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        id, s.name, s.programme, s.city, s.language, s.source, s.at, owner.id, owner.team, s.at, s.at, s.minor ? 1 : 0, consent, s.at,
        consent === 'given' ? 'Ticked on enquiry form' : `Wrote to us by ${s.source}`,
      );
      keepContact(core, id, 'phone', phone, 'Own number', true);
      keepContact(core, id, 'email', email, 'Own email', true);
      db.run(`INSERT INTO demo_people (student_id, phone, email) VALUES (?, ?, ?)`, id, phone, email);
      return id;
    };
    const assigned = (id: string, at: number, ownerId: string, programme: string, language: string) => {
      const owner = STAFF.find((p) => p.id === ownerId)!;
      const open = load.get(ownerId) ?? 0;
      load.set(ownerId, open + 1);
      const speaks = owner.languages.includes(language) ? `, speaks ${language}` : '';
      addEvent(core, { studentId: id, at, channel: null, direction: 'internal', kind: 'assigned', meta: { to: owner.name, reason: `${owner.name.split(' ')[0]} handles ${programme}${speaks}, ${Math.min(open, 52)} of 60 places taken` } });
    };
    const stage = (id: string, at: number, from: Stage, to: Stage, userId: string | null, reason?: string) => {
      addEvent(core, { studentId: id, at, channel: null, direction: 'internal', kind: 'stage', userId, meta: { from, to, ...(reason ? { reason } : {}) } });
      const step = to === 'lost' ? STAGES.indexOf(from) : STAGES.indexOf(to);
      db.run(`UPDATE students SET stage = ?, stage_at = ?, furthest = MAX(furthest, ?), lost_reason = ? WHERE id = ?`, to, at, step, to === 'lost' ? (reason ?? null) : null, id);
    };
    const call = (id: string, at: number, userId: string, seconds: number, outcome: string, note?: string) => {
      addEvent(core, { studentId: id, at, channel: 'call', direction: 'out', kind: 'call', userId, status: seconds ? 'completed' : 'no-answer', meta: { seconds, outcome } });
      if (note) addEvent(core, { studentId: id, at: at + seconds * 1000 + MINUTE, channel: null, direction: 'internal', kind: 'note', text: note, userId });
    };
    const reached = (id: string, at: number) => db.run(`UPDATE students SET first_contacted_at = COALESCE(first_contacted_at, ?) WHERE id = ?`, at, id);

    /** One ordinary student, told from first enquiry to wherever they have got to. */
    const story = () => {
      let name = `${pick(FIRST)} ${pick(LAST)}`;
      for (let tries = 0; usedNames.has(name) && tries < 12; tries += 1) name = `${pick(FIRST)} ${pick(LAST)}`;
      usedNames.add(name);
      const first = name.split(' ')[0]!;
      const age = 1 + 74 * random() ** 1.5;
      const programme = weighted(PROGRAMMES.map((p, i) => [p, [20, 10, 15, 9, 6, 28, 12][i]!] as const));
      const [city, local] = pick(PLACES);
      const language = chance(0.72) ? local : 'English';
      const source = weighted(SOURCES);
      const able = counsellors.filter((c) => c.programmes.includes(programme));
      const speakers = able.filter((c) => c.languages.includes(language));
      const owner = (speakers.length ? speakers : able).reduce((a, b) => (load.get(a.id)! <= load.get(b.id)! ? a : b));
      let at = officeTime(age);
      const id = create({ name, programme, city, language, source, at, ownerId: owner.id, minor: !['MBA', 'MCA'].includes(programme) && chance(0.3) });
      const opener = pick(OPENERS).replace('{p}', programme);

      if (source === 'WhatsApp') say(id, at, 'whatsapp', 'in', opener, null);
      else if (source === 'Phone call') addEvent(core, { studentId: id, at, channel: 'call', direction: 'in', kind: 'call', status: chance(0.6) ? 'completed' : 'missed', meta: { seconds: Math.round(between(40, 300)) } });
      else if (source === 'Walk-in') addEvent(core, { studentId: id, at, channel: 'walkin', direction: 'in', kind: 'visit', status: 'met', text: `Wants to know about ${programme}`, meta: { token: Math.ceil(random() * 13) } });
      else addEvent(core, { studentId: id, at, channel: source === 'Education fair' || source === 'Referral' ? 'walkin' : 'webchat', direction: 'in', kind: 'form', text: opener });
      assigned(id, at + 1000, owner.id, programme, language);

      const step = (min: number, max: number) => (at = Math.round(Math.max(at, Math.min(awake(at + between(min, max)), latest))));
      step(2 * MINUTE, chance(0.82) ? 14 * MINUTE : 80 * MINUTE);
      reached(id, at);
      if (chance(0.75)) {
        const seconds = Math.round(between(70, 520));
        call(id, at, owner.id, seconds, weighted([['Interested', 6], ['Call back', 3], ['Thinking', 2]]), chance(0.7) ? pick(CALL_NOTES) : undefined);
      } else {
        call(id, at, owner.id, 0, 'No answer');
        say(id, at + MINUTE, 'whatsapp', 'out', template('missed_you', owner, first, programme), owner.id, { template: 'Tried to call', templateId: 'missed_you' });
      }
      stage(id, at + 2 * MINUTE, 'new', 'contacted', owner.id, 'First contact made');

      const target: Stage = weighted(
        age < 5 ? [['contacted', 55], ['counselling', 40], ['applied', 5]]
        : age < 18 ? [['contacted', 18], ['counselling', 38], ['applied', 26], ['offer', 8], ['enrolled', 3], ['lost', 9]]
        : [['contacted', 5], ['counselling', 13], ['applied', 17], ['offer', 15], ['enrolled', 28], ['lost', 22]],
      );
      const path: Stage[] = target === 'lost' ? (['contacted', 'counselling', 'applied'] as Stage[]).slice(0, 1 + Math.floor(random() * 3)) : STAGES.slice(1, STAGES.indexOf(target) + 1);
      const pace = Math.max(1, (age - 0.5) / (path.length + 1));
      let current: Stage = 'contacted';

      const chat = (lines: Line[]) => {
        for (const [who, text] of lines) {
          step(MINUTE, 9 * MINUTE);
          const channel: Channel = 'whatsapp';
          say(id, at, channel, who, text.replaceAll('{f}', first).replaceAll('{p}', programme), owner.id);
        }
      };
      for (const next of [...path.slice(1), null]) {
        step(0.2 * pace * DAY, 0.7 * pace * DAY);
        if (chance(0.85)) chat(pick(CHATS));
        if (chance(0.3)) {
          step(2 * HOUR, 20 * HOUR);
          const [subject, question, answer] = pick(EMAILS);
          say(id, at, 'email', 'in', question.replaceAll('{p}', programme), null, { subject: subject.replace('{p}', programme) });
          step(20 * MINUTE, 3 * HOUR);
          say(id, at, 'email', 'out', answer.replaceAll('{f}', first).replaceAll('{p}', programme), owner.id, { subject: `Re: ${subject.replace('{p}', programme)}` });
        }
        if (chance(0.45)) {
          step(3 * HOUR, 24 * HOUR);
          call(id, at, owner.id, chance(0.8) ? Math.round(between(60, 700)) : 0, 'Interested', chance(0.4) ? pick(CALL_NOTES) : undefined);
        }
        if (chance(0.2)) say(id, step(HOUR, 9 * HOUR), 'sms', 'out', template('visit', owner, first, programme), owner.id, { template: 'Campus visit', templateId: 'visit' });
        if (chance(0.14)) addEvent(core, { studentId: id, at: step(HOUR, 20 * HOUR), channel: 'walkin', direction: 'in', kind: 'visit', status: 'met', text: 'Campus tour with family', meta: { token: Math.ceil(random() * 13) } });
        if (chance(0.14)) addEvent(core, { studentId: id, at: step(HOUR, 20 * HOUR), channel: 'video', direction: 'out', kind: 'video', userId: owner.id, status: 'completed', meta: { seconds: Math.round(between(300, 1500)), via: 'whatsapp' } });
        if (next) {
          stage(id, step(MINUTE, 40 * MINUTE), current, next, owner.id);
          current = next;
        }
      }
      if (target === 'lost') stage(id, step(HOUR, 30 * HOUR), current, 'lost', owner.id, pick(LOST_REASONS));
      if (target === 'lost' || target === 'enrolled') load.set(owner.id, load.get(owner.id)! - 1);
      else if (chance(0.4)) db.run(`UPDATE students SET follow_up_at = ?, follow_up_note = ? WHERE id = ?`, startOfDay(now) + Math.round(between(1, 6)) * DAY + Math.round(between(10, 18)) * HOUR, pick(['Call about fees', 'Send hostel photos', 'Ask about boards', 'Confirm campus visit', 'Check documents']), id);
      return { id, owner, first, programme, open: target !== 'lost' && target !== 'enrolled' };
    };

    const all = Array.from({ length: students }, story);

    // What everyone has done so far today.
    const opened = Math.max(startOfDay(now) + 9.5 * HOUR, now - 8 * HOUR);
    if (opened < now - HOUR) {
      for (const person of counsellors) {
        const busy = all.filter((s) => s.owner.id === person.id && s.open).slice(0, 9 + Math.floor(random() * 9));
        for (const s of busy) {
          const at = Math.round(between(opened, now - 15 * MINUTE));
          if (chance(0.6)) call(s.id, at, person.id, chance(0.85) ? Math.round(between(60, 480)) : 0, pick(['Interested', 'Thinking', 'Call back']));
          else {
            const lines = pick(CHATS);
            say(s.id, at, 'whatsapp', 'in', lines[0]![1].replaceAll('{p}', s.programme), null);
            say(s.id, at + Math.round(between(1, 9)) * MINUTE, 'whatsapp', 'out', lines[1]![1].replaceAll('{f}', s.first).replaceAll('{p}', s.programme), person.id);
          }
        }
      }
    }

    // A few people waiting for an answer right now, so other counsellors' desks look alive too.
    for (const person of counsellors.slice(1)) {
      const theirs = all.filter((s) => s.owner.id === person.id && s.open).slice(0, Math.ceil(random() * 3));
      theirs.forEach((s, i) => {
        const at = now - Math.round(between(2, 9) + i * 14) * MINUTE;
        say(s.id, at, pick(['whatsapp', 'whatsapp', 'sms', 'email'] as const), 'in', pick(CHATS)[0]![1].replaceAll('{p}', s.programme), null, {});
        db.run(`UPDATE students SET waiting_since = ? WHERE id = ?`, at, s.id);
      });
    }

    // ---------- Priya's desk ----------
    const priya = STAFF[0]!;
    const desk = (name: string, programme: string, city: string, language: string, source: string, at: number, extra: { minor?: boolean } = {}) => {
      const id = create({ name, programme, city, language, source, at, ownerId: priya.id, ...extra });
      assigned(id, at + 1000, priya.id, programme, language);
      return id;
    };
    const waiting = (id: string, at: number) => db.run(`UPDATE students SET waiting_since = ? WHERE id = ?`, at, id);
    const day = (days: number, hour: number, minute = 0) => startOfDay(now) - days * DAY + hour * HOUR + minute * MINUTE;

    // Aditi's nine days touch every channel.
    {
      const id = create({ name: 'Aditi Sharma', programme: 'BBA', city: 'Lucknow', language: 'Hindi', source: 'Website', at: day(9, 10, 12), ownerId: priya.id, minor: true });
      addEvent(core, { studentId: id, at: day(9, 10, 12), channel: 'webchat', direction: 'in', kind: 'form', text: 'Interested in BBA. Please share fees and scholarship details.' });
      addEvent(core, { studentId: id, at: day(9, 10, 12) + 1000, channel: null, direction: 'internal', kind: 'assigned', meta: { to: 'Priya Nair', reason: 'Priya handles BBA, speaks Hindi, 31 of 60 places taken' } });
      call(id, day(9, 10, 19), priya.id, 252, 'Interested', 'Class 12 commerce, boards in February. 89% in Class 11. Her father decides on fees.');
      reached(id, day(9, 10, 19));
      stage(id, day(9, 10, 24), 'new', 'contacted', priya.id, 'First contact made');
      stage(id, day(9, 10, 26), 'contacted', 'counselling', priya.id, 'Interested on call');
      say(id, day(8, 17, 41), 'whatsapp', 'in', "Hi ma'am, can the fees be paid monthly?", null);
      say(id, day(8, 17, 46), 'whatsapp', 'out', 'Hi Aditi, it is four instalments a year for BBA, with no extra charge. That comes to ₹36,250 each time.', priya.id);
      say(id, day(8, 17, 52), 'whatsapp', 'in', "Ok. Please also talk to my papa, he will decide. His number is 98765 43210", null);
      call(id, day(7, 18, 10), priya.id, 511, 'Interested', 'Spoke to her father, Mr Sharma. Comfortable with instalments. Wants to see the hostel before deciding.');
      say(id, day(6, 11, 5), 'email', 'in', 'Dear ma\'am, I have attached nothing yet because my Class 11 marksheet is with the school. Can I apply for the scholarship without it?', null, { subject: 'Class 11 marksheet and scholarship' });
      say(id, day(6, 11, 38), 'email', 'out', 'Hi Aditi, yes. Send a photo of the online result for now. The original can follow in July.', priya.id, { subject: 'Re: Class 11 marksheet and scholarship' });
      say(id, day(5, 15, 0), 'sms', 'out', template('visit', priya, 'Aditi', 'BBA'), priya.id, { template: 'Campus visit', templateId: 'visit' });
      say(id, day(5, 15, 22), 'sms', 'in', 'Saturday 11 am, me and my parents', null);
      addEvent(core, { studentId: id, at: day(3, 11, 6), channel: 'walkin', direction: 'in', kind: 'visit', status: 'met', text: 'Campus and hostel tour with parents', meta: { token: 6 } });
      addEvent(core, { studentId: id, at: day(3, 12, 20), channel: null, direction: 'internal', kind: 'note', text: 'Parents liked the hostel. Only open question is the scholarship. Promised an answer this week.', userId: priya.id });
      addEvent(core, { studentId: id, at: day(1, 18, 30), channel: 'video', direction: 'out', kind: 'video', userId: priya.id, status: 'completed', meta: { seconds: 742, via: 'whatsapp' } });
      stage(id, day(1, 18, 45), 'counselling', 'applied', priya.id);
      say(id, now - 18 * MINUTE, 'whatsapp', 'in', "Ma'am form bhar diya. Scholarship ka kab tak pata chalega?", null);
      waiting(id, now - 18 * MINUTE);
      db.run(`UPDATE students SET follow_up_at = ?, follow_up_note = 'Scholarship answer' WHERE id = ?`, startOfDay(now) + DAY + 11 * HOUR, id);
      load.set(priya.id, (load.get(priya.id) ?? 0) + 1);
    }
    {
      const id = desk('Mohit Saini', 'B.Com (Hons)', 'Gurugram', 'Hindi', 'Walk-in', now - 3 * MINUTE);
      addEvent(core, { studentId: id, at: now - 3 * MINUTE, channel: 'walkin', direction: 'in', kind: 'visit', status: 'waiting', text: 'Here with his mother. Wants to see the campus and ask about fees.', meta: { token: 14 } });
      waiting(id, now - 3 * MINUTE);
      db.run(`UPDATE students SET first_due_at = ? WHERE id = ?`, now + 12 * MINUTE, id);
    }
    {
      const id = desk('Sana Khan', 'B.Com (Hons)', 'Bhopal', 'Hindi', 'Google Ads', now - 6 * MINUTE);
      addEvent(core, { studentId: id, at: now - 6 * MINUTE, channel: 'webchat', direction: 'in', kind: 'form', text: 'Is admission open for B.Com (Hons)? I am free after 5 pm.' });
      db.run(`UPDATE students SET first_due_at = ? WHERE id = ?`, now + 9 * MINUTE, id);
    }
    {
      const id = desk('Kabir Malhotra', 'BBA', 'Chandigarh', 'English', 'WhatsApp', now - 2 * MINUTE);
      say(id, now - 2 * MINUTE, 'whatsapp', 'in', 'Hello, is there a BBA with a specialisation in sports management?', null);
      db.run(`UPDATE students SET first_due_at = ?, waiting_since = ? WHERE id = ?`, now + 13 * MINUTE, now - 2 * MINUTE, id);
    }
    const known = (name: string, programme: string, city: string, language: string, source: string, days: number, at: Stage) => {
      const id = desk(name, programme, city, language, source, day(days, 12, 10));
      addEvent(core, { studentId: id, at: day(days, 12, 10), channel: 'webchat', direction: 'in', kind: 'form', text: `Please call me about ${programme}` });
      call(id, day(days, 12, 18), priya.id, 208, 'Interested', pick(CALL_NOTES));
      reached(id, day(days, 12, 18));
      stage(id, day(days, 12, 22), 'new', 'contacted', priya.id, 'First contact made');
      let from: Stage = 'contacted';
      for (const next of STAGES.slice(2, STAGES.indexOf(at) + 1)) {
        stage(id, day(Math.max(1, days - STAGES.indexOf(next)), 16, 5), from, next, priya.id);
        from = next;
      }
      return id;
    };
    {
      const id = known('Nandini Pillai', 'BBA', 'Kochi', 'Malayalam', 'Instagram', 6, 'counselling');
      for (const [who, text] of CHATS[1]!) say(id, day(2, 17, 10), 'whatsapp', who, text.replaceAll('{f}', 'Nandini').replaceAll('{p}', 'BBA'), priya.id);
      say(id, now - 7 * MINUTE, 'whatsapp', 'in', 'Ma\'am I am free now for the video call to see the hostel', null);
      waiting(id, now - 7 * MINUTE);
    }
    {
      const id = known('Yash Tiwari', 'B.Com (Hons)', 'Varanasi', 'Hindi', 'Education fair', 11, 'offer');
      say(id, now - 4 * MINUTE, 'email', 'in', 'Dear ma\'am, I received the offer letter, thank you. Till when can I pay the first instalment? My father is arranging the loan.', null, { subject: 'First instalment date' });
      waiting(id, now - 4 * MINUTE);
    }
    {
      const id = known('Ria Fernandes', 'BBA', 'Pune', 'English', 'Referral', 8, 'applied');
      db.run(`UPDATE students SET follow_up_at = ?, follow_up_note = 'Father home after 5, call about loan papers' WHERE id = ?`, now - 40 * MINUTE, id);
    }
    {
      const id = known('Dev Choudhary', 'BBA', 'Jaipur', 'Hindi', 'Google Ads', 4, 'contacted');
      db.run(`UPDATE students SET follow_up_at = ?, follow_up_note = 'Asked to call back about hostel' WHERE id = ?`, now + 35 * MINUTE, id);
    }
    {
      const id = known('Khushi Agarwal', 'B.Com (Hons)', 'Kanpur', 'Hindi', 'Website', 13, 'counselling');
      db.run(`UPDATE students SET follow_up_at = ?, follow_up_note = 'Send scholarship slab' WHERE id = ?`, now + 80 * MINUTE, id);
    }

    // ---------- What the access log and gateway saw in the last day ----------
    const entries: { at: number; action: string; actor: Actor; studentId?: string; ok?: boolean; detail?: Record<string, unknown> }[] = [];
    for (const pc of pcs) {
      const actor: Actor = { userId: pc.person.id, name: pc.person.name, deviceId: pc.id, device: pc.label, ip: `192.168.1.${20 + pcs.indexOf(pc)}` };
      const start = now - between(7, 9) * HOUR;
      entries.push({ at: start, action: 'sign-in', actor });
      const mine = pc.person.role === 'counsellor' ? all.filter((s) => s.owner.id === pc.person.id) : all;
      if (!mine.length) continue;
      for (let i = 0; i < (pc.person.role === 'counsellor' ? 22 : 9); i += 1) {
        const at = between(start, now - 10 * MINUTE);
        const one = pick(mine);
        entries.push({ at, action: 'student.open', actor, studentId: one.id });
        if (chance(0.5) && pc.person.role === 'counsellor') entries.push({ at: at + 40_000, action: 'contact.used', actor, studentId: one.id, detail: { channel: pick(['whatsapp', 'call', 'sms']) } });
      }
      entries.push({ at: start + MINUTE, action: 'students.list', actor, detail: { screen: 'My day' } });
    }
    const outside: Actor = { userId: null, name: null, deviceId: null, device: null, ip: '49.36.112.8' };
    const someone = (all.find((s) => s.owner.id === 'usr_imran') ?? all[0])?.id;
    const imran = pcs.find((pc) => pc.person.id === 'usr_imran')!;
    const imranActor: Actor = { userId: 'usr_imran', name: 'Imran Sheikh', deviceId: imran.id, device: imran.label, ip: '192.168.1.24' };
    entries.push({ at: now - 5.2 * HOUR, action: 'blocked.network', actor: outside, ok: false, detail: { path: '/api/students' } });
    entries.push({ at: now - 2.6 * HOUR, action: 'message.blocked', actor: imranActor, studentId: someone, ok: false, detail: { reason: 'contact in message' } });
    entries.push({ at: now - 26 * MINUTE, action: 'device.request', actor: { ...outside, device: 'Reception 2', ip: '192.168.1.48' } });
    for (const entry of entries.sort((a, b) => a.at - b.at)) core.log.write({ ...entry, at: Math.round(entry.at) });

    const alert = db.run.bind(db, `INSERT INTO alerts (id, at, kind, title, detail, user_id) VALUES (?, ?, ?, ?, ?, ?)`);
    alert(newId('alr'), now - 5.2 * HOUR, 'network', 'Someone tried to open EduCRM from outside the office', 'Blocked. The address was 49.36.112.8.', null);
    alert(newId('alr'), now - 2.6 * HOUR, 'contact', 'Imran Sheikh tried to send a phone number or email', 'The message was not sent.', 'usr_imran');

    for (const row of db.all<{ id: string; at: number; channel: Channel; direction: string }>(`SELECT id, at, channel, direction FROM events WHERE channel IS NOT NULL AND at > ?`, now - DAY)) {
      db.run(`INSERT INTO gateway_log (id, at, channel, direction, ok, ms, event_id) VALUES (?, ?, ?, ?, 1, ?, ?)`, newId('gwl'), row.at, row.channel, row.direction, row.direction === 'in' ? between(1, 6) : between(60, 240), row.id);
    }
    core.log.write({ action: 'demo.seeded', actor: SYSTEM, detail: { students: students + 9 } });
  });
  db.exec('ANALYZE');
}
