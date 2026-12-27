import { useEffect, useState } from 'react';
import { IconSearch } from '@tabler/icons-react';
import type { StudentRow } from '../../core/types.ts';
import { STAGES, STAGE_NAME } from '../../core/types.ts';
import type { Failure } from '../api.ts';
import { api, useData } from '../api.ts';
import { go, useApp, useFilters } from '../app-state.ts';
import { Empty, Masked, PageHead, Pick, Skeleton, StageTag, ago, cx, plural, span, useNow } from '../ui.tsx';

type Page = { rows: StudentRow[]; total: number; next: number | null };
type Options = { programmes: string[]; sources: string[]; counsellors: { id: string; name: string }[] };

export function Students() {
  const { me, open, toast } = useApp();
  const now = useNow();
  const [filters, set] = useFilters(['stage', 'programme', 'source', 'owner', 'sort'] as const);
  const [typed, setTyped] = useState('');
  const [q, setQ] = useState('');
  // Every search is written to the access log, so it waits for the typing to stop.
  useEffect(() => {
    const timer = setTimeout(() => setQ(typed.trim()), 300);
    return () => clearTimeout(timer);
  }, [typed]);

  const { data: options } = useData<Options>('/api/options');
  const query = new URLSearchParams(Object.entries({ ...filters, q }).filter(([, v]) => v)).toString();
  const { data, error } = useData<Page>(`/api/students${query && `?${query}`}`, (s) => s.type === 'student');
  const [more, setMore] = useState<StudentRow[]>([]);
  const [next, setNext] = useState<number | null>(null);
  const [loading, setLoading] = useState(false);
  useEffect(() => {
    setMore([]);
    setNext(data?.next ?? null);
  }, [query, data?.next]);
  const showMore = async () => {
    setLoading(true);
    try {
      const page = await api<Page>('GET', `/api/students?${new URLSearchParams([...new URLSearchParams(query), ['offset', String(next)]])}`);
      setMore([...more, ...page.rows]);
      setNext(page.next);
    } catch (failure) {
      toast((failure as Failure).message, { bad: true });
    }
    setLoading(false);
  };

  const active = Boolean(filters.stage || filters.programme || filters.source || filters.owner || q);
  const clear = () => {
    set({ stage: '', programme: '', source: '', owner: '' });
    setTyped('');
    setQ('');
  };
  const pick = (key: 'stage' | 'programme' | 'source' | 'owner', label: string, items: [string, string][]) => (
    <Pick label={label} className={cx(!filters[key] && 'bare')} value={filters[key]} on={Boolean(filters[key])} onChange={(value) => set({ [key]: value })}>
      <option value="">{filters[key] ? `Any ${label.toLowerCase()}` : label}</option>
      {items.map(([value, name]) => <option key={value} value={value}>{name}</option>)}
    </Pick>
  );
  // A student who moved up while more rows were loading would otherwise show twice.
  const rows = [...(data?.rows ?? []), ...more.filter((m) => !data?.rows.some((r) => r.id === m.id))];
  const others = me.role !== 'counsellor';
  /** Someone waiting matters more than when we last spoke, so it takes the same place. */
  const last = (s: StudentRow) =>
    s.consent === 'withdrawn' ? 'Do not contact'
    : s.waitingSince ? <span className={cx(now - s.waitingSince > me.replyMinutes * 60_000 && 'late strong')}>Waiting {span(now - s.waitingSince)}</span>
    : ago(s.lastActivityAt);

  return (
    <>
      <PageHead title="Students" note={data ? plural(data.total, 'student') : ''}><button className="btn" onClick={() => go('walk-in')}>Add student</button></PageHead>
      <div className="toolbar">
        <label className="search"><IconSearch size={16} aria-hidden /><input className="input" type="search" placeholder="Name, city or full number" aria-label="Find a student" value={typed} onChange={(e) => setTyped(e.target.value)} /></label>
        <div className="pills">
          {pick('stage', 'Stage', STAGES.map((s) => [s, STAGE_NAME[s]]))}
          {pick('programme', 'Programme', (options?.programmes ?? []).map((p) => [p, p]))}
          {pick('source', 'Source', (options?.sources ?? []).map((s) => [s, s]))}
          {others && pick('owner', 'Counsellor', [['none', 'Nobody yet'], ...(options?.counsellors ?? []).map((c): [string, string] => [c.id, c.name])])}
          {active && <button className="btn quiet" onClick={clear}>Clear</button>}
          <span className="grow" />
          <Pick label="Sort" className="bare" value={filters.sort || 'recent'} onChange={(sort) => set({ sort: sort === 'recent' ? '' : sort })}>
            <option value="recent">Latest activity</option>
            <option value="newest">Newest first</option>
            <option value="waiting">Waiting longest</option>
            <option value="name">Name</option>
          </Pick>
        </div>
      </div>
      <div className="body">
        {!data ? (error ? <Empty title={error.message} /> : <Skeleton rows={12} />) : rows.length === 0 ? (
          <Empty title={active ? 'No student matches' : 'No students yet'}>
            {active ? <button className="btn" onClick={clear}>Clear filters</button> : <p>They appear here when they call, write, fill a form or walk in.</p>}
          </Empty>
        ) : (
          <>
            <table className="table">
              <thead>
                <tr><th scope="col">Name</th><th scope="col">Stage</th><th scope="col" className="opt-3">Programme</th><th scope="col" className="opt">Phone</th><th scope="col" className="opt-2">City</th>{others && <th scope="col" className="opt">Counsellor</th>}<th scope="col" className={cx(others ? 'opt-2' : 'opt')}>Came from</th><th scope="col" className="opt-3">Last activity</th></tr>
              </thead>
              <tbody>
                {rows.map((s) => (
                  <tr key={s.id} className="go" onClick={() => open(s.id)}>
                    <td><button className="open">{s.name}</button><span className="tiny folded">{last(s)}</span></td>
                    <td><StageTag stage={s.stage} /></td>
                    <td className="opt-3">{s.programme}</td>
                    <td className="opt">{s.phone && <Masked value={s.phone} />}</td>
                    <td className="opt-2">{s.city}</td>
                    {others && <td className="opt">{s.owner?.name ?? <span className="tiny">Nobody yet</span>}</td>}
                    <td className={cx(others ? 'opt-2' : 'opt')}>{s.source}</td>
                    <td className="opt-3">{last(s)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {next !== null && <div className="empty" style={{ paddingBlock: 16 }}><button className="btn" disabled={loading} onClick={() => void showMore()}>Show 50 more</button></div>}
          </>
        )}
      </div>
    </>
  );
}
