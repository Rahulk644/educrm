import { useState } from 'react';
import { IconArrowDownRight, IconArrowUpRight } from '@tabler/icons-react';
import type { Report } from '../../core/types.ts';
import { CHANNEL_NAME, STAGE_NAME } from '../../core/types.ts';
import { useData } from '../api.ts';
import { useApp } from '../app-state.ts';
import { Empty, PageHead, Skeleton, Stat, cx, date, plural, rupees } from '../ui.tsx';

/** Three parts: the last 30 days, every student so far, and the bill. All of them sit on the same four columns. */
export function Reports() {
  const { me } = useApp();
  const { data: r, error } = useData<Report>('/api/report', (s) => s.type === 'queue');
  if (!r) return error ? <Empty title={error.message} /> : <Skeleton tiles />;

  return (
    <>
      <PageHead title={me.role === 'manager' ? 'Overview' : 'Reports'} note="Last 30 days" />
      <div className="body pad tiles">
        <div className="tile stats">
          <Kpi label="New leads" value={r.leads30.toLocaleString('en-IN')} now={r.leads30} before={r.leadsPrev30} />
          <Kpi label="Enrolled" value={String(r.enrolled30)} now={r.enrolled30} before={r.enrolledPrev30} />
          <Kpi label="Wait for first call" value={r.firstReplyMinutes === null ? 'None yet' : `${Math.round(r.firstReplyMinutes)} min`} now={r.firstReplyMinutes} before={r.firstReplyPrev} lessIsBetter />
          <Stat label="Called in time" more={`within ${me.firstContactMinutes} minutes`}>{r.inTimePct === null ? 'None yet' : `${r.inTimePct}%`}</Stat>
        </div>
        <div className="halves">
          <Daily data={r.daily} />
          <Channels channels={r.channels} />
        </div>
        {r.funnel[0]!.reached > 0 && (
          <>
            <h2>All {plural(r.funnel[0]!.reached, 'student')} so far</h2>
            <div className="halves">
              <Funnel funnel={r.funnel} />
              <Sources sources={r.sources} />
            </div>
          </>
        )}
        {me.role === 'manager' && <Cost cost={r.cost} />}
      </div>
    </>
  );
}

function Kpi({ label, value, now, before, lessIsBetter }: { label: string; value: string; now: number | null; before: number | null; lessIsBetter?: boolean }) {
  const change = before && now !== null ? Math.round(((now - before) / before) * 100) : null;
  // A few percent either way is noise, not news.
  const flat = change !== null && Math.abs(change) < 5;
  const good = change !== null && (lessIsBetter ? change < 0 : change > 0);
  const Arrow = change !== null && change > 0 ? IconArrowUpRight : IconArrowDownRight;
  return <Stat label={label} more={change !== null && (flat ? 'same as last month' : <><b className={good ? 'up' : 'down'}><Arrow size={14} aria-hidden />{change > 0 ? 'Up' : 'Down'} {Math.abs(change)}%</b> on last month</>)}>{value}</Stat>;
}

/** One chart for every "how many of each" on this page: a name, a bar, one number. Point at a row for the share behind it. */
function Bars({ rows }: { rows: { name: string; n: number; more: string }[] }) {
  const most = Math.max(...rows.map((r) => r.n), 1);
  return (
    <ul className="bars">
      {rows.map((r) => <li key={r.name}><span>{r.name}</span><span className="track">{r.n > 0 && <i style={{ width: `${(r.n / most) * 100}%` }} />}<span className="tip">{r.more}</span></span><b>{r.n.toLocaleString('en-IN')}</b></li>)}
    </ul>
  );
}

function Funnel({ funnel }: { funnel: Report['funnel'] }) {
  const all = funnel[0]!.reached;
  const steps = funnel.slice(1).map((f, i) => ({ from: funnel[i]!, to: f, stayed: funnel[i]!.reached ? 1 - f.reached / funnel[i]!.reached : 0 }));
  const gap = steps.reduce((a, b) => (b.stayed > a.stayed ? b : a));
  return (
    <section className="tile">
      <div><h3>How far they got</h3>{gap.stayed > 0 && <p className="muted">Biggest drop: from {STAGE_NAME[gap.from.stage]} to {STAGE_NAME[gap.to.stage]}</p>}</div>
      <Bars rows={funnel.map((f) => ({ name: STAGE_NAME[f.stage], n: f.reached, more: `${Math.round((100 * f.reached) / all)}% of all students` }))} />
    </section>
  );
}

