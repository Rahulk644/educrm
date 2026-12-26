import { useState } from 'react';
import { IconPhone } from '@tabler/icons-react';
import type { MaskedContact, StudentDetail } from '../../core/types.ts';
import type { Failure } from '../api.ts';
import { api, useData } from '../api.ts';
import { useApp } from '../app-state.ts';
import { Dialog, Masked, ago, date, firstName, officeHour, when } from '../ui.tsx';

type Options = { programmes: string[]; sources: string[]; languages: string[]; counsellors: { id: string; name: string }[] };

export function Facts({ student, onCall, onChange }: { student: StudentDetail; onCall(contactId?: string): void; onChange(): void }) {
  const { me, toast } = useApp();
  const { data: options } = useData<Options>('/api/options');
  const [stopping, setStopping] = useState(false);
  const first = firstName(student.name);

  const save = async (change: object) => {
    try {
      await api('PATCH', `/api/students/${student.id}`, change);
      onChange();
    } catch (error) {
      toast((error as Failure).message, { bad: true });
    }
  };
  const act = async (path: string, body: object, done: string) => {
    try {
      await api('POST', `/api/students/${student.id}${path}`, body);
      toast(done);
      onChange();
    } catch (error) {
      toast((error as Failure).message, { bad: true });
    }
  };

  const picks: [string, number][] = [['Today, 5 pm', officeHour(0, 17)], ['Tomorrow, 11 am', officeHour(1, 11)], ['In 3 days', officeHour(3, 11)], ['In a week', officeHour(7, 11)]];
  return (
    <aside className="side" aria-label={`About ${student.name}`}>
      <section>
        {student.contacts.map((c) => <Contact key={c.id} contact={c} blocked={student.consent === 'withdrawn'} onCall={() => onCall(c.id)} />)}
        <p className="tiny">Numbers stay hidden from everyone. Calls and messages go through the office line.</p>
      </section>

      <section>
        <h3>Next step</h3>
        <select
          className="input" aria-label="Follow up" value={student.followUpAt ? 'set' : ''}
          onChange={(e) => void save(e.target.value === '' ? { followUpAt: null, followUpNote: null } : { followUpAt: Number(e.target.value) })}
        >
          <option value="">No follow-up</option>
          {student.followUpAt && <option value="set">{when(student.followUpAt)}</option>}
          {picks.filter(([, at]) => at > Date.now()).map(([label, at]) => <option key={label} value={at}>{label}</option>)}
        </select>
        {student.followUpAt && (
          <input key={student.followUpNote} className="input" aria-label="What to do" placeholder="What to do" defaultValue={student.followUpNote ?? ''}
            onBlur={(e) => e.target.value !== (student.followUpNote ?? '') && void save({ followUpNote: e.target.value })} />
        )}
      </section>

      <dl className="facts">
        <dt>Programme</dt>
        <dd>
          <select className="input bare" aria-label="Programme" value={student.programme ?? ''} onChange={(e) => void save({ programme: e.target.value || null })}>
            <option value="">Not said yet</option>
            {options?.programmes.map((p) => <option key={p}>{p}</option>)}
          </select>
        </dd>
        <dt>Language</dt>
        <dd>
          <select className="input bare" aria-label="Language" value={student.language ?? ''} onChange={(e) => void save({ language: e.target.value || null })}>
            <option value="">Not said yet</option>
            {options?.languages.map((l) => <option key={l}>{l}</option>)}
          </select>
        </dd>
        <dt>City</dt>
        <dd><input key={student.city} className="input bare" aria-label="City" placeholder="Not said yet" defaultValue={student.city ?? ''} onBlur={(e) => e.target.value !== (student.city ?? '') && void save({ city: e.target.value })} /></dd>
        <dt>Came from</dt><dd>{student.source}, {date(student.createdAt)}</dd>
        <dt>Counsellor</dt>
        <dd>
          {me.role === 'counsellor' ? student.owner?.name : (
            <select className="input bare" aria-label="Counsellor" value={student.owner?.id ?? ''} onChange={(e) => void act('/assign', { userId: e.target.value }, 'Student moved')}>
              {!student.owner && <option value="">Nobody yet</option>}
              {options?.counsellors.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              {student.owner && !options?.counsellors.some((c) => c.id === student.owner?.id) && <option value={student.owner.id}>{student.owner.name}</option>}
            </select>
          )}
        </dd>
      </dl>

      <section>
        <h3>Permission</h3>
        <p className="small">
          {student.consent === 'given' ? 'Agreed to be contacted' : student.consent === 'notice' ? 'Contacted us first. Privacy notice sent' : 'Asked us to stop'}
          {student.consentAt && <span className="muted">, {date(student.consentAt)}</span>}
        </p>
        {student.minor && !student.guardianConsent && (
          <div className="row wrap"><span className="chip soon">Under 18</span><button className="btn small" onClick={() => void act('/consent', { action: 'guardian' }, 'Parent permission recorded')}>Parent has agreed</button></div>
        )}
        {student.minor && student.guardianConsent && <p className="small">Under 18, parent has agreed</p>}
        {student.eraseAfter && <p className="small">Will be erased on {date(student.eraseAfter)}, {new Date(student.eraseAfter).getFullYear()}</p>}
        {student.consent !== 'withdrawn' && <div><button className="btn quiet small" style={{ marginLeft: -9 }} onClick={() => setStopping(true)}>{first} asked us to stop</button></div>}
      </section>

      {me.role !== 'counsellor' && <SeenBy id={student.id} />}

      {stopping && (
        <Dialog className="" label="Stop contacting" onClose={() => setStopping(false)}>
          <div className="ask">
            <h1>Stop contacting {student.name}?</h1>
            <p className="muted">Nobody can call or write to them again. Only managers can open the record, and it is erased after one year.</p>
            <div className="row" style={{ justifyContent: 'flex-end' }}>
              <button className="btn" onClick={() => setStopping(false)} autoFocus>Cancel</button>
              <button className="btn danger" onClick={() => { setStopping(false); void act('/consent', { action: 'withdraw' }, `We will not contact ${first} again`); }}>Stop contacting</button>
            </div>
          </div>
        </Dialog>
      )}
    </aside>
  );
}

function Contact({ contact, blocked, onCall }: { contact: MaskedContact; blocked: boolean; onCall(): void }) {
  return (
    <div className="contact">
      <div className="grow"><span className="label">{contact.label}</span><Masked value={contact.masked} /></div>
      {contact.kind === 'phone' && !blocked && (
        <button className="icon-btn" aria-label={`Call ${contact.label.toLowerCase()}`} title="Call through the office line" onClick={onCall}><IconPhone size={17} /></button>
      )}
    </div>
  );
}

function SeenBy({ id }: { id: string }) {
  const { data } = useData<{ who: string; device: string; at: number; times: number }[]>(`/api/students/${id}/seen-by`);
  if (!data?.length) return null;
  return (
    <section>
      <h3>Opened by</h3>
      <ul className="small" style={{ display: 'grid', gap: 6 }}>
        {data.slice(0, 6).map((s) => <li key={`${s.who}${s.device}`}>{s.who}<br /><span className="muted">{s.device}, {ago(s.at)}</span></li>)}
      </ul>
    </section>
  );
}
