import { useEffect, useState } from 'react';
import type { StudentRow } from '../../core/types.ts';
import { STAGES, STAGE_NAME } from '../../core/types.ts';
import { api, useData } from '../api.ts';
import { useApp } from '../app-state.ts';
import { Avatar, ChannelIcon, Empty, Masked, Skeleton, StageTag, ago, plural } from '../ui.tsx';

type Page = { rows: StudentRow[]; total: number; next: number | null };
type Options = { programmes: string[]; sources: string[]; counsellors: { id: string; name: string }[] };

export function Students() {
  const { me, open } = useApp();
  const [filters, setFilters] = useState({ stage: '', programme: '', source: '', owner: '', sort: 'recent', q: '' });
  const { data: options } = useData<Options>('/api/options');
  const query = new URLSearchParams(Object.entries(filters).filter(([, v]) => v)).toString();
  const { data, error } = useData<Page>(`/api/students?${query}`, (s) => s.type === 'student');
  const [more, setMore] = useState<StudentRow[]>([]);
  const [next, setNext] = useState<number | null>(null);

  useEffect(() => {
    setMore([]);
    setNext(data?.next ?? null);
  }, [query, data?.next]);

  const set = (key: keyof typeof filters) => (e: { target: { value: string } }) => setFilters({ ...filters, [key]: e.target.value });
  const active = Boolean(filters.stage || filters.programme || filters.source || filters.owner || filters.q);
  const pick = (key: 'stage' | 'programme' | 'source' | 'owner', label: string, items: [string, string][]) => (
    <select className="input" aria-label={label} value={filters[key]} onChange={set(key)}>
      <option value="">{label}</option>
      {items.map(([value, name]) => <option key={value} value={value}>{name}</option>)}
    </select>
  );
  const rows = [...(data?.rows ?? []), ...more];

  return (
    <>
      <div className="toolbar">
        <input className="input" type="search" style={{ width: 200 }} placeholder="Name, city or full number" aria-label="Find a student" value={filters.q} onChange={set('q')} />
        {pick('stage', 'Any stage', STAGES.map((s) => [s, STAGE_NAME[s]]))}
        {pick('programme', 'Any programme', (options?.programmes ?? []).map((p) => [p, p]))}
        {pick('source', 'Any source', (options?.sources ?? []).map((s) => [s, s]))}
        {me.role !== 'counsellor' && pick('owner', 'Any counsellor', [['none', 'Nobody yet'], ...(options?.counsellors ?? []).map((c): [string, string] => [c.id, c.name])])}
        <select className="input" aria-label="Sort" value={filters.sort} onChange={set('sort')}>
          <option value="recent">Latest activity</option>
          <option value="newest">Newest first</option>
          <option value="waiting">Waiting longest</option>
          <option value="name">Name</option>
        </select>
        <span className="muted small" style={{ marginLeft: 'auto' }}>{data ? plural(data.total, 'student') : ''}</span>
      </div>
      <div className="body">
        {!data ? (error ? <Empty title={error.message} /> : <Skeleton rows={12} />) : rows.length === 0 ? (
          <Empty title={active ? 'No student matches' : 'No students yet'}>
            {active ? <button className="btn" onClick={() => setFilters({ ...filters, stage: '', programme: '', source: '', owner: '', q: '' })}>Clear filters</button> : <p>They appear here when they call, write, fill a form or walk in.</p>}
          </Empty>
        ) : (
          <>
            <table className="table">
              <thead>
                <tr><th scope="col">Name</th><th scope="col">Stage</th><th scope="col">Programme</th><th scope="col">Phone</th><th scope="col">City</th>{me.role !== 'counsellor' && <th scope="col">Counsellor</th>}<th scope="col">Came from</th><th scope="col">Last activity</th></tr>
              </thead>
              <tbody>
                {rows.map((s) => (
                  <tr key={s.id} className="go" onClick={() => open(s.id)}>
                    <td><span className="row"><Avatar name={s.name} /><button className="open">{s.name}</button>{s.waitingSince && <span className="chip soon" style={{ height: 20 }}>Waiting</span>}{s.consent === 'withdrawn' && <span className="chip" style={{ height: 20 }}>Do not contact</span>}</span></td>
                    <td><StageTag stage={s.stage} /></td>
                    <td>{s.programme}</td>
                    <td>{s.phone && <Masked value={s.phone} />}</td>
                    <td>{s.city}</td>
                    {me.role !== 'counsellor' && <td>{s.owner?.name ?? <span className="muted">Nobody yet</span>}</td>}
                    <td>{s.source}</td>
                    <td><span className="row">{s.lastChannel && <ChannelIcon channel={s.lastChannel} size={14} />}{ago(s.lastActivityAt)}</span></td>
                  </tr>
                ))}
              </tbody>
            </table>
            {next !== null && (
              <div style={{ padding: 16, textAlign: 'center' }}>
                <button className="btn" onClick={async () => { const page = await api<Page>('GET', `/api/students?${query}&offset=${next}`); setMore([...more, ...page.rows]); setNext(page.next); }}>Show 50 more</button>
              </div>
            )}
          </>
        )}
      </div>
    </>
  );
}
