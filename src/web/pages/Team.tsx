import { useState } from 'react';
import { IconUserPlus } from '@tabler/icons-react';
import type { QueueItem, Role, TeamMember } from '../../core/types.ts';
import { ROLE_NAME } from '../../core/types.ts';
import type { Failure } from '../api.ts';
import { api, useData } from '../api.ts';
import { useApp } from '../app-state.ts';
import { Avatar, Dialog, Empty, Skeleton, firstName, plural, useNow } from '../ui.tsx';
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
  const unlock = (p: TeamMember) => <button className="btn danger small" title={p.locked ?? ''} onClick={() => void change(p.id, { unlock: true }, `${p.name} can sign in again`)}>Locked. Unlock</button>;
  const edit = (p: TeamMember) => <button className="btn quiet small" aria-label={`Edit ${p.name}`} onClick={() => setEditing(p)}>Edit</button>;
  const late = (n: number) => (n ? <b style={{ color: 'var(--late)' }}>{n}</b> : <span className="muted">0</span>);

  return (
    <div className="body">
      <div className="pad kpis">
        <div className="kpi"><div className="value">{total('waiting')}</div><div className="label">students waiting too long for a reply</div></div>
        <div className="kpi"><div className="value">{total('firstOverdue')}</div><div className="label">new leads not called in time</div></div>
        <div className="kpi"><div className="value">{total('followUpsOverdue')}</div><div className="label">follow-ups past their time</div></div>
        <div className="kpi"><div className="value">{counsellors.filter((p) => p.available && !p.locked).length} of {counsellors.length}</div><div className="label">counsellors taking new leads</div></div>
      </div>
      {teams.map((name) => (
        <div key={name} style={{ overflowX: 'auto', marginBottom: 20 }}>
          <table className="table">
            <thead>
              <tr>
                <th scope="col">{name}</th><th scope="col">Handles</th><th scope="col">Speaks</th><th scope="col" className="num">Open</th><th scope="col" className="num">Late replies</th><th scope="col" className="num">New, late</th>
                <th scope="col" className="num">Follow-ups late</th><th scope="col" className="num">Reached today</th><th scope="col" className="num">First reply</th><th scope="col" className="num">Enrolled, 30 days</th><th scope="col">New leads</th>{me.role === 'manager' && <th scope="col"><span className="sr">Edit</span></th>}
              </tr>
            </thead>
            <tbody>
              {counsellors.filter((p) => p.teamName === name).map((p) => (
                <tr key={p.id}>
                  <td><span className="row"><Avatar name={p.name} /><span className="strong">{p.name}</span></span></td>
                  <td>{p.programmes.join(', ')}</td>
                  <td className="muted">{p.languages.join(', ')}</td>
                  <td className="num">{p.open} of {p.capacity}</td>
                  <td className="num">{late(p.waiting)}</td>
                  <td className="num">{late(p.firstOverdue)}</td>
                  <td className="num">{late(p.followUpsOverdue)}</td>
                  <td className="num">{p.contactsToday}</td>
                  <td className="num">{p.firstReplyMinutes === null ? '' : `${Math.round(p.firstReplyMinutes)} min`}</td>
                  <td className="num">{p.enrolled30}</td>
                  <td>
                    {p.locked ? unlock(p)
                      : <label className="row"><input type="checkbox" role="switch" checked={p.available} aria-label={`${p.name} takes new leads`} onChange={(e) => void change(p.id, { available: e.target.checked }, e.target.checked ? `${p.name} gets new leads` : `${p.name} gets no new leads`)} />{p.available ? 'On' : 'Off'}</label>}
                  </td>
                  {me.role === 'manager' && <td className="num">{edit(p)}</td>}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ))}
      <LateNow counsellors={counsellors} />
      {me.role === 'manager' && (
        <section style={{ paddingTop: 20 }}>
          <table className="table" style={{ maxWidth: 560 }}>
            <thead><tr><th scope="col">Leads and managers</th><th scope="col">Role</th><th scope="col">Team</th><th scope="col"><span className="sr">Edit</span></th></tr></thead>
            <tbody>
              {seniors.map((p) => (
                <tr key={p.id}>
                  <td><span className="row"><Avatar name={p.name} /><span className="strong">{p.name}</span></span></td>
                  <td>{ROLE_NAME[p.role]}</td><td>{p.teamName}</td>
                  <td className="num">{p.id === me.id ? <span className="muted">You</span> : <span className="row" style={{ justifyContent: 'flex-end' }}>{p.locked && unlock(p)}{edit(p)}</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="pad"><button className="btn" onClick={() => setAdding(true)}><IconUserPlus size={16} />Add someone</button></div>
        </section>
      )}
      {editing && <EditPerson person={editing} onClose={() => { setEditing(null); void reload(); }} />}
      {adding && <AddPerson onClose={() => { setAdding(false); void reload(); }} />}
    </div>
  );
}

/** The students who have waited longest, with one control to hand each to someone who is free. */
function LateNow({ counsellors }: { counsellors: TeamMember[] }) {
  const { open, toast } = useApp();
  const now = useNow();
  const { data: queue, reload } = useData<QueueItem[]>('/api/queue', (s) => s.type === 'student' || s.type === 'queue');
  const late = queue?.filter((item) => item.overdue).slice(0, 10) ?? [];
  if (!late.length) return null;
  const give = async (item: QueueItem, userId: string) => {
    const to = counsellors.find((c) => c.id === userId);
    try {
      await api('POST', `/api/students/${item.student.id}/assign`, { userId });
      toast(`${firstName(item.student.name)} is with ${to?.name} now`);
    } catch (failure) {
      toast((failure as Failure).message, { bad: true });
    }
    await reload();
  };
  return (
    <section style={{ paddingTop: 8 }}>
      <h2 style={{ padding: '0 16px 6px' }}>Late right now</h2>
      <div style={{ overflowX: 'auto' }}>
        <table className="table">
          <thead><tr><th scope="col">Student</th><th scope="col">Why</th><th scope="col">Programme</th><th scope="col">With</th><th scope="col">Give to someone else</th></tr></thead>
          <tbody>
            {late.map((item) => (
              <tr key={item.student.id}>
                <td><span className="row"><Avatar name={item.student.name} /><button className="open" onClick={() => open(item.student.id)}>{item.student.name}</button></span></td>
                <td style={{ color: 'var(--late)', fontWeight: 560 }}>{reasonOf(item, now).text}</td>
                <td>{item.student.programme}</td>
                <td>{item.student.owner?.name ?? 'Nobody yet'}</td>
                <td>
                  <select className="input" style={{ width: 210, height: 28, fontSize: 13 }} aria-label={`Give ${item.student.name} to`} value="" onChange={(e) => void give(item, e.target.value)}>
                    <option value="">Choose a counsellor</option>
                    {counsellors.filter((c) => c.id !== item.student.owner?.id && c.available && !c.locked).sort((a, b) => a.open / a.capacity - b.open / b.capacity).map((c) => <option key={c.id} value={c.id}>{c.name}, {c.capacity - c.open} places free</option>)}
                  </select>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

/** For the two days that always come: someone forgets a password, and someone leaves. */
function EditPerson({ person, onClose }: { person: TeamMember; onClose(): void }) {
  const { toast } = useApp();
  const [password, setPassword] = useState('');
  const [leaving, setLeaving] = useState(false);
  const [problem, setProblem] = useState('');
  const first = firstName(person.name);
  const send = async (what: 'password' | 'left', body: object, done: (answer: { moved?: number }) => string) => {
    setProblem('');
    try {
      toast(done(await api<{ moved?: number }>('POST', `/api/people/${person.id}/${what}`, body)));
      onClose();
    } catch (failure) {
      setProblem((failure as Failure).message);
    }
  };
  return (
    <Dialog className="" label={person.name} onClose={onClose}>
      {leaving ? (
        <div className="ask">
          <h1>Close {first}'s account?</h1>
          <p className="muted">{first} is signed out now and cannot sign in again.{person.open > 0 && ` ${plural(person.open, 'open student')} ${person.open === 1 ? 'goes' : 'go'} to colleagues who handle the same programmes.`}</p>
          {problem && <p className="problem" role="alert">{problem}</p>}
          <div className="row" style={{ justifyContent: 'flex-end' }}>
            <button className="btn" onClick={() => setLeaving(false)} autoFocus>Cancel</button>
            <button className="btn danger" onClick={() => void send('left', {}, ({ moved }) => `${first}'s account is closed${moved ? `. ${plural(moved, 'student')} moved` : ''}`)}>Close account</button>
          </div>
        </div>
      ) : (
        <form className="ask" onSubmit={(e) => { e.preventDefault(); void send('password', { password }, () => `${first} has a new password`); }}>
          <h1>{person.name}</h1>
          <label className="field"><span>New password <span className="hint">at least 12 characters</span></span><input className="input" type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} required /></label>
          {problem && <p className="problem" role="alert">{problem}</p>}
          <div className="row"><button type="button" className="btn quiet" style={{ color: 'var(--late)' }} onClick={() => { setProblem(''); setLeaving(true); }}>{first} has left</button><span className="grow" /><button type="button" className="btn" onClick={onClose}>Cancel</button><button className="btn primary">Set password</button></div>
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
  const set = (key: keyof typeof form) => (e: { target: { value: string } }) => setForm({ ...form, [key]: e.target.value });
  return (
    <Dialog className="" label="Add someone" onClose={onClose}>
      <form
        className="ask" style={{ width: 460 }}
        onSubmit={async (e) => {
          e.preventDefault();
          setProblem('');
          try {
            await api('POST', '/api/people', form);
            toast(`${form.name} can sign in`);
            onClose();
          } catch (failure) {
            setProblem((failure as Failure).message);
          }
        }}
      >
        <h1>Add someone</h1>
        <label className="field"><span>Name</span><input className="input" autoComplete="off" value={form.name} onChange={set('name')} /></label>
        <label className="field"><span>Work email</span><input className="input" type="email" autoComplete="off" value={form.email} onChange={set('email')} /></label>
        <div className="row" style={{ alignItems: 'start' }}>
          <label className="field grow"><span>Role</span><select className="input" value={form.role} onChange={set('role')}>{(['counsellor', 'lead', 'manager'] as const).map((r) => <option key={r} value={r}>{ROLE_NAME[r]}</option>)}</select></label>
          {form.role !== 'manager' && <label className="field grow"><span>Team</span><input className="input" list="teams" autoComplete="off" value={form.team} onChange={set('team')} /><datalist id="teams">{teams?.map((t) => <option key={t.id}>{t.name}</option>)}</datalist></label>}
        </div>
        {form.role === 'counsellor' && (
          <>
            <fieldset style={{ border: 0, margin: 0, padding: 0 }}>
              <legend className="small strong" style={{ padding: 0, marginBottom: 6 }}>Handles</legend>
              <div className="row wrap" style={{ gap: '6px 14px' }}>{options?.programmes.map((p) => <label key={p} className="row small" style={{ gap: 6 }}><input type="checkbox" style={{ accentColor: 'var(--blue)' }} checked={form.programmes.includes(p)} onChange={(e) => setForm({ ...form, programmes: e.target.checked ? [...form.programmes, p] : form.programmes.filter((x) => x !== p) })} />{p}</label>)}</div>
            </fieldset>
            <label className="field"><span>Speaks <span className="hint">separate with commas</span></span><input className="input" value={form.languages} onChange={set('languages')} /></label>
            <label className="field"><span>Desk phone <span className="hint">rings first on every call</span></span><input className="input" inputMode="tel" autoComplete="off" value={form.deskPhone} onChange={set('deskPhone')} /></label>
          </>
        )}
        <label className="field"><span>First password <span className="hint">at least 12 characters</span></span><input className="input" type="password" autoComplete="new-password" value={form.password} onChange={set('password')} /></label>
        {problem && <p className="problem" role="alert">{problem}</p>}
        <div className="row" style={{ justifyContent: 'flex-end' }}><button type="button" className="btn" onClick={onClose}>Cancel</button><button className="btn primary">Add</button></div>
      </form>
    </Dialog>
  );
}
