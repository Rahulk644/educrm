import { useEffect, useRef, useState } from 'react';
import { IconCheck, IconDeviceDesktop, IconShieldLock, IconX } from '@tabler/icons-react';
import type { BreakInResult, ChainCheck, Channel, DeviceRow, LogEntry, SecurityOverview, Stage } from '../../core/types.ts';
import { CHANNEL_HOW, STAGE_NAME } from '../../core/types.ts';
import type { Failure } from '../api.ts';
import { api, useData } from '../api.ts';
import { useApp } from '../app-state.ts';
import { Dialog, Empty, PageHead, Skeleton, ago, clock, cx, day, plural } from '../ui.tsx';

export function Security() {
  const { toast, alertsSeen } = useApp();
  const { data: s, error, reload } = useData<SecurityOverview>('/api/security', (x) => x.type === 'alert');
  const pcs = useData<DeviceRow[]>('/api/devices', (x) => x.type === 'alert');
  // Looking at this page is what clears the count in the menu.
  const newest = s?.alerts[0]?.id;
  useEffect(() => {
    if (newest) alertsSeen();
  }, [newest, alertsSeen]);
  // The break-in test and a decision about a PC raise no alert, so the numbers, the PCs and the log are told here.
  const [changes, setChanges] = useState(0);
  const changed = async () => {
    setChanges((n) => n + 1);
    await Promise.all([reload(), pcs.reload()]);
  };
  if (!s) return error ? <Empty title={error.message} /> : <Skeleton />;

  const checkLog = async () => {
    try {
      const now = await api<ChainCheck>('POST', '/api/log/verify', {});
      toast(now.ok ? `All ${now.entries.toLocaleString('en-IN')} entries are as they were written` : `The log was changed at entry ${now.firstBad}`, { bad: !now.ok });
    } catch (failure) {
      toast((failure as Failure).message, { bad: true });
    }
    await reload();
  };
  return (
    <>
      <PageHead title="Security" />
      <div className="body pad cards">
        <div className="stats">
          <div className="stat"><span className="label">Views logged</span><span className="value">{s.views24h.toLocaleString('en-IN')}</span><span className="more">in 24 hours</span></div>
          <div className="stat"><span className="label">Tries blocked</span><span className="value">{s.blocked24h}</span><span className="more">in 24 hours</span></div>
          <div className="stat"><span className="label">Registered PCs</span><span className="value">{s.devices.active}</span><span className="more">{s.devices.pending ? <b className="late">{s.devices.pending} waiting for you</b> : 'none waiting'}</span></div>
          <div className="stat">
            <span className="label">Access log</span><span className={cx('value', s.chain.ok ? 'up' : 'down')}>{s.chain.ok ? 'Intact' : 'Changed'}</span>
            <span className="more">{s.chain.ok ? `${s.chain.entries.toLocaleString('en-IN')} entries` : `at entry ${s.chain.firstBad}`}<button className="link" onClick={() => void checkLog()}>Check again</button></span>
          </div>
        </div>
        <BreakIn onDone={() => void changed()} />
        <div className="cols">
          <Alerts alerts={s.alerts} />
          <Pcs pcs={pcs.data} onChange={changed} />
        </div>
        <AccessLog changes={changes} />
      </div>
    </>
  );
}