function Daily({ data }: { data: Report['daily'] }) {
  const [at, setAt] = useState<number | null>(null);
  const most = Math.max(...data.map((d) => d.leads));
  const step = [1, 2, 5, 10, 20, 25, 50, 100, 200, 500, 1000].find((s) => most / s <= 4) ?? most;
  const top = Math.ceil(Math.max(most, 1) / step) * step;
  const peaks = data.filter((d) => d.leads === most);
  const busiest = most ? `Busiest: ${plural(most, 'lead')} on ${peaks.length > 2 ? `${peaks.length} days` : peaks.map((d) => date(d.day)).join(' and ')}` : 'None in the last 30 days';
  const shown = at === null ? null : data[at]!;
  const keys = (e: React.KeyboardEvent) => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    e.preventDefault();
    setAt(Math.min(data.length - 1, Math.max(0, (at ?? data.length) + (e.key === 'ArrowRight' ? 1 : -1))));
  };
  return (
    <section className="tile">
      <div><h2>New leads each day</h2><p className="muted">{busiest}</p></div>
      <figure>
        <div className={cx('columns', at !== null && 'pointed')} role="img" tabIndex={0} aria-label={`New leads each day for 30 days. ${busiest}. Arrow keys read each day.`} onPointerLeave={() => setAt(null)} onBlur={() => setAt(null)} onKeyDown={keys}>
          {Array.from({ length: top / step + 1 }, (_, i) => i * step).map((tick) => <span key={tick} className="tick" style={{ bottom: `${(tick / top) * 100}%` }}><span>{tick}</span></span>)}
          {data.map((d, i) => <span key={d.day} className={cx('slot', at === i && 'at')} onPointerEnter={() => setAt(i)}><i style={{ height: `${(d.leads / top) * 100}%` }} /></span>)}
          {shown && at !== null && <span className="tip" style={{ left: `${((at + 0.5) / data.length) * 100}%`, translate: at > data.length * 0.7 ? '-100% 0' : at < data.length * 0.3 ? '0 0' : '-50% 0' }}><b>{plural(shown.leads, 'lead')}</b> on {date(shown.day)}</span>}
        </div>
        <p className="sr" role="status">{shown && `${plural(shown.leads, 'lead')} on ${date(shown.day)}`}</p>
        <figcaption className="axis tiny"><span>{date(data[0]!.day)}</span><span>{date(data[Math.floor(data.length / 2)]!.day)}</span><span>Today</span></figcaption>
      </figure>
    </section>
  );
}

function Channels({ channels }: { channels: Report['channels'] }) {
  const talk = channels.map((c) => ({ ...c, total: c.inbound + c.outbound })).sort((a, b) => b.total - a.total);
  const all = talk.reduce((sum, c) => sum + c.total, 0);
  return (
    <section className="tile">
      <div><h2>How we talk</h2><p className="muted">{all.toLocaleString('en-IN')} messages, calls and visits</p></div>
      <Bars rows={talk.map((c) => ({ name: CHANNEL_NAME[c.channel], n: c.total, more: `${c.inbound.toLocaleString('en-IN')} from students` }))} />
    </section>
  );
}

function Sources({ sources }: { sources: Report['sources'] }) {
  const share = (s: Report['sources'][number]) => Math.round((100 * s.enrolled) / s.leads);
  const best = sources.filter((s) => s.leads >= 10).sort((a, b) => b.enrolled / b.leads - a.enrolled / a.leads)[0];
  return (
    <section className="tile">
      <div><h3>Where they came from</h3>{best && <p className="muted">Enrols best: {best.source}, {share(best)}%</p>}</div>
      <Bars rows={sources.map((s) => ({ name: s.source, n: s.leads, more: `${share(s)}% enrolled` }))} />
    </section>
  );
}

/** Two bills, one line each: ours, which is the same for any number of people, and the phone companies', which is not. */
function Cost({ cost }: { cost: Report['cost'] }) {
  const sizes = [25, 50, 100, 200].filter((n) => n > cost.seats).slice(0, 2);
  return (
    <>
      <h2>What this office costs to run</h2>
      <div className="tile">
        <div className="stats">
          <Stat label="EduCRM" more="a month, for everyone">{rupees(cost.platform)}</Stat>
          {cost.seats > 0 && <Stat label={`With ${plural(cost.seats, 'counsellor')}`} more="each, now">{rupees(cost.platform / cost.seats, 2)}</Stat>}
          {sizes.map((n) => <Stat key={n} label={`With ${n} counsellors`} more="each">{rupees(cost.platform / n, 2)}</Stat>)}
        </div>
        <div className="stats lesser">
          <Stat label="Phone companies" more="last 30 days">{rupees(cost.usage)}</Stat>
          {cost.lines.map((l) => <Stat key={l.label} label={l.label} more={l.units}>{rupees(l.amount)}</Stat>)}
        </div>
      </div>
    </>
  );
}
