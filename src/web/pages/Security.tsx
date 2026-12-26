import { useState } from 'react';
import { IconCheck, IconShieldLock, IconX } from '@tabler/icons-react';
import type { BreakInResult, ChainCheck, Channel, DeviceRow, LogEntry, SecurityOverview } from '../../core/types.ts';
import { CHANNEL_NAME } from '../../core/types.ts';
import type { Failure } from '../api.ts';
import { api, useData } from '../api.ts';
import { useApp } from '../app-state.ts';
import { Dialog, Empty, Skeleton, ago, clock, day, plural } from '../ui.tsx';

export function Security() {
  const { toast, open } = useApp();
  const { data: s, error, reload } = useData<SecurityOverview>('/api/security', (x) => x.type === 'alert');
  const pcs = useData<DeviceRow[]>('/api/devices', (x) => x.type === 'alert');
  if (!s) return error ? <Empty title={error.message} /> : <Skeleton />;

  return (
    <div className="body pad" style={{ display: 'grid', gap: 32, alignContent: 'start' }}>
      <div className="kpis">
        <div className="kpi"><div className="value">{s.views24h.toLocaleString('en-IN')}</div><div className="label">views logged in 24 hours</div></div>
        <div className="kpi"><div className="value">{s.blocked24h}</div><div className="label">tries blocked in 24 hours</div></div>
        <div className="kpi"><div className="value">{s.devices.active}</div><div className="label">registered PCs{s.devices.pending ? `, ${s.devices.pending} waiting` : ''}</div></div>
        <Chain chain={s.chain} onCheck={async () => { const now = await api<ChainCheck>('POST', '/api/log/verify', {}); await reload(); toast(now.ok ? `All ${now.entries.toLocaleString('en-IN')} entries are as they were written` : `The log was changed at entry ${now.firstBad}`, { bad: !now.ok }); }} />
      </div>
      <BreakIn />
      <div className="cols">
        <Pcs pcs={pcs.data} reload={pcs.reload} />
        <section className="block">
          <h2>Alerts</h2>
          {s.alerts.length === 0 ? <p className="muted">Nothing to look at.</p> : (
            <ul style={{ display: 'grid', gap: 12 }}>
              {s.alerts.slice(0, 6).map((a) => <li key={a.id}><b className="strong">{a.title}</b><br /><span className="small muted">{a.detail} {ago(a.at)}</span></li>)}
            </ul>
          )}
        </section>
      </div>
      <AccessLog open={open} />
    </div>
  );
}

function Chain({ chain, onCheck }: { chain: ChainCheck; onCheck(): void }) {
  return (
    <div className="kpi">
      <div className="value" style={{ color: chain.ok ? 'var(--good)' : 'var(--late)' }}>{chain.ok ? 'Intact' : 'Broken'}</div>
      <div className="label">
        {chain.ok ? `access log, ${chain.entries.toLocaleString('en-IN')} entries checked` : `access log, changed at entry ${chain.firstBad}`}{' '}
        <button className="btn quiet small" style={{ height: 22, padding: '0 6px' }} onClick={onCheck}>Check again</button>
      </div>
    </div>
  );
}

