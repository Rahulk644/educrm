import { useState } from 'react';
import { IconArrowDownRight, IconArrowUpRight } from '@tabler/icons-react';
import type { Report } from '../../core/types.ts';
import { CHANNEL_NAME, STAGE_NAME } from '../../core/types.ts';
import { useData } from '../api.ts';
import { useApp } from '../app-state.ts';
import { ChannelStop, Empty, PageHead, Skeleton, StageRing, cx, date, plural, rupees } from '../ui.tsx';

export function Reports() {
  const { me } = useApp();
  const { data: r, error } = useData<Report>('/api/report', (s) => s.type === 'queue');
  if (!r) return error ? <Empty title={error.message} /> : <Skeleton />;

  return (
    <>
      <PageHead title={me.role === 'manager' ? 'Overview' : 'Reports'} note="Last 30 days" />
      <div className="body pad cards">
        <div className="stats">
          <Kpi label="New leads" value={r.leads30.toLocaleString('en-IN')} now={r.leads30} before={r.leadsPrev30} />
          <Kpi label="Enrolled" value={String(r.enrolled30)} now={r.enrolled30} before={r.enrolledPrev30} />
          <Kpi label="Typical wait for the first call" value={r.firstReplyMinutes === null ? 'None yet' : `${Math.round(r.firstReplyMinutes)} min`} now={r.firstReplyMinutes ?? 0} before={r.firstReplyPrev ?? 0} lessIsBetter />
          <div className="stat"><span className="label">Called in time</span><span className="value">{r.inTimePct ?? 0}%</span><span className="more">within {me.firstContactMinutes} minutes</span></div>
        </div>
        <div className="cols">
          <Funnel funnel={r.funnel} />
          <Daily data={r.daily} />
          <Sources sources={r.sources} />
          <Channels channels={r.channels} />
        </div>
        {me.role === 'manager' && <Cost cost={r.cost} />}
      </div>
    </>
  );
}

function Kpi({ label, value, now, before, lessIsBetter }: { label: string; value: string; now: number; before: number; lessIsBetter?: boolean }) {
  const change = before ? Math.round(((now - before) / before) * 100) : null;
  // A few percent either way is noise, not news.
  const flat = change !== null && Math.abs(change) < 5;
  const good = change !== null && (lessIsBetter ? change < 0 : change > 0);
  const Arrow = change !== null && change > 0 ? IconArrowUpRight : IconArrowDownRight;
  return (
    <div className="stat">
      <span className="label">{label}</span>
      <span className="value">{value}</span>
      {change !== null && <span className="more">{flat ? 'About the same as' : <><b className={good ? 'up' : 'down'}><Arrow size={14} aria-hidden />{change > 0 ? 'Up' : 'Down'} {Math.abs(change)}%</b> on</>} last month</span>}
    </div>
  );
}

