import { useState } from 'react';
import type { Failure } from '../api.ts';
import { api, useData } from '../api.ts';
import { useApp } from '../app-state.ts';
import { PageHead, Pick, firstName } from '../ui.tsx';

type Options = { programmes: string[]; languages: string[] };
/** `canOpen` is false when the student went to a colleague: their record is no longer yours to read. */
type Done = { id: string; isNew: boolean; token: number | null; owner: string | null; canOpen: boolean };
const blank = { name: '', phone: '', programme: '', language: '', purpose: '', under18: false, consent: false };

export function WalkIn() {
  const { open } = useApp();
  const { data: options } = useData<Options>('/api/options');
  const [form, setForm] = useState(blank);
  const [here, setHere] = useState(true);
  const [done, setDone] = useState<(Done & { name: string }) | null>(null);
  const [problem, setProblem] = useState<Failure | null>(null);
  const [busy, setBusy] = useState(false);
  // What is wrong is said beside the field it is about.
  const wrong = (field: string) => problem?.code === field && <span className="problem" role="alert">{problem.message}</span>;
  const set = (key: keyof typeof blank) => (e: { target: { value: string } }) => setForm({ ...form, [key]: e.target.value });

  if (done) {
    return (
      <div className="body pad">
        <div className="token" role="status">
          {done.token && <><span className="muted">Token</span><span className="value">{done.token}</span></>}
          <h1 style={{ marginTop: 8 }}>{done.token ? `Thank you, ${firstName(done.name)}. Please take a seat.` : `${done.name} is added.`}</h1>
          <p className="muted">{done.owner ? `${firstName(done.owner)} has been told${done.token ? ' and will come to meet you' : ''}.` : 'The next free counsellor will be told.'}</p>
          <div className="row" style={{ marginTop: 16 }}>
            <button className="btn primary big" onClick={() => { setDone(null); setForm(blank); }}>{done.token ? 'Next visitor' : 'Add another'}</button>
            {done.canOpen && <button className="btn big" onClick={() => open(done.id)}>Open record</button>}
          </div>
        </div>
      </div>
    );
  }
  return (
    <>
      <PageHead title="Walk-ins" />
      <div className="body pad">
        <form
          className="form focused"
          onSubmit={async (e) => {
            e.preventDefault();
            setBusy(true);
            setProblem(null);
            try {
              setDone({ ...(await api<Done>('POST', '/api/students', { ...form, here })), name: form.name });
            } catch (failure) {
              setProblem(failure as Failure);
            }
            setBusy(false);
          }}
        >
          <div className="segment big" role="group" aria-label="Where is the student">
            <button type="button" aria-pressed={here} onClick={() => setHere(true)}>At reception now</button>
            <button type="button" aria-pressed={!here} onClick={() => setHere(false)}>Met somewhere else</button>
          </div>
          <label className="field"><span>Student's name</span><input className="input" autoComplete="off" value={form.name} onChange={set('name')} aria-invalid={problem?.code === 'name' || undefined} required />{wrong('name')}</label>
          <label className="field"><span>Mobile number <span className="hint">10 digits, hidden as soon as it is saved</span></span><input className="input" inputMode="tel" autoComplete="off" value={form.phone} onChange={set('phone')} aria-invalid={problem?.code === 'contact' || undefined} required />{wrong('contact')}</label>
          <div className="pair">
            <label className="field"><span>Programme</span><Pick label="Programme" className="wide" value={form.programme} onChange={(programme) => setForm({ ...form, programme })}><option value="">Not sure yet</option>{options?.programmes.map((p) => <option key={p}>{p}</option>)}</Pick></label>
            <label className="field"><span>Language</span><Pick label="Language" className="wide" value={form.language} onChange={(language) => setForm({ ...form, language })}><option value="">Any</option>{options?.languages.map((l) => <option key={l}>{l}</option>)}</Pick></label>
          </div>
          <label className="field"><span>What do they want to know? <span className="hint">Optional</span></span><input className="input" autoComplete="off" value={form.purpose} onChange={set('purpose')} /></label>
          <label className="check"><input type="checkbox" checked={form.under18} onChange={(e) => setForm({ ...form, under18: e.target.checked })} /><span>Under 18</span></label>
          <label className="check"><input type="checkbox" checked={form.consent} onChange={(e) => setForm({ ...form, consent: e.target.checked })} /><span>They agree that we may contact them about admission. They can ask us to stop at any time.</span></label>
          {wrong('consent') || (problem && !['name', 'contact'].includes(problem.code) && <p className="problem" role="alert">{problem.message}</p>)}
          <div><button className="btn primary big" disabled={busy}>{here ? 'Give a token' : 'Add student'}</button></div>
        </form>
      </div>
    </>
  );
}