function BreakIn() {
  const { toast } = useApp();
  const [results, setResults] = useState<BreakInResult[]>([]);
  const [shown, setShown] = useState(0);
  const [busy, setBusy] = useState(false);
  const run = async () => {
    setBusy(true);
    setShown(0);
    try {
      const all = await api<BreakInResult[]>('POST', '/api/break-in', {});
      setResults(all);
      for (let i = 1; i <= all.length; i += 1) {
        await new Promise((done) => setTimeout(done, 110));
        setShown(i);
      }
    } catch (failure) {
      toast((failure as Failure).message, { bad: true });
    }
    setBusy(false);
  };
  const attacks = results.filter((r) => r.id !== 'control');
  const held = attacks.filter((r) => r.blocked).length;
  return (
    <section className="block">
      <div className="row wrap">
        <div className="grow" style={{ flexBasis: 260 }}>
          <h2 style={{ fontSize: 17 }}>Try to break in</h2>
          <p className="muted">Fourteen real attacks on this running server: from home, on a personal laptop, with a stolen sign-in, by bulk copy and more.</p>
        </div>
        <button className="btn primary" disabled={busy} onClick={() => void run()}><IconShieldLock size={17} />{busy ? 'Attacking' : results.length ? 'Attack again' : 'Start the attack'}</button>
      </div>
      {results.length > 0 && (
        <div className="panel">
          <ul className="tests">
            {results.slice(0, shown).map((r) => (
              <li key={r.id}>
                <span style={{ color: r.blocked ? 'var(--good)' : 'var(--late)' }}>{r.blocked ? <IconCheck size={19} stroke={2.4} aria-label={r.id === 'control' ? 'Works' : 'Blocked'} /> : <IconX size={19} stroke={2.4} aria-label="Not blocked" />}</span>
                <b className="strong" style={{ fontSize: 14 }}>{r.title}</b>
                <span className="muted">{r.tried}</span>
                <span style={{ color: r.blocked ? undefined : 'var(--late)' }}>{r.answer}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
      {shown === results.length && results.length > 0 && !busy && <p className="strong" role="status">{held === attacks.length ? `All ${attacks.length} attacks were stopped.` : `${attacks.length - held} of ${attacks.length} attacks got through.`} The tries are in the log below.</p>}
    </section>
  );
}

function Pcs({ pcs, reload }: { pcs?: DeviceRow[]; reload(): Promise<void> }) {
  const { toast } = useApp();
  const [removing, setRemoving] = useState<DeviceRow | null>(null);
  const act = async (pc: DeviceRow, action: 'approve' | 'remove') => {
    try {
      await api('POST', `/api/devices/${pc.id}`, { action });
      toast(action === 'approve' ? `${pc.label} can open EduCRM` : `${pc.label} is locked out`);
    } catch (failure) {
      toast((failure as Failure).message, { bad: true });
    }
    setRemoving(null);
    await reload();
  };
  return (
    <section className="block">
      <h2>Registered PCs</h2>
      <ul style={{ display: 'grid', maxHeight: 340, overflowY: 'auto' }}>
        {pcs?.filter((p) => p.status !== 'revoked').map((p) => (
          <li key={p.id} className="row" style={{ minHeight: 44, borderTop: '1px solid var(--line)' }}>
            <span className="grow"><b className="strong">{p.label}</b>{p.current && <span className="muted"> this PC</span>}<br /><span className="small muted">{p.status === 'pending' ? `Shows code ${p.pairCode}, asked ${ago(p.requestedAt)}` : p.lastSeenAt ? `${p.lastUser ?? 'Nobody'}, ${ago(p.lastSeenAt)}` : 'Not used yet'}</span></span>
            {p.status === 'pending' && <button className="btn primary small" onClick={() => void act(p, 'approve')}>Approve</button>}
            {!p.current && <button className="btn quiet small" onClick={() => setRemoving(p)}>Remove</button>}
          </li>
        ))}
      </ul>
      {removing && (
        <Dialog className="" label="Remove PC" onClose={() => setRemoving(null)}>
          <div className="ask">
            <h1>Remove {removing.label}?</h1>
            <p className="muted">Whoever is signed in on it is shut out at once. It needs a manager's approval to come back.</p>
            <div className="row" style={{ justifyContent: 'flex-end' }}>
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
  'student.open': 'opened', 'students.list': 'looked at a list', 'students.search': 'searched students', 'student.denied': 'was refused', 'student.edit': 'edited', 'student.stage': 'moved', 'student.assign': 'reassigned', 'student.add': 'added',
  'contact.used': 'reached', 'message.send': 'wrote to', 'message.blocked': 'tried to send a number to', 'call.start': 'called', 'video.start': 'started a video call with', 'note.add': 'added a note on',
  'consent.withdrawn': 'closed', 'consent.guardian': 'recorded parent permission for', 'sign-in': 'signed in', 'sign-out': 'signed out', 'sign-in.failed': 'Wrong password', 'log.view': 'read this log', 'break-in.run': 'ran the break-in test',
  'device.request': 'A PC asked to be registered', 'device.setup': 'First PC registered', 'device.approved': 'approved a PC', 'device.removed': 'removed a PC', 'account.locked': 'was locked for copying students', 'account.unlocked': 'unlocked',
  'export.blocked': 'tried to export students', 'copy.blocked': 'tried to copy a page of students', 'settings.change': 'changed the lead rules', 'team.change': 'changed the account of', 'gateway.replay': 'A parked message was replayed', 'students.erased': 'Records past their date were erased', 'demo.seeded': 'Demo data was created',
  'blocked.network': 'Opened from outside the office', 'blocked.device': 'Opened on an unknown PC', 'blocked.device-revoked': 'Opened on a removed PC', 'blocked.proof': 'Unsigned or altered request', 'blocked.replay': 'Same request sent twice',
  'blocked.session': 'Sign-in copied to another PC', 'blocked.role': 'opened a page their role cannot see', 'blocked.clock': 'PC clock is wrong', 'blocked.forged': 'Webhook with a wrong signature', 'blocked.setup-code': 'Wrong setup code',
};

function AccessLog({ open }: { open(id: string): void }) {
  const [filter, setFilter] = useState<'' | 'views' | 'blocked'>('');
  const { data } = useData<LogEntry[]>(`/api/log${filter && `?only=${filter}`}`, (x) => x.type === 'student' || x.type === 'alert');
  const [older, setOlder] = useState<LogEntry[]>([]);
  const rows = [...(data ?? []), ...older.filter((o) => !data?.some((d) => d.seq === o.seq))];
  const detail = (e: LogEntry) => {
    const d = e.detail as { channel?: string; screen?: string; typed?: string; pc?: string; shown?: number; path?: string; to?: string; person?: string };
    return d.screen ?? d.typed ?? d.pc ?? d.person ?? (d.channel ? `by ${CHANNEL_NAME[d.channel as Channel]}` : undefined) ?? (d.to && e.action !== 'student.stage' ? `to ${d.to}` : undefined) ?? (d.shown !== undefined ? `${d.shown} shown` : '');
  };
  return (
    <section className="block">
      <div className="row wrap">
        <h2 className="grow">Who saw what</h2>
        <select className="input" style={{ width: 'auto', height: 30 }} aria-label="Show" value={filter} onChange={(e) => { setFilter(e.target.value as typeof filter); setOlder([]); }}>
          <option value="">Everything</option><option value="views">Students opened</option><option value="blocked">Blocked</option>
        </select>
      </div>
      <div style={{ overflowX: 'auto' }}>
        <table className="table">
          <thead><tr><th scope="col" style={{ paddingLeft: 0 }}>When</th><th scope="col">What happened</th><th scope="col">Student</th><th scope="col">PC</th><th scope="col">Address</th><th scope="col" className="num" style={{ paddingRight: 0 }}>Entry</th></tr></thead>
          <tbody>
            {rows.map((e) => (
              <tr key={e.seq}>
                <td style={{ paddingLeft: 0 }}>{day(e.at) === 'Today' ? '' : `${day(e.at)}, `}{clock(e.at)}</td>
                <td>{!e.ok && <span className="chip late" style={{ height: 20, marginRight: 6 }}>Blocked</span>}{e.who && <b className="strong">{e.who} </b>}{ACTION[e.action] ?? e.action} <span className="muted">{detail(e)}</span></td>
                <td>{e.student && <button className="open" style={{ fontSize: 13 }} onClick={() => open(e.student!.id)}>{e.student.name}</button>}</td>
                <td>{e.device}</td><td className="muted">{e.ip}</td><td className="num muted" style={{ paddingRight: 0 }}>{e.seq.toLocaleString('en-IN')}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {rows.length >= 50 && <div><button className="btn small" onClick={async () => setOlder([...older, ...(await api<LogEntry[]>('GET', `/api/log?before=${rows.at(-1)!.seq}${filter && `&only=${filter}`}`))])}>Show {plural(50, 'older entry', 'older entries')}</button></div>}
    </section>
  );
}
