import { useEffect, useState } from 'react';
import { IconArrowLeft, IconInfoCircle, IconPhone, IconVideo, IconX } from '@tabler/icons-react';
import type { Stage, StudentDetail } from '../../core/types.ts';
import { LOST_REASONS, STAGES, STAGE_NAME } from '../../core/types.ts';
import type { Failure } from '../api.ts';
import { api, useData } from '../api.ts';
import { useApp } from '../app-state.ts';
import { Avatar, Dialog, Empty, Skeleton, StageTag, firstName } from '../ui.tsx';
import { CallDock, openCall } from './CallDock.tsx';
import { Composer } from './Composer.tsx';
import { Facts } from './Facts.tsx';
import { Timeline } from './Timeline.tsx';

export function StudentView({ id, onClose, closeIcon = 'back' }: { id: string; onClose?: () => void; closeIcon?: 'back' | 'x' }) {
  const { me, toast, startVideo, focus } = useApp();
  const { data: student, error, reload } = useData<StudentDetail>(`/api/students/${id}`, (s) => s.type === 'student' && s.id === id);
  const [factsOpen, setFactsOpen] = useState(false);
  const [losing, setLosing] = useState(false);
  useEffect(() => {
    setFactsOpen(false);
    focus(id);
  }, [id, focus]);

  if (!student) return error ? <Empty title={error.message}>{onClose && <button className="btn" onClick={onClose}>Go back</button>}</Empty> : <Skeleton />;

  const run = async (work: () => Promise<unknown>) => {
    try {
      await work();
      await reload();
    } catch (failure) {
      toast((failure as Failure).message, { bad: true });
    }
  };
  const call = openCall(student, me.id);
  const onLine = call !== undefined && ['ringing', 'connected'].includes(call.status ?? '');
  const dial = (contactId?: string) => void run(() => api('POST', `/api/students/${id}/call`, { contactId }));
  const video = () => void run(async () => {
    const { room, iceServers } = await api<{ room: string; iceServers: RTCIceServer[] }>('POST', `/api/students/${id}/video`, {});
    startVideo({ room, iceServers, name: firstName(student.name) });
  });
  const move = (stage: Stage, reason?: string) => void run(() => api('POST', `/api/students/${id}/stage`, { stage, reason }));
  const blocked = student.consent === 'withdrawn';

  return (
    <article className="record" aria-label={student.name}>
      <header className="record-head">
        {onClose && closeIcon === 'back' && <button className="icon-btn only-phone" aria-label="Back to the list" onClick={onClose}><IconArrowLeft size={20} /></button>}
        <Avatar name={student.name} big />
        <div className="grow" style={{ flexBasis: 130 }}>
          <h1 className="clip">{student.name}</h1>
          <p className="muted clip">{[student.programme ?? 'Programme not said yet', student.city].filter(Boolean).join(', ')}</p>
        </div>
        <label className="row hide-phone">
          <StageTag stage={student.stage} bare />
          <select className="input" style={{ width: 138, height: 32 }} aria-label="Stage" value={student.stage} onChange={(e) => (e.target.value === 'lost' ? setLosing(true) : move(e.target.value as Stage))}>
            {STAGES.map((s) => <option key={s} value={s}>{STAGE_NAME[s]}</option>)}
          </select>
        </label>
        <button className="btn" aria-label="Call" disabled={blocked || onLine} onClick={() => dial()}><IconPhone size={16} /><span>Call</span></button>
        <button className="btn" aria-label="Video" disabled={blocked} onClick={video}><IconVideo size={16} /><span>Video</span></button>
        <button className="icon-btn facts-toggle" aria-pressed={factsOpen} aria-label={factsOpen ? 'Show timeline' : 'Show details'} onClick={() => setFactsOpen(!factsOpen)}><IconInfoCircle size={20} color={factsOpen ? 'var(--blue-ink)' : undefined} /></button>
        {onClose && closeIcon === 'x' && <button className="icon-btn" aria-label="Close" onClick={onClose}><IconX size={18} /></button>}
      </header>
      <div className={factsOpen ? 'record-main facts-open' : 'record-main'}>
        <div className="talk">
          <Timeline student={student} onCall={dial} onMet={() => void run(() => api('POST', `/api/students/${id}/met`, {}))} />
          {call ? <CallDock key={call.id} student={student} call={call} onDone={() => void reload()} onLost={() => setLosing(true)} /> : null}
          {!onLine && <Composer student={student} onSent={() => void reload()} />}
        </div>
        <Facts student={student} onCall={dial} onChange={() => void reload()} />
      </div>
      {losing && (
        <Dialog className="" label="Mark as lost" onClose={() => setLosing(false)}>
          <div className="ask">
            <h1>Why did we lose {firstName(student.name)}?</h1>
            <div style={{ display: 'grid', gap: 6 }}>
              {LOST_REASONS.map((reason) => <button key={reason} className="btn" style={{ justifyContent: 'flex-start' }} onClick={() => { setLosing(false); move('lost', reason); }}>{reason}</button>)}
            </div>
            <button className="btn quiet" onClick={() => setLosing(false)}>Keep {firstName(student.name)} open</button>
          </div>
        </Dialog>
      )}
    </article>
  );
}
