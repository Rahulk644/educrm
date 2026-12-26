import { useState } from 'react';
import type { StudentDetail, TimelineEvent } from '../../core/types.ts';
import { api } from '../api.ts';
import { useApp } from '../app-state.ts';
import { transport } from '../transport.ts';
import { firstName, length, officeHour, useNow } from '../ui.tsx';

const ENDED = ['completed', 'no-answer', 'busy', 'failed'];

/** Finds this person's call that is still on, or has ended and still needs an outcome. */
export function openCall(student: StudentDetail, meId: string) {
  const last = student.events.findLast((e) => e.kind === 'call' && e.by?.id === meId);
  if (!last || Date.now() - last.at > 2 * 3_600_000) return undefined;
  return ENDED.includes(last.status ?? '') && last.meta.outcome ? undefined : last;
}

export function CallDock({ student, call, onDone, onLost }: { student: StudentDetail; call: TimelineEvent; onDone(): void; onLost(): void }) {
  const { me } = useApp();
  const first = firstName(student.name);
  const contact = student.contacts.find((c) => c.id === call.meta.contact);
  const whom = contact && !contact.primary ? `${first}'s other number` : first;
  const now = useNow(1000);
  const [connectedAt, setConnectedAt] = useState<number | null>(null);
  const [note, setNote] = useState('');
  const [followUp, setFollowUp] = useState('');

  if (call.status === 'connected' && connectedAt === null) setConnectedAt(Date.now());

  if (!ENDED.includes(call.status ?? '')) {
    const live = call.status === 'connected';
    return (
      <div className="dock" role="status">
        <div className="row">
          <span className="pulse" />
          <span className="grow">
            <b className="strong">{live ? `Connected to ${whom}, ${length(Math.max(0, (now - (connectedAt ?? now)) / 1000))}` : `Ringing ${whom}`}</b>
            <span className="muted"> {live ? '' : 'Pick up your desk phone. They see the office number.'}</span>
          </span>
          {me.demo && <button className="btn danger small" onClick={() => void transport().office(`/sim/hang-up/${call.id}`, { method: 'POST' })}>Hang up</button>}
        </div>
      </div>
    );
  }

  const answered = call.status === 'completed';
  const picks: [string, number][] = [['Today 5 pm', officeHour(0, 17)], ['Tomorrow 11 am', officeHour(1, 11)], ['In 3 days', officeHour(3, 11)]];
  const finish = async (outcome: string) => {
    const at = picks.find(([label]) => label === followUp)?.[1];
    await api('POST', `/api/students/${student.id}/calls/${call.id}/outcome`, { outcome, note, ...(at ? { followUpAt: at } : {}) });
    if (outcome === 'Not interested') onLost();
    onDone();
  };
  return (
    <div className="dock over">
      <div className="row wrap">
        <b className="strong grow">{answered ? `How did it go with ${first}?` : `${first} did not pick up`}</b>
        {(answered ? ['Interested', 'Thinking', 'Call back', 'Not interested'] : ['No answer']).map((outcome) => (
          <button key={outcome} className={outcome === 'Interested' || outcome === 'No answer' ? 'btn primary small' : 'btn small'} onClick={() => void finish(outcome)}>{outcome === 'No answer' ? 'Log it' : outcome}</button>
        ))}
        {!answered && (
          <button className="btn small" onClick={async () => { await api('POST', `/api/students/${student.id}/messages`, { channel: 'whatsapp', templateId: 'missed_you' }).catch(() => undefined); await finish('No answer'); }}>
            Log it and send "Tried to call"
          </button>
        )}
      </div>
      <div className="row wrap">
        {answered && <input className="input grow" style={{ minWidth: 180 }} placeholder="Note, if any" aria-label="Note about the call" value={note} onChange={(e) => setNote(e.target.value)} />}
        <select className="input" style={{ width: 170 }} aria-label="Follow up" value={followUp} onChange={(e) => setFollowUp(e.target.value)}>
          <option value="">No follow-up</option>
          {picks.filter(([, at]) => at > Date.now()).map(([label]) => <option key={label}>{label}</option>)}
        </select>
      </div>
    </div>
  );
}