function Funnel({ funnel }: { funnel: Report['funnel'] }) {
  const all = Math.max(funnel[0]!.reached, 1);
  const steps = funnel.slice(1).map((f, i) => ({ from: funnel[i]!, to: f, stayed: funnel[i]!.reached ? 1 - f.reached / funnel[i]!.reached : 0 }));
  const gap = steps.reduce((a, b) => (b.stayed > a.stayed ? b : a));
  return (
    <section className="block sheeted">
      <div><h2>How far students get</h2><p className="muted">{Math.round(gap.stayed * 100)}% of those who reached {STAGE_NAME[gap.from.stage]} have not reached {STAGE_NAME[gap.to.stage]}. That is the biggest gap.</p></div>
      <ul className="bars">
        {funnel.map((f) => (
          <li key={f.stage}>
            <span className="stage"><StageRing stage={f.stage} />{STAGE_NAME[f.stage]}</span>
            <span className="track"><i className="fill" style={{ width: `${(f.reached / all) * 84}%` }} />{f.reached}</span>
            <span className="tiny">{Math.round((100 * f.reached) / all)}%</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

function Daily({ data }: { data: Report['daily'] }) {
  const [at, setAt] = useState<number | null>(null);
  const [table, setTable] = useState(false);
  const most = Math.max(...data.map((d) => d.leads), 1);
  const step = [1, 2, 5, 10, 20, 25, 50, 100, 200, 500, 1000].find((s) => most / s <= 4) ?? most;
  const top = Math.ceil(most / step) * step;
  const peaks = data.filter((d) => d.leads === most);
  const busiest = `${plural(most, 'lead')} on ${peaks.length > 2 ? `${peaks.length} days` : peaks.map((d) => date(d.day)).join(' and ')}`;
  const shown = at === null ? null : data[at]!;
  const keys = (e: React.KeyboardEvent) => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    e.preventDefault();
    setAt(Math.min(data.length - 1, Math.max(0, (at ?? data.length) + (e.key === 'ArrowRight' ? 1 : -1))));
  };
  return (
    <section className="block sheeted">
      <div className="row" style={{ alignItems: 'flex-start' }}><div className="grow"><h2>New leads each day</h2><p className="muted">Busiest: {busiest}</p></div><button className="btn quiet small" onClick={() => setTable(!table)}>{table ? 'Show chart' : 'Show table'}</button></div>
      {table ? (
        <div className="flush" style={{ maxHeight: 216, overflowY: 'auto' }}>
          <table className="table"><thead><tr><th scope="col">Day</th><th scope="col" className="num">New leads</th></tr></thead><tbody>{[...data].reverse().map((d) => <tr key={d.day}><td>{date(d.day)}</td><td className="num">{d.leads}</td></tr>)}</tbody></table>
        </div>
      ) : (
        <figure>
          <div className={cx('columns', at !== null && 'pointed')} role="img" tabIndex={0} aria-label={`New leads each day for 30 days. Busiest: ${busiest}. Arrow keys read each day.`} onPointerLeave={() => setAt(null)} onBlur={() => setAt(null)} onKeyDown={keys}>
            {Array.from({ length: top / step + 1 }, (_, i) => i * step).map((tick) => <span key={tick} className="tick" style={{ bottom: `${(tick / top) * 100}%` }}><span>{tick}</span></span>)}
            {data.map((d, i) => <span key={d.day} className={cx('slot', at === i && 'at')} onPointerEnter={() => setAt(i)}><i style={{ height: `${(d.leads / top) * 100}%` }} /></span>)}
            {shown && at !== null && <span className="tip" style={{ left: `${((at + 0.5) / data.length) * 100}%`, translate: at > data.length * 0.7 ? '-100% 0' : at < data.length * 0.3 ? '0 0' : '-50% 0' }}><b>{plural(shown.leads, 'lead')}</b> on {date(shown.day)}</span>}
          </div>
          <p className="sr" role="status">{shown && `${plural(shown.leads, 'lead')} on ${date(shown.day)}`}</p>
          <figcaption className="axis tiny"><span>{date(data[0]!.day)}</span><span>{date(data[Math.floor(data.length / 2)]!.day)}</span><span>Today</span></figcaption>
        </figure>
      )}
    </section>
  );
}

function Sources({ sources }: { sources: Report['sources'] }) {
  const most = Math.max(...sources.map((s) => s.leads), 1);
  const best = [...sources].filter((s) => s.leads >= 10).sort((a, b) => b.enrolled / b.leads - a.enrolled / a.leads)[0];
  return (
    <section className="block sheeted">
      <div><h2>Where students come from</h2>{best && <p className="muted">{best.source} turns the most leads into enrolments: {Math.round((100 * best.enrolled) / best.leads)}%</p>}</div>
      <div className="flush">
        <table className="table">
          <thead><tr><th scope="col">Source</th><th scope="col" style={{ width: '46%' }}>Leads</th><th scope="col" className="num">Enrolled</th><th scope="col" className="num">Rate</th></tr></thead>
          <tbody>
            {sources.map((s) => (
              <tr key={s.source}>
                <td>{s.source}</td>
                <td><span className="track"><i className="fill" style={{ width: `${(s.leads / most) * 78}%` }} />{s.leads}</span></td>
                <td className="num">{s.enrolled}</td>
                <td className="num">{Math.round((100 * s.enrolled) / s.leads)}%</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function Channels({ channels }: { channels: Report['channels'] }) {
  const talk = channels.map((c) => ({ ...c, total: c.inbound + c.outbound })).sort((a, b) => b.total - a.total);
  const loudest = Math.max(...talk.map((c) => c.total), 1);
  const all = talk.reduce((sum, c) => sum + c.total, 0);
  return (
    <section className="block sheeted">
      <div><h2>How we talk</h2><p className="muted">{all.toLocaleString('en-IN')} messages, calls and visits on seven channels</p></div>
      <div className="flush">
        <table className="table">
          <thead><tr><th scope="col">Channel</th><th scope="col" style={{ width: '46%' }}>Together</th><th scope="col" className="num opt-3">From them</th><th scope="col" className="num opt-3">From us</th></tr></thead>
          <tbody>
            {talk.map((c) => (
              <tr key={c.channel}>
                <td><span className="row"><ChannelStop channel={c.channel} />{CHANNEL_NAME[c.channel]}</span></td>
                <td><span className="track"><i className="fill" style={{ width: `${(c.total / loudest) * 74}%` }} />{c.total.toLocaleString('en-IN')}</span></td>
                <td className="num opt-3">{c.inbound.toLocaleString('en-IN')}</td>
                <td className="num opt-3">{c.outbound.toLocaleString('en-IN')}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function Cost({ cost }: { cost: Report['cost'] }) {
  const seats = Math.max(cost.seats, 1);
  const sizes = [seats, ...[25, 50, 100, 200].filter((n) => n > seats)].slice(0, 3);
  return (
    <section className="block sheeted">
      <h2>What this office costs to run</h2>
      <div className="cols uneven">
        <div className="block">
          <div><div className="big-number">{rupees(cost.platform)}<small> a month</small></div><p className="muted">for EduCRM, however many people use it</p></div>
          <div className="flush">
            <table className="table">
              <thead><tr><th scope="col">Counsellors</th><th scope="col" className="num">EduCRM, a seat</th></tr></thead>
              <tbody>{sizes.map((n) => <tr key={n}><td>{n === seats ? <b>{n} now</b> : n}</td><td className="num">{n === seats ? <b>{rupees(cost.platform / n, 2)}</b> : rupees(cost.platform / n, 2)}</td></tr>)}</tbody>
            </table>
          </div>
        </div>
        <div className="flush">
          <table className="table">
            <thead><tr><th scope="col">Phone and message charges</th><th scope="col" className="opt-3">Used</th><th scope="col" className="num">Cost</th></tr></thead>
            <tbody>
              {cost.lines.map((l) => <tr key={l.label}><td>{l.label}</td><td className="opt-3">{l.units}</td><td className="num">{rupees(l.amount)}</td></tr>)}
              <tr><td><b>Together</b></td><td className="opt-3">{rupees(cost.usage / seats, 2)} a seat</td><td className="num"><b>{rupees(cost.usage)}</b></td></tr>
            </tbody>
          </table>
        </div>
      </div>
    </section>
  );
}
