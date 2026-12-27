import { useState } from 'react';
import { IconPhone } from '@tabler/icons-react';
import type { MaskedContact, StudentDetail } from '../../core/types.ts';
import type { Failure } from '../api.ts';
import { api, useData } from '../api.ts';
import { useApp } from '../app-state.ts';
import { Dialog, Masked, Pick, ago, date, firstName } from '../ui.tsx';
import { FollowUp } from './NextStep.tsx';

type Options = { programmes: string[]; sources: string[]; languages: string[]; counsellors: { id: string; name: string }[] };

/** What we know about the student. Values that can change look like text until you reach for them. */
export function About({ student, onCall, onChange }: { student: StudentDetail; onCall(contactId?: string): void; onChange(): void }) {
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
  const choice = (label: string, value: string | null, list: string[] | undefined, change: (value: string | null) => object) => (
    <Pick label={label} value={value ?? ''} onChange={(to) => void save(change(to || null))}>
      <option value="">Not said yet</option>
      {value && !list?.includes(value) && <option>{value}</option>}
      {list?.map((item) => <option key={item}>{item}</option>)}
    </Pick>
  );

  return (
    <aside className="about" aria-label={`About ${student.name}`}>
      <section>
        <h3>Contact</h3>
        <div className="contacts">{student.contacts.map((c) => <Contact key={c.id} contact={c} blocked={student.consent === 'withdrawn'} onCall={() => onCall(c.id)} />)}</div>
        <p className="tiny">Nobody sees the full number.</p>
      </section>

      <section>
        <h3>About</h3>
        <dl className="facts">
          <dt>Programme</dt><dd>{choice('Programme', student.programme, options?.programmes, (programme) => ({ programme }))}</dd>
          <dt>Language</dt><dd>{choice('Language', student.language, options?.languages, (language) => ({ language }))}</dd>
          <dt>City</dt>
          <dd>
            <input
              key={student.city} className="plain-in" aria-label="City" placeholder="Not said yet" autoComplete="off" defaultValue={student.city ?? ''}
              onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()} onBlur={(e) => e.target.value !== (student.city ?? '') && void save({ city: e.target.value })}
            />
          </dd>
          {student.consent !== 'withdrawn' && <><dt>Follow up</dt><dd><FollowUp at={student.followUpAt} onPick={(change) => void save(change)} /></dd></>}
          <dt>Came from</dt><dd>{student.source}, {date(student.createdAt)}</dd>
          <dt>Counsellor</dt>
          <dd>
            {me.role === 'counsellor' ? student.owner?.name : (
              <Pick label="Counsellor" value={student.owner?.id ?? ''} onChange={(userId) => void act('/assign', { userId }, 'Student moved')}>
                {!student.owner && <option value="">Nobody yet</option>}
                {options?.counsellors.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                {student.owner && !options?.counsellors.some((c) => c.id === student.owner?.id) && <option value={student.owner.id}>{student.owner.name}</option>}
              </Pick>
            )}
          </dd>
        </dl>
      </section>

      <section>
        <h3>Permission</h3>
        <p>
          {student.consent === 'given' ? 'Agreed to be contacted' : student.consent === 'notice' ? 'Wrote to us first. Privacy notice sent' : 'Asked us to stop'}
          {student.consentAt && <span className="muted">, {date(student.consentAt)}</span>}
        </p>
        {student.minor && !student.guardianConsent && (
          <>
            <div className="row wrap"><span className="chip soon">Under 18</span><span>Parent has not agreed yet</span></div>
            <div><button className="btn small" onClick={() => void act('/consent', { action: 'guardian' }, "Parent's permission recorded")}>Record parent's permission</button></div>
          </>
        )}
        {student.minor && student.guardianConsent && <p>Under 18, parent has agreed</p>}
        {student.eraseAfter && <p>Will be erased on {date(student.eraseAfter)}, {new Date(student.eraseAfter).getFullYear()}</p>}
        {student.consent !== 'withdrawn' && <div><button className="btn quiet small" style={{ marginLeft: -10 }} onClick={() => setStopping(true)}>Stop contacting {first}</button></div>}
      </section>

      {me.role !== 'counsellor' && <SeenBy id={student.id} />}

      {stopping && (
        <Dialog label="Stop contacting" onClose={() => setStopping(false)}>
          <div className="ask">
            <h1>Stop contacting {student.name}?</h1>
            <p className="muted">Nobody can call or write to them again. Only managers can open the record, and it is erased after one year.</p>
            <div className="row end">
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
      <div className="grow"><Masked value={contact.masked} /><span className="tiny">{contact.label}</span></div>
      {contact.kind === 'phone' && !blocked && (
        <button className="icon-btn" aria-label={`Call ${contact.label.toLowerCase()}`} title="Call through the office line" onClick={onCall}><IconPhone size={18} /></button>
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
      <ul className="stack" style={{ gap: 6 }}>
        {data.slice(0, 6).map((s) => <li key={`${s.who}${s.device}`}>{s.who}<br /><span className="tiny">{s.device}, {ago(s.at)}</span></li>)}
      </ul>
    </section>
  );
}
