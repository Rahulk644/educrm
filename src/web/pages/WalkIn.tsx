import { useState } from 'react';
import type { Failure } from '../api.ts';
import { api, useData } from '../api.ts';
import { firstName } from '../ui.tsx';

type Options = { programmes: string[]; languages: string[] };
type Done = { id: string; isNew: boolean; token: number | null; owner: string | null };
const blank = { name: '', phone: '', programme: '', language: '', purpose: '', under18: false, consent: false };

export function WalkIn() {
  const { data: options } = useData<Options>('/api/options');
  const [form, setForm] = useState(blank);
  const [here, setHere] = useState(true);
  const [done, setDone] = useState<(Done & { name: string }) | null>(null);
  const [problem, setProblem] = useState('');
  const [busy, setBusy] = useState(false);
  const set = (key: keyof typeof blank) => (e: { target: { value: string } }) => setForm({ ...form, [key]: e.target.value });

  if (done) {
    return (
      <div className="body pad" style={{ display: 'grid', placeItems: 'center' }}>
        <div style={{ display: 'grid', gap: 14, textAlign: 'center', maxWidth: 420, padding: '24px 0' }}>
          {done.token && <><span className="muted">Token</span><span style={{ fontSize: 96, fontWeight: 720, lineHeight: 0.9, color: 'var(--blue-ink)' }}>{done.token}</span></>}
          <h1 style={{ fontSize: 24 }}>{done.token ? `Thank you, ${firstName(done.name)}. Please take a seat.` : `${done.name} is added.`}</h1>
          <p className="muted" style={{ fontSize: 16 }}>{done.owner ? `${firstName(done.owner)} has been told${done.token ? ' and will come to meet you' : ''}.` : 'The next free counsellor will be told.'}</p>
          <div className="row" style={{ justifyContent: 'center' }}><button className="btn primary big" onClick={() => { setDone(null); setForm(blank); }}>Next visitor</button></div>
        </div>
      </div>
    );
  }
  return (
    <div className="body pad">
      <form
        style={{ width: 'min(480px, 100%)', margin: '8px auto 32px', display: 'grid', gap: 16 }}
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          setProblem('');
          try {
            setDone({ ...(await api<Done>('POST', '/api/students', { ...form, here })), name: form.name });
          } catch (failure) {
            setProblem((failure as Failure).message);
          }
          setBusy(false);
        }}
      >
        <div className="tabs" role="tablist" aria-label="Where is the student">
          <button type="button" role="tab" aria-selected={here} onClick={() => setHere(true)}>They are here now</button>
          <button type="button" role="tab" aria-selected={!here} onClick={() => setHere(false)}>Met at a fair or elsewhere</button>
        </div>
        <label className="field"><span>Student's name</span><input className="input" autoComplete="off" value={form.name} onChange={set('name')} required /></label>
        <label className="field"><span>Mobile number <span className="hint">10 digits. Hidden as soon as it is saved</span></span><input className="input" inputMode="tel" autoComplete="off" value={form.phone} onChange={set('phone')} required /></label>
        <div className="row" style={{ alignItems: 'start' }}>
          <label className="field grow"><span>Programme</span><select className="input" value={form.programme} onChange={set('programme')}><option value="">Not sure yet</option>{options?.programmes.map((p) => <option key={p}>{p}</option>)}</select></label>
          <label className="field grow"><span>Language</span><select className="input" value={form.language} onChange={set('language')}><option value="">Any</option>{options?.languages.map((l) => <option key={l}>{l}</option>)}</select></label>
        </div>
        <label className="field"><span>What do they want to know? <span className="hint">Optional</span></span><input className="input" autoComplete="off" value={form.purpose} onChange={set('purpose')} /></label>
        <label className="check"><input type="checkbox" checked={form.under18} onChange={(e) => setForm({ ...form, under18: e.target.checked })} /><span>Under 18</span></label>
        <label className="check"><input type="checkbox" checked={form.consent} onChange={(e) => setForm({ ...form, consent: e.target.checked })} /><span>They agree that we may contact them about admission. They can ask us to stop at any time.</span></label>
        {problem && <p className="problem" role="alert">{problem}</p>}
        <div><button className="btn primary big" disabled={busy}>{here ? 'Give a token' : 'Add student'}</button></div>
      </form>
    </div>
  );
}
