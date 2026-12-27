import { useState } from 'react';
import type { AllocationSettings, ChannelHealth, GatewayFailure } from '../../core/types.ts';
import { CHANNEL_NAME } from '../../core/types.ts';
import type { Failure } from '../api.ts';
import { api, useData } from '../api.ts';
import { useApp } from '../app-state.ts';
import { ChannelIcon, Empty, PageHead, Skeleton, Switch, ago } from '../ui.tsx';

export function Gateway() {
  const { toast } = useApp();
  const { data, error, reload } = useData<{ channels: ChannelHealth[]; failures: GatewayFailure[] }>('/api/gateway', (s) => s.type === 'student' || s.type === 'alert');
  const rules = useData<AllocationSettings>('/api/allocation');
  const [trying, setTrying] = useState('');
  if (!data) return error ? <Empty title={error.message} /> : <Skeleton tiles />;
  const change = async (next: Partial<AllocationSettings>) => {
    try {
      await api('POST', '/api/allocation', next);
      toast('Saved');
    } catch (failure) {
      toast((failure as Failure).message, { bad: true });
    }
    await rules.reload();
  };
  const again = async (id: string) => {
    setTrying(id);
    try {
      const { ok } = await api<{ ok: boolean }>('POST', `/api/gateway/${id}/again`, {});
      toast(ok ? 'It went through' : 'It failed again. It is still here.', { bad: !ok });
    } catch (failure) {
      toast((failure as Failure).message, { bad: true });
    }
    await reload();
    setTrying('');
  };
  return (
    <>
      <PageHead title="Gateway" note="Last 24 hours" />
      <div className="body pad tiles">
        <section className="tile">
          <div><h2>Seven channels, one door</h2><p className="muted">Whatever a student uses, it comes through here and lands on one timeline.</p></div>
          <div className="flush">
            <table className="table">
              <thead><tr><th scope="col">Channel</th><th scope="col" className="opt-3">Connection</th><th scope="col" className="num">In</th><th scope="col" className="num">Out</th><th scope="col" className="num opt">Last used</th></tr></thead>
              <tbody>
                {data.channels.map((c) => (
                  <tr key={c.channel}>
                    <td><span className="row" style={{ gap: 12 }}><ChannelIcon channel={c.channel} size={18} /><span><b>{CHANNEL_NAME[c.channel]}</b><span className="tiny folded"><Connection c={c} /></span></span></span></td>
                    <td className="opt-3"><Connection c={c} /></td>
                    <td className="num">{c.in24h}</td>
                    <td className="num">{c.out24h}</td>
                    <td className="num opt" title={c.medianMs === null ? undefined : `Handled in ${c.medianMs < 10 ? c.medianMs.toFixed(1) : Math.round(c.medianMs)} ms`}>{c.lastAt ? ago(c.lastAt) : 'Not used yet'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
        <div className="halves">
          <section className="tile" style={{ gap: 16 }}>
            <div><h2>Who gets a new lead</h2><p className="muted">The counsellor with the most room, after these rules.</p></div>
            {rules.data && (
              <>
                <Switch checked={rules.data.matchProgramme} onChange={(on) => void change({ matchProgramme: on })}>Give leads to someone who handles the programme</Switch>
                <Switch checked={rules.data.matchLanguage} onChange={(on) => void change({ matchLanguage: on })}>Prefer someone who speaks the student's language</Switch>
                <Switch checked={rules.data.autoReassign} onChange={(on) => void change({ autoReassign: on })}>Pass a lead on if nobody calls in time</Switch>
                <div className="row wrap" style={{ gap: 24 }}>
                  <Minutes label="First call within" value={rules.data.firstContactMinutes} onSave={(n) => void change({ firstContactMinutes: n })} />
                  <Minutes label="Replies within" value={rules.data.replyMinutes} onSave={(n) => void change({ replyMinutes: n })} />
                </div>
              </>
            )}
          </section>
          <section className="tile">
            <h2>Did not go through</h2>
            {data.failures.length === 0 ? <p className="muted">Nothing in the last 7 days. Anything that fails waits here, encrypted.</p> : (
              <ul className="list">
                {data.failures.map((f) => (
                  <li key={f.id}>
                    <ChannelIcon channel={f.channel} size={18} />
                    <span className="grow"><b>{f.direction === 'in' ? 'Coming in' : 'Going out'}</b>, {ago(f.at)}<br /><span className="tiny">{f.reason}</span></span>
                    <button className="btn small" disabled={trying !== ''} onClick={() => void again(f.id)}>Try again</button>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      </div>
    </>
  );
}

function Connection({ c }: { c: ChannelHealth }) {
  if (c.mode === 'off') return <span className="chip">Not connected</span>;
  if (c.mode === 'built-in') return <>Built in</>;
  return <span title={c.mode === 'simulated' ? 'Real message formats and signatures, answered by a stand-in for this provider' : undefined}>{c.provider}{c.mode === 'simulated' && ', simulated'}</span>;
}

function Minutes({ label, value, onSave }: { label: string; value: number; onSave(n: number): void }) {
  const leave = (box: HTMLInputElement) => {
    const n = Math.round(Number(box.value));
    if (n >= 1 && n <= 1440 && n !== value) onSave(n);
    else box.value = String(value);
  };
  return (
    <label className="field"><span>{label}</span>
      <span className="row"><input key={value} className="input" type="number" min={1} max={1440} style={{ width: 80 }} defaultValue={value} onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()} onBlur={(e) => leave(e.target)} /> minutes</span>
    </label>
  );
}
