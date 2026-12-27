import { useState } from 'react';
import { IconUserPlus } from '@tabler/icons-react';
import type { QueueItem, Role, TeamMember } from '../../core/types.ts';
import { ROLE_NAME } from '../../core/types.ts';
import type { Failure } from '../api.ts';
import { api, useData } from '../api.ts';
import { useApp } from '../app-state.ts';
import { Avatar, Dialog, Empty, PageHead, Pick, Skeleton, cx, firstName, plural, useNow } from '../ui.tsx';
import { reasonOf } from './MyDay.tsx';

export function Team() {
  const { me, toast } = useApp();
  const { data: people, error, reload } = useData<TeamMember[]>('/api/team', (s) => s.type === 'student' || s.type === 'queue' || s.type === 'alert');
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<TeamMember | null>(null);
  if (!people) return error ? <Empty title={error.message} /> : <Skeleton />;

  const change = async (id: string, body: object, done: string) => {
    try {
      await api('POST', `/api/team/${id}`, body);
      toast(done);
    } catch (failure) {
      toast((failure as Failure).message, { bad: true });
    }
    await reload();
  };
  const counsellors = people.filter((p) => p.role === 'counsellor');
  const teams = [...new Set(counsellors.map((p) => p.teamName))];
  const total = (key: 'waiting' | 'firstOverdue' | 'followUpsOverdue') => counsellors.reduce((sum, p) => sum + p[key], 0);
  const seniors = people.filter((p) => p.role !== 'counsellor');
  const manager = me.role === 'manager';
  const unlock = (p: TeamMember) => <button className="btn danger small" title={p.locked ?? ''} onClick={() => void change(p.id, { unlock: true }, `${p.name} can sign in again`)}>Locked. Unlock</button>;
  const edit = (p: TeamMember) => <button className="btn quiet small" aria-label={`Edit ${p.name}`} onClick={() => setEditing(p)}>Edit</button>;
  const stat = (label: string, n: number) => <div className="stat"><span className="label">{label}</span><span className={cx('value', n > 0 && 'late')}>{n}</span></div>;

  return (
    <>
      <PageHead title={manager ? 'Team' : 'My team'} note={plural(counsellors.length, 'counsellor')}>
        {manager && <button className="btn" onClick={() => setAdding(true)}><IconUserPlus size={16} aria-hidden />Add someone</button>}
      </PageHead>
      <div className="body pad cards">
        <div className="stats">
          {stat('Replies past time', total('waiting'))}
          {stat('New leads not called', total('firstOverdue'))}
          {stat('Follow-ups past time', total('followUpsOverdue'))}
          <div className="stat"><span className="label">Taking new leads</span><span className="value">{counsellors.filter((p) => p.available && !p.locked).length} <small>of {counsellors.length}</small></span></div>
        </div>
        <LateNow counsellors={counsellors} />
        {teams.map((name) => (
          <section key={name} className="block">
            <h2>{name}</h2>
            <div className="flush bare">
              <table className="table">
                <thead>
                  <tr>
                    <th scope="col">Counsellor</th><th scope="col" className="opt-2">Handles</th><th scope="col">Students</th><th scope="col">Late</th>
                    <th scope="col" className="num opt">Reached today</th><th scope="col" className="num opt">First reply</th><th scope="col" className="num opt">Enrolled, 30 days</th><th scope="col">New leads</th>{manager && <th scope="col"><span className="sr">Edit</span></th>}
                  </tr>
                </thead>
                <tbody>
                  {counsellors.filter((p) => p.teamName === name).map((p) => (
                    <tr key={p.id}>
                      <td><span className="row"><Avatar name={p.name} /><b title={`Speaks ${p.languages.join(', ')}`}>{p.name}</b></span></td>
                      <td className="opt-2"><span className="clip" style={{ display: 'block', maxWidth: 180 }} title={p.programmes.join(', ')}>{p.programmes.join(', ')}</span></td>
                      <td title={`${p.capacity - p.open} places free`}><span className="row"><span className="load"><i style={{ width: `${Math.min(100, (100 * p.open) / p.capacity)}%` }} /></span>{p.open}<span className="tiny">of {p.capacity}</span></span></td>
                      <td><LateSplit person={p} /></td>
                      <td className="num opt">{p.contactsToday}</td>
                      <td className="num opt">{p.firstReplyMinutes === null ? '' : `${Math.round(p.firstReplyMinutes)} min`}</td>
                      <td className="num opt">{p.enrolled30}</td>
                      <td>
                        {p.locked ? unlock(p)
                          : <label className="row"><input type="checkbox" role="switch" checked={p.available} aria-label={`${p.name} takes new leads`} onChange={(e) => void change(p.id, { available: e.target.checked }, e.target.checked ? `${p.name} gets new leads` : `${p.name} gets no new leads`)} />{p.available ? 'On' : 'Off'}</label>}
                      </td>
                      {manager && <td className="num">{edit(p)}</td>}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        ))}
        {manager && (
          <section className="block">
            <h2>Leads and managers</h2>
            <ul className="list" style={{ maxWidth: 560 }}>
              {seniors.map((p) => (
                <li key={p.id}><Avatar name={p.name} size="mid" /><span className="grow"><b>{p.name}</b><br /><span className="tiny">{ROLE_NAME[p.role]}{p.teamName ? `, ${p.teamName}` : ''}</span></span>{p.id === me.id ? <span className="tiny">You</span> : <span className="row">{p.locked && unlock(p)}{edit(p)}</span>}</li>
              ))}
            </ul>
          </section>
        )}
      </div>
      {editing && <EditPerson person={editing} onClose={() => { setEditing(null); void reload(); }} />}
      {adding && <AddPerson onClose={() => { setAdding(false); void reload(); }} />}
    </>
  );
}

function LateSplit({ person: p }: { person: TeamMember }) {
  const parts = [p.waiting && plural(p.waiting, 'reply', 'replies'), p.firstOverdue && plural(p.firstOverdue, 'first call'), p.followUpsOverdue && plural(p.followUpsOverdue, 'follow-up')].filter(Boolean);
  return parts.length ? <span className="late strong">{parts.join(', ')}</span> : <span className="tiny">None</span>;
}

/** The students who have waited longest, with one control to hand each to someone who is free. */
function LateNow({ counsellors }: { counsellors: TeamMember[] }) {
  const { me, open, toast, queue: shared } = useApp();
  const now = useNow();
  const own = useData<QueueItem[]>(me.role === 'manager' ? '/api/queue' : null, (s) => s.type === 'student' || s.type === 'queue');
  const [all, setAll] = useState(false);
  const late = (me.role === 'manager' ? own.data : shared.data)?.filter((item) => reasonOf(item, now).late) ?? [];
  if (!late.length) return null;
  const give = async (item: QueueItem, userId: string) => {
    const to = counsellors.find((c) => c.id === userId);
    try {
      await api('POST', `/api/students/${item.student.id}/assign`, { userId });
      toast(`${firstName(item.student.name)} is with ${to?.name} now`);
    } catch (failure) {
      toast((failure as Failure).message, { bad: true });
    }
    if (me.role === 'manager') await own.reload();
  };
  const free = counsellors.filter((c) => c.available && !c.locked && c.open < c.capacity).sort((a, b) => a.open / a.capacity - b.open / b.capacity);
  return (
    <section className="block">
      <h2>Late right now</h2>
      <div className="flush bare">
        <table className="table">
          <thead><tr><th scope="col">Student</th><th scope="col">Why</th><th scope="col" className="opt">Programme</th><th scope="col" className="opt-3">With</th><th scope="col"><span className="sr">Give to someone else</span></th></tr></thead>
          <tbody>
            {late.slice(0, all ? undefined : 5).map((item) => (
              <tr key={item.student.id}>
                <td><span className="row"><Avatar name={item.student.name} /><button className="open" onClick={() => open(item.student.id)}>{item.student.name}</button></span></td>
                <td>{reasonOf(item, now).text}<span className="tiny folded">{item.student.owner ? `with ${item.student.owner.name}` : 'with nobody yet'}</span></td>
                <td className="opt">{item.student.programme}</td>
                <td className="opt-3">{item.student.owner?.name ?? 'Nobody yet'}</td>
                <td className="num">
                  <Pick label={`Give ${item.student.name} to`} className="small" value="" onChange={(userId) => void give(item, userId)}>
                    <option value="">Give to</option>
                    {free.filter((c) => c.id !== item.student.owner?.id).map((c) => <option key={c.id} value={c.id}>{c.name}, {c.capacity - c.open} places free</option>)}
                  </Pick>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {late.length > 5 && !all && <div><button className="btn quiet small" style={{ marginLeft: -10 }} onClick={() => setAll(true)}>Show all {late.length}</button></div>}
    </section>
  );
}

/** For the two days that always come: someone forgets a password, and someone leaves. */
function EditPerson({ person, onClose }: { person: TeamMember; onClose(): void }) {
  const { toast } = useApp();
  const [password, setPassword] = useState('');
  const [leaving, setLeaving] = useState(false);
  const [problem, setProblem] = useState('');
  const [busy, setBusy] = useState(false);
  const first = firstName(person.name);
  const send = async (what: 'password' | 'left', body: object, done: (answer: { moved?: number; left?: number }) => string) => {
    setProblem('');
    setBusy(true);
    try {
      toast(done(await api<{ moved?: number; left?: number }>('POST', `/api/people/${person.id}/${what}`, body)));
      onClose();
    } catch (failure) {
      setProblem((failure as Failure).message);
      setBusy(false);
    }
  };
  return (
    <Dialog label={person.name} onClose={onClose}>
      {leaving ? (
        <div className="ask">
          <h1>Close {first}'s account?</h1>
          <p className="muted">{first} is signed out now and cannot sign in again.{person.open > 0 && ` ${plural(person.open, 'open student')} ${person.open === 1 ? 'goes' : 'go'} to colleagues who have room.`}</p>
          {problem && <p className="problem" role="alert">{problem}</p>}
          <div className="row end">
            <button className="btn" onClick={() => setLeaving(false)} autoFocus>Cancel</button>
            <button className="btn danger" disabled={busy} onClick={() => void send('left', {}, ({ moved, left }) => [`${first}'s account is closed`, moved && `${plural(moved, 'student')} moved`, left && `${plural(left, 'student')} waiting for someone with room`].filter(Boolean).join('. '))}>Close account</button>
          </div>
        </div>
      ) : (
        <form className="ask" onSubmit={(e) => { e.preventDefault(); void send('password', { password }, () => `${first} has a new password`); }}>
          <h1>{person.name}</h1>
          <label className="field"><span>New password <span className="hint">at least 12 characters</span></span><input className="input" type="password" autoComplete="new-password" minLength={12} value={password} onChange={(e) => setPassword(e.target.value)} required /></label>
          {problem && <p className="problem" role="alert">{problem}</p>}
          <div className="row"><button type="button" className="btn quiet danger" style={{ marginLeft: -12 }} onClick={() => { setProblem(''); setLeaving(true); }}>Close account</button><span className="grow" /><button type="button" className="btn" onClick={onClose}>Cancel</button><button className="btn primary" disabled={busy}>Set password</button></div>
        </form>
      )}
    </Dialog>
  );
}

function AddPerson({ onClose }: { onClose(): void }) {
  const { toast } = useApp();
  const { data: teams } = useData<{ id: string; name: string }[]>('/api/teams');
  const { data: options } = useData<{ programmes: string[] }>('/api/options');
  const [form, setForm] = useState({ name: '', email: '', role: 'counsellor' as Role, team: '', programmes: [] as string[], languages: 'English, Hindi', deskPhone: '', password: '' });
  const [problem, setProblem] = useState('');
  const [busy, setBusy] = useState(false);
  const set = (key: keyof typeof form) => (e: { target: { value: string } }) => setForm({ ...form, [key]: e.target.value });
  return (
    <Dialog label="Add someone" onClose={onClose}>
      <form
        className="ask wide"
        onSubmit={async (e) => {
          e.preventDefault();
          setProblem('');
          setBusy(true);
          try {
            await api('POST', '/api/people', form);
            toast(`${form.name} can sign in`);
            onClose();
          } catch (failure) {
            setProblem((failure as Failure).message);
            setBusy(false);
          }
        }}
      >
        <h1>Add someone</h1>
        <div className="pair loose">
          <label className="field"><span>Name</span><input className="input" autoComplete="off" value={form.name} onChange={set('name')} required /></label>
          <label className="field"><span>Work email</span><input className="input" type="email" autoComplete="off" value={form.email} onChange={set('email')} required /></label>
        </div>
        <div className="pair">
          <label className="field"><span>Role</span><Pick label="Role" className="wide" value={form.role} onChange={(role) => setForm({ ...form, role: role as Role })}>{(['counsellor', 'lead', 'manager'] as const).map((r) => <option key={r} value={r}>{ROLE_NAME[r]}</option>)}</Pick></label>
          {form.role !== 'manager' && <label className="field"><span>Team</span><input className="input" list="teams" autoComplete="off" value={form.team} onChange={set('team')} required /><datalist id="teams">{teams?.map((t) => <option key={t.id}>{t.name}</option>)}</datalist></label>}
        </div>
        {form.role === 'counsellor' && (
          <>
            <fieldset>
              <legend style={{ marginBottom: 6 }}>Handles</legend>
              <div className="row wrap" style={{ gap: '6px 16px' }}>{options?.programmes.map((p) => <label key={p} className="check"><input type="checkbox" checked={form.programmes.includes(p)} onChange={(e) => setForm({ ...form, programmes: e.target.checked ? [...form.programmes, p] : form.programmes.filter((x) => x !== p) })} />{p}</label>)}</div>
            </fieldset>
            <div className="pair loose">
              <label className="field"><span>Speaks <span className="hint">separate with commas</span></span><input className="input" value={form.languages} onChange={set('languages')} /></label>
              <label className="field"><span>Desk phone <span className="hint">rings on every call</span></span><input className="input" inputMode="tel" autoComplete="off" value={form.deskPhone} onChange={set('deskPhone')} required /></label>
            </div>
          </>
        )}
        <label className="field"><span>First password <span className="hint">at least 12 characters</span></span><input className="input" type="password" autoComplete="new-password" minLength={12} value={form.password} onChange={set('password')} required /></label>
        {problem && <p className="problem" role="alert">{problem}</p>}
        <div className="row end"><button type="button" className="btn" onClick={onClose}>Cancel</button><button className="btn primary" disabled={busy}>Add</button></div>
      </form>
    </Dialog>
  );
}