function BreakIn({ onDone }: { onDone(): void }) {
  const { toast } = useApp();
  const [results, setResults] = useState<BreakInResult[]>([]);
  const [shown, setShown] = useState(0);
  const [busy, setBusy] = useState(false);
  const top = useRef<HTMLElement>(null);
  const run = async () => {
    setBusy(true);
    setShown(0);
    try {
      const all = await api<BreakInResult[]>('POST', '/api/break-in', {});
      setResults(all);
      onDone();
      top.current?.scrollIntoView({ block: 'start', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
      for (let i = 1; i <= all.length; i += 1) {
        await new Promise((done) => setTimeout(done, 130));
        setShown(i);
      }
    } catch (failure) {
      toast((failure as Failure).message, { bad: true });
    }
    setBusy(false);
  };
  // The first line is not an attack. It shows that the same request works when it is honest.
  const attacks = results.filter((r) => r.id !== 'control');
  const tried = results.slice(0, shown).filter((r) => r.id !== 'control');
  const held = tried.filter((r) => r.blocked).length;
  const over = shown === results.length && results.length > 0 && !busy;
  return (
    <section className="block sheeted attack" ref={top}>
      <div className="row wrap">
        <div className="grow" style={{ flexBasis: 260 }}>
          <h2>Try to break in</h2>
          {results.length === 0 ? <p className="muted">Fourteen real attacks on this running server: from home, on a personal laptop, with a stolen sign-in, by bulk copy and more.</p>
            : <p role="status" className={cx(over && 'strong', over && (held === attacks.length ? 'up' : 'down'))}>{over ? (held === attacks.length ? `All ${attacks.length} attacks were stopped. The tries are in the log below.` : `${attacks.length - held} of ${attacks.length} attacks got through.`) : `${held} of ${attacks.length} stopped`}</p>}
        </div>
        <button className={cx('btn', !results.length && 'primary')} disabled={busy} onClick={() => void run()}><IconShieldLock size={18} aria-hidden />{busy ? 'Attacking' : results.length ? 'Attack again' : 'Start the attack'}</button>
      </div>
      {results.length > 0 && (
        <>
          <div className="meter" aria-hidden><i style={{ width: `${(100 * held) / attacks.length}%` }} /></div>
          <ul className="tests">
            {results.slice(0, shown).map((r) => (
              <li key={r.id}>
                {r.blocked ? <IconCheck size={18} stroke={2.4} color="var(--good)" aria-label={r.id === 'control' ? 'Works' : 'Blocked'} /> : <IconX size={18} stroke={2.4} color="var(--late)" aria-label="Not blocked" />}
                <b>{r.title}</b>
                <span className="muted">{r.tried}</span>
                <span className={cx(!r.blocked && 'late')}>{r.answer}</span>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}

function Alerts({ alerts }: { alerts: SecurityOverview['alerts'] }) {
  const [all, setAll] = useState(false);
  return (
    <section className="block sheeted">
      <h2>Alerts</h2>
      {alerts.length === 0 ? <p className="muted">Nothing to look at.</p> : (
        <ul className="list">
          {alerts.slice(0, all ? undefined : 4).map((a) => <li key={a.id}><span className="grow"><b>{a.title}</b><br /><span className="tiny">{ago(a.at).replace('just', 'Just')} · {a.detail}</span></span>{!a.seen && <span className="chip late">New</span>}</li>)}
        </ul>
      )}
      {alerts.length > 4 && !all && <div><button className="btn quiet small" style={{ marginLeft: -10 }} onClick={() => setAll(true)}>Show all {alerts.length}</button></div>}
    </section>
  );
}

function Pcs({ pcs, onChange }: { pcs?: DeviceRow[]; onChange(): Promise<void> }) {
  const { toast } = useApp();
  const [removing, setRemoving] = useState<DeviceRow | null>(null);
  const [all, setAll] = useState(false);
  const act = async (pc: DeviceRow, action: 'approve' | 'remove') => {
    try {
      await api('POST', `/api/devices/${pc.id}`, { action });
      toast(action === 'approve' ? `${pc.label} can open EduCRM` : `${pc.label} is locked out`);
    } catch (failure) {
      toast((failure as Failure).message, { bad: true });
    }
    setRemoving(null);
    await onChange();
  };
  // Whoever is waiting for a decision comes first, then this PC.
  const rank = (p: DeviceRow) => (p.status === 'pending' ? 0 : p.current ? 1 : 2);
  const kept = pcs?.filter((p) => p.status !== 'revoked').sort((a, b) => rank(a) - rank(b) || (b.lastSeenAt ?? 0) - (a.lastSeenAt ?? 0)) ?? [];
  return (
    <section className="block sheeted">
      <h2>Registered PCs</h2>
      <ul className="list">
        {kept.slice(0, all ? undefined : 4).map((p) => (
          <li key={p.id}>
            <IconDeviceDesktop size={20} stroke={1.6} color="var(--ink-3)" aria-hidden />
            <span className="grow">
              <b>{p.label}</b>{p.current && <span className="muted">, this PC</span>}<br />
              <span className="tiny">{p.status === 'pending' ? <>Shows code <b>{p.pairCode}</b>, asked {ago(p.requestedAt)}</> : p.lastSeenAt ? `${p.lastUser ?? 'Nobody'}, ${ago(p.lastSeenAt)}` : 'Not used yet'}</span>
            </span>
            {p.status === 'pending' && <button className="btn primary small" onClick={() => void act(p, 'approve')}>Approve</button>}
            {!p.current && <button className="btn quiet small" aria-label={`Remove ${p.label}`} onClick={() => setRemoving(p)}>Remove</button>}
          </li>
        ))}
      </ul>
      {kept.length > 4 && !all && <div><button className="btn quiet small" style={{ marginLeft: -10 }} onClick={() => setAll(true)}>Show all {kept.length}</button></div>}
      {removing && (
        <Dialog label="Remove PC" onClose={() => setRemoving(null)}>
          <div className="ask">
            <h1>Remove {removing.label}?</h1>
            <p className="muted">Whoever is signed in on it is shut out at once. It needs a manager's approval to come back.</p>
            <div className="row end">
              <button className="btn" onClick={() => setRemoving(null)} autoFocus>Cancel</button>
              <button className="btn danger" onClick={() => void act(removing, 'remove')}>Remove PC</button>
            </div>
          </div>
        </Dialog>
      )}
    </section>
  );
}

const ACTION: Record<string, string> = {
  'student.open': 'opened the record', 'student.denied': 'was refused the record', 'student.edit': 'edited the record', 'student.assign': 'gave the student', 'student.add': 'added the student',
  'message.send': 'wrote', 'message.blocked': 'tried to send a phone number or email', 'call.start': 'called', 'video.start': 'started a video call', 'note.add': 'added a note',
  'consent.withdrawn': 'stopped all contact', 'consent.guardian': "recorded a parent's permission", 'sign-in': 'signed in', 'sign-out': 'signed out', 'sign-in.failed': 'Wrong password', 'log.view': 'read this log', 'break-in.run': 'ran the break-in test',
  'device.request': 'A PC asked to be registered', 'device.setup': 'First PC registered', 'device.approved': 'approved a PC', 'device.removed': 'removed a PC', 'account.locked': 'was locked for copying students', 'account.unlocked': 'unlocked',
  'export.blocked': 'tried to export students', 'copy.blocked': 'tried to copy a page of students', 'settings.change': 'changed the lead rules', 'gateway.replay': 'A parked message was replayed', 'students.erased': 'Records past their date were erased', 'demo.seeded': 'Demo data was created',
  'blocked.network': 'Opened from outside the office', 'blocked.device': 'Opened on an unknown PC', 'blocked.device-revoked': 'Opened on a removed PC', 'blocked.proof': 'Unsigned or altered request', 'blocked.replay': 'Same request sent twice',
  'blocked.session': 'had their sign-in copied to another PC', 'blocked.role': 'asked for a page their role cannot see', 'blocked.clock': 'PC clock is wrong', 'blocked.forged': 'Webhook with a wrong signature', 'blocked.setup-code': 'Wrong setup code',
};
const SHOW = [['', 'Everything'], ['views', 'Students opened'], ['blocked', 'Blocked']] as const;

function AccessLog({ changes }: { changes: number }) {
  const { open, toast } = useApp();
  const [filter, setFilter] = useState<'' | 'views' | 'blocked'>('');
  const { data, reload } = useData<LogEntry[]>(`/api/log${filter && `?only=${filter}`}`, (x) => x.type === 'student' || x.type === 'alert');
  const [older, setOlder] = useState<LogEntry[]>([]);
  const [ended, setEnded] = useState(false);
  useEffect(() => {
    if (!changes) return;
    setOlder([]);
    setEnded(false);
    void reload();
  }, [changes, reload]);
  const rows = [...(data ?? []), ...older.filter((o) => !data?.some((d) => d.seq === o.seq))];
  const happened = (e: LogEntry) => {
    const d = e.detail as { channel?: string; screen?: string; typed?: string; pc?: string; shown?: number; from?: Stage; to?: string; person?: string; left?: boolean; added?: string; password?: string; available?: boolean; capacity?: number };
    if (e.action === 'students.search') return `searched for ${d.typed}, ${d.shown} shown`;
    if (e.action === 'students.list') return `looked at ${d.screen ?? `a list of ${plural(d.shown ?? 0, 'student')}`}`;
    // The server opened a hidden number or address to dial or send. This is the only thing that ever does.
    if (e.action === 'contact.used') return d.channel === 'email' ? "used the student's email address" : `used the student's number ${d.channel === 'call' ? 'to call' : d.channel === 'sms' ? 'for an SMS' : 'on WhatsApp'}`;
    if (e.action === 'student.stage') return `moved the stage from ${STAGE_NAME[d.from!]} to ${STAGE_NAME[d.to as Stage]}`;
    if (e.action === 'team.change') {
      const did = d.left ? 'closed the account of' : d.added ? 'added' : d.password ? 'set a new password for' : d.available === false ? 'paused new leads for' : d.available ? 'turned new leads on for' : 'changed the account of';
      return `${did} ${d.person}`;
    }
    const more = d.pc ?? d.person ?? (d.channel ? CHANNEL_HOW[d.channel as Channel] : undefined) ?? (d.to ? `to ${d.to}` : '');
    return `${ACTION[e.action] ?? e.action} ${more}`.trim();
  };
  const showOlder = async () => {
    try {
      const next = await api<LogEntry[]>('GET', `/api/log?before=${rows.at(-1)!.seq}${filter && `&only=${filter}`}`);
      setOlder([...older, ...next]);
      setEnded(next.length < 50);
    } catch (failure) {
      toast((failure as Failure).message, { bad: true });
    }
  };
  return (
    <section className="block sheeted">
      <div className="row wrap">
        <div className="grow"><h2>Who saw what</h2><p className="muted">Written down before the data is shown. No entry can be changed without the log showing it.</p></div>
        <span className="segment" role="group" aria-label="Show">{SHOW.map(([key, name]) => <button key={key} aria-pressed={filter === key} onClick={() => { setFilter(key); setOlder([]); setEnded(false); }}>{name}</button>)}</span>
      </div>
      <div className="flush">
        <table className="table">
          <thead><tr><th scope="col">When</th><th scope="col">What happened</th><th scope="col">Student</th><th scope="col">PC</th><th scope="col" className="opt-2">Address</th><th scope="col" className="num opt">Entry</th></tr></thead>
          <tbody>
            {rows.map((e) => (
              <tr key={e.seq}>
                <td>{day(e.at) === 'Today' ? '' : `${day(e.at)}, `}{clock(e.at)}</td>
                <td style={{ whiteSpace: 'normal', minWidth: 220 }}><span className="row" style={{ gap: 6 }}>{!e.ok && <span className="chip late">Blocked</span>}{(e.detail['check'] === true || e.device?.startsWith('Security check')) && <span className="chip">Test</span>}<span>{(e.who ?? e.student) && <b>{e.who ?? 'EduCRM'} </b>}{happened(e)}</span></span></td>
                <td>{e.student && <button className="open" onClick={() => open(e.student!.id)}>{e.student.name}</button>}</td>
                <td>{e.device ?? e.ip}</td><td className="opt-2">{e.ip}</td><td className="num opt">{e.seq.toLocaleString('en-IN')}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {data && !rows.length && <p className="muted" style={{ padding: 16 }}>Nothing yet.</p>}
      </div>
      {rows.length >= 50 && !ended && <div><button className="btn" onClick={() => void showOlder()}>Show 50 older entries</button></div>}
    </section>
  );
}
