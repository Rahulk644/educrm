import type { AllocationSettings, ChannelHealth, GatewayFailure } from '../../core/types.ts';
import { CHANNEL_NAME } from '../../core/types.ts';
import type { Failure } from '../api.ts';
import { api, useData } from '../api.ts';
import { useApp } from '../app-state.ts';
import { ChannelIcon, Empty, Skeleton, Switch, ago } from '../ui.tsx';

export function Gateway() {
  const { toast } = useApp();
  const { data, error, reload } = useData<{ channels: ChannelHealth[]; failures: GatewayFailure[] }>('/api/gateway', (s) => s.type === 'student' || s.type === 'alert');
  const rules = useData<AllocationSettings>('/api/allocation');
  if (!data) return error ? <Empty title={error.message} /> : <Skeleton />;
  const change = async (next: Partial<AllocationSettings>) => {
    try {
      await api('POST', '/api/allocation', next);
      toast('Saved');
    } catch (failure) {
      toast((failure as Failure).message, { bad: true });
    }
    await rules.reload();
  };
  return (
    <div className="body pad" style={{ display: 'grid', gap: 32, alignContent: 'start' }}>
      <section className="block">
        <div><h2 style={{ fontSize: 17 }}>Seven channels, one door</h2><p className="muted">Whatever a student uses, it comes through here and lands on one timeline. The counts are for the last 24 hours.</p></div>
        <div className="panel" role="table" aria-label="Channels">
          <div className="lane tiny" role="row" style={{ minHeight: 34, borderTop: 0 }}><span /><span>Channel</span><span className="wide">Connection</span><span className="right">In</span><span className="right">Out</span><span className="right wide">Typical time</span></div>
          {data.channels.map((c) => (
            <div key={c.channel} className="lane" role="row" style={{ '--c': `var(--${c.channel})` } as React.CSSProperties}>
              <span className="stop"><ChannelIcon channel={c.channel} /></span>
              <span><b className="strong">{CHANNEL_NAME[c.channel]}</b><br /><span className="muted">{c.lastAt ? `Last used ${ago(c.lastAt)}` : 'Not used yet'}</span></span>
              <span className="wide">{c.mode === 'built-in' ? <span className="chip good">Built in</span> : c.mode === 'live' ? <span className="chip good">{c.provider}</span> : c.mode === 'off' ? <span className="chip">Not connected</span> : <span className="chip soon" title="Real message formats and signatures, answered by a stand-in for this provider">{c.provider}, simulated</span>}</span>
              <span className="right strong">{c.in24h}</span>
              <span className="right strong">{c.out24h}</span>
              <span className="right muted wide">{c.medianMs === null ? '' : `${c.medianMs < 10 ? c.medianMs.toFixed(1) : Math.round(c.medianMs)} ms`}</span>
            </div>
          ))}
        </div>
      </section>
      <div className="cols">
        <section className="block">
          <h2>Who gets a new lead</h2>
          <p className="muted small">The counsellor with the most room, after these rules. The reason is written on the student's timeline.</p>
          {rules.data && (
            <>
              <Switch checked={rules.data.matchProgramme} onChange={(on) => void change({ matchProgramme: on })}>Give leads to someone who handles the programme</Switch>
              <Switch checked={rules.data.matchLanguage} onChange={(on) => void change({ matchLanguage: on })}>Prefer someone who speaks the student's language</Switch>
              <Switch checked={rules.data.autoReassign} onChange={(on) => void change({ autoReassign: on })}>Pass a lead on if nobody calls in time</Switch>
              <div className="row wrap" style={{ gap: 16 }}>
                <Minutes label="First call within" value={rules.data.firstContactMinutes} onSave={(n) => void change({ firstContactMinutes: n })} />
                <Minutes label="Replies within" value={rules.data.replyMinutes} onSave={(n) => void change({ replyMinutes: n })} />
              </div>
            </>
          )}
        </section>
        <section className="block">
          <h2>Did not go through</h2>
          {data.failures.length === 0 ? <p className="muted">Everything got through in the last 7 days. If something fails, it waits here, encrypted, until it does.</p> : (
            <ul style={{ display: 'grid', gap: 10 }}>
              {data.failures.map((f) => (
                <li key={f.id} className="row">
                  <ChannelIcon channel={f.channel} />
                  <span className="grow"><b className="strong">{f.direction === 'in' ? 'Coming in' : 'Going out'}</b> <span className="muted">{f.reason}. {ago(f.at)}</span></span>
                  <button className="btn small" onClick={async () => { await api('POST', `/api/gateway/${f.id}/again`, {}).catch((e: Failure) => toast(e.message, { bad: true })); await reload(); }}>Try again</button>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
}

function Minutes({ label, value, onSave }: { label: string; value: number; onSave(n: number): void }) {
  return (
    <label className="field"><span>{label}</span>
      <span className="row"><input key={value} className="input" type="number" min={1} max={1440} style={{ width: 76 }} defaultValue={value} onBlur={(e) => Number(e.target.value) !== value && Number(e.target.value) > 0 && onSave(Number(e.target.value))} /> minutes</span>
    </label>
  );
}
