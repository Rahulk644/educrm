import { useState } from 'react';
import { IconPhoneOff } from '@tabler/icons-react';
import type { StudentDetail, TimelineEvent } from '../../core/types.ts';
import type { Failure } from '../api.ts';
import { api } from '../api.ts';
import { useApp } from '../app-state.ts';
import { transport } from '../transport.ts';
import { Pick, firstName, followUpTimes, length, useSeconds, whenIn } from '../ui.tsx';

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
  const now = useSeconds();
  const [connectedAt, setConnectedAt] = useState<number | null>(null);
  const [note, setNote] = useState('');
  const [followUp, setFollowUp] = useState('');
  const [problem, setProblem] = useState('');
  const [busy, setBusy] = useState(false);

  if (call.status === 'connected' && connectedAt === null) setConnectedAt(Date.now());

  if (!ENDED.includes(call.status ?? '')) {
    const live = call.status === 'connected';
    return (
      <div className="dock" role="status">
        <div className="row">
          <span className="pulse" />
          <span className="grow">
            <b className="num">{live ? `Connected to ${whom}, ${length(Math.max(0, (now - (connectedAt ?? now)) / 1000))}` : `Ringing ${whom}`}</b>
            {!live && <span className="muted"> Pick up your desk phone. They see the office number.</span>}
          </span>
          {me.demo && <button className="btn danger small" onClick={() => void transport().office(`/sim/hang-up/${call.id}`, { method: 'POST' })}><IconPhoneOff size={16} aria-hidden />Hang up</button>}
        </div>
      </div>
    );
  }

  const answered = call.status === 'completed';
  const finish = async (outcome: string, first?: () => Promise<unknown>) => {
    if (busy) return;
    setBusy(true);
    setProblem('');
    try {
      await first?.();
      await api('POST', `/api/students/${student.id}/calls/${call.id}/outcome`, { outcome, note, ...(followUp ? { followUpAt: Number(followUp) } : {}) });
      if (outcome === 'Not interested') onLost();
      onDone();
    } catch (failure) {
      setProblem((failure as Failure).message);
      setBusy(false);
    }
  };
  const tellThem = () => api('POST', `/api/students/${student.id}/messages`, { channel: 'whatsapp', templateId: 'missed_you' });
  return (
    <div className="dock over">
      <div className="row wrap">
        <b className="grow">{answered ? `How did it go with ${first}?` : `${first} did not pick up`}</b>
        <Pick label="Follow up" className="small" value={followUp} onChange={setFollowUp}>
          <option value="">{student.followUpAt ? `Keep ${whenIn(student.followUpAt)}` : 'No follow-up'}</option>
          {followUpTimes().map(([label, at]) => <option key={label} value={at}>{label}</option>)}
        </Pick>
      </div>
      {answered && <input className="input" placeholder="Note, if any" aria-label="Note about the call" autoComplete="off" value={note} onChange={(e) => setNote(e.target.value)} />}
      <div className="row wrap">
        {answered
          ? ['Interested', 'Thinking', 'Call back', 'Not interested'].map((outcome) => <button key={outcome} className="btn" disabled={busy} onClick={() => void finish(outcome)}>{outcome}</button>)
          : <><button className="btn primary" disabled={busy} onClick={() => void finish('No answer', tellThem)}>Save and send “Tried to call”</button><button className="btn" disabled={busy} onClick={() => void finish('No answer')}>Only save</button></>}
      </div>
      {problem && <p className="problem" role="alert">{problem}</p>}
    </div>
  );
}
