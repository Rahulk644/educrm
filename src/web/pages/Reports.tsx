import { useState } from 'react';
import type { Report } from '../../core/types.ts';
import { CHANNEL_NAME, STAGE_NAME } from '../../core/types.ts';
import { useData } from '../api.ts';
import { useApp } from '../app-state.ts';
import { ChannelIcon, Empty, Skeleton, date, plural, rupees } from '../ui.tsx';

export function Reports() {
  const { me } = useApp();
  const { data: r, error } = useData<Report>('/api/report', (s) => s.type === 'queue');
  if (!r) return error ? <Empty title={error.message} /> : <Skeleton />;
  const most = Math.max(...r.sources.map((s) => s.leads), 1);
  const talk = r.channels.map((c) => ({ ...c, total: c.inbound + c.outbound })).sort((a, b) => b.total - a.total);
  const loudest = Math.max(...talk.map((c) => c.total), 1);

  return (
    <div className="body pad" style={{ display: 'grid', gap: 32, alignContent: 'start' }}>
      <div className="kpis">
        <Kpi label="new leads in 30 days" value={r.leads30.toLocaleString('en-IN')} now={r.leads30} before={r.leadsPrev30} />
        <Kpi label="enrolled in 30 days" value={String(r.enrolled30)} now={r.enrolled30} before={r.enrolledPrev30} />
        <Kpi label="typical wait for the first call" value={r.firstReplyMinutes === null ? 'None yet' : `${Math.round(r.firstReplyMinutes)} min`} now={r.firstReplyMinutes ?? 0} before={r.firstReplyPrev ?? 0} lessIsBetter />
        <div className="kpi"><div className="value">{r.inTimePct ?? 0}%</div><div className="label">called within {me.firstContactMinutes} minutes</div></div>
      </div>

      <div className="cols">
        <div className="stack">
        <section className="block">
          <h2>How far students get</h2>
          <div className="bars">
            {r.funnel.map((f) => (
              <div className="bar" key={f.stage} title={`${f.reached} of ${r.funnel[0]!.reached} students reached ${STAGE_NAME[f.stage]}`}>
                <span>{STAGE_NAME[f.stage]}</span>
                <span className="track"><i className="fill" style={{ width: `${(f.reached / Math.max(r.funnel[0]!.reached, 1)) * 84}%` }} />{f.reached}</span>
              </div>
            ))}
          </div>
        </section>
        <section className="block">
          <h2>Where students come from</h2>
          <table className="table">
            <thead><tr><th scope="col" style={{ paddingLeft: 0 }}>Source</th><th scope="col">Leads</th><th scope="col" className="num">Enrolled</th><th scope="col" className="num" style={{ paddingRight: 0 }}>Rate</th></tr></thead>
            <tbody>
              {r.sources.map((s) => (
                <tr key={s.source}>
                  <td style={{ paddingLeft: 0 }}>{s.source}</td>
                  <td style={{ width: '45%' }}><span className="bars"><span className="track"><i className="fill" style={{ width: `${(s.leads / most) * 78}%`, height: 14 }} />{s.leads}</span></span></td>
                  <td className="num">{s.enrolled}</td>
                  <td className="num" style={{ paddingRight: 0 }}>{Math.round((100 * s.enrolled) / s.leads)}%</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
        </div>
        <div className="stack">
        <section className="block">
          <h2>New leads each day</h2>
          <Columns data={r.daily} />
        </section>
        <section className="block">
          <h2>How we talk, last 30 days</h2>
          <div className="bars">
            {talk.map((c) => (
              <div className="bar" key={c.channel} title={`${c.inbound} from students, ${c.outbound} from us`}>
                <span className="row" style={{ gap: 6 }}><ChannelIcon channel={c.channel} size={15} />{CHANNEL_NAME[c.channel]}</span>
                <span className="track"><i className="fill" style={{ width: `${(c.total / loudest) * 80}%` }} />{c.total.toLocaleString('en-IN')}</span>
              </div>
            ))}
          </div>
        </section>
        {me.role === 'manager' && <Cost cost={r.cost} />}
        </div>
      </div>
    </div>
  );
}

function Kpi({ label, value, now, before, lessIsBetter }: { label: string; value: string; now: number; before: number; lessIsBetter?: boolean }) {
  const change = before ? Math.round(((now - before) / before) * 100) : null;
  // A few percent either way is noise, not news.
  const flat = change !== null && Math.abs(change) < 5;
  const good = change !== null && (lessIsBetter ? change < 0 : change > 0);
  return (
    <div className="kpi">
      <div className="value">{value}</div>
      <div className="label">{label}</div>
      {change !== null && <div className={`delta ${flat ? 'muted' : good ? 'up' : 'down'}`}>{flat ? 'About the same as' : `${change > 0 ? 'Up' : 'Down'} ${Math.abs(change)}% on`} the 30 days before</div>}
    </div>
  );
}

function Columns({ data }: { data: { day: number; leads: number }[] }) {
  const [at, setAt] = useState<number | null>(null);
  const top = Math.max(...data.map((d) => d.leads), 1);
  const shown = at === null ? null : data[at]!;
  return (
    <figure>
      <div style={{ position: 'relative', height: 150, display: 'flex', alignItems: 'flex-end', gap: 2, borderBottom: '1px solid var(--line-strong)' }} onMouseLeave={() => setAt(null)}>
        {data.map((d, i) => (
          <div key={d.day} style={{ flex: 1, height: '100%', display: 'flex', alignItems: 'flex-end' }} onMouseEnter={() => setAt(i)}>
            <i style={{ display: 'block', width: '100%', maxWidth: 24, height: `${(d.leads / top) * 88}%`, borderRadius: '4px 4px 0 0', background: 'light-dark(#257de0, #338ced)', opacity: at === null || at === i ? 1 : 0.45 }} />
          </div>
        ))}
        {shown && at !== null && (
          <span className="chip" style={{ position: 'absolute', top: 0, left: `${(at / data.length) * 100}%`, translate: at > data.length / 2 ? '-100% 0' : '0 0', background: 'var(--ink)', color: 'var(--panel)' }}>{date(shown.day)}: {plural(shown.leads, 'lead')}</span>
        )}
      </div>
      <figcaption className="row tiny" style={{ justifyContent: 'space-between', marginTop: 6 }}><span>{date(data[0]!.day)}</span><span>Busiest day: {top}</span><span>Today</span></figcaption>
    </figure>
  );
}

function Cost({ cost }: { cost: Report['cost'] }) {
  return (
    <section className="block">
      <h2>What this office costs to run, last 30 days</h2>
      <div className="row" style={{ alignItems: 'baseline', gap: 10 }}>
        <span style={{ fontSize: 30, fontWeight: 660, lineHeight: 1.1 }}>{rupees(cost.platform)}</span>
        <span className="muted">a month for EduCRM itself, however many people use it</span>
      </div>
      <table className="table">
        <thead><tr><th scope="col" style={{ paddingLeft: 0 }}>Paid to phone and message companies</th><th scope="col">Used</th><th scope="col" className="num" style={{ paddingRight: 0 }}>Cost</th></tr></thead>
        <tbody>{cost.lines.map((l) => <tr key={l.label}><td style={{ paddingLeft: 0 }}>{l.label}</td><td className="muted">{l.units}</td><td className="num" style={{ paddingRight: 0 }}>{rupees(l.amount)}</td></tr>)}</tbody>
      </table>
      <p className="muted small">With {plural(cost.seats, 'seat')}, that is {rupees(cost.platform / Math.max(cost.seats, 1), 2)} a seat for EduCRM and {rupees(cost.usage / Math.max(cost.seats, 1), 2)} a seat for calls and messages.</p>
    </section>
  );
}
