import { useEffect, useState } from 'react';
import { IconArrowLeft, IconInfoCircle, IconPhone, IconVideo, IconX } from '@tabler/icons-react';
import type { Stage, StudentDetail } from '../../core/types.ts';
import { STAGES, STAGE_NAME } from '../../core/types.ts';
import type { Failure } from '../api.ts';
import { api, useData } from '../api.ts';
import { useApp } from '../app-state.ts';
import { Avatar, Empty, Masked, Pick, Skeleton, StageRing, cx, firstName } from '../ui.tsx';
import { About } from './About.tsx';
import { CallDock, openCall } from './CallDock.tsx';
import { Composer } from './Composer.tsx';
import { WhyLost } from './WhyLost.tsx';
import { NextStep } from './NextStep.tsx';
import { Timeline } from './Timeline.tsx';

/** One student: who they are, what to do next, everything said so far, and the reply. */
export function StudentView({ id, onClose, closing }: { id: string; onClose(): void; closing: 'back' | 'x' }) {
  const { me, toast, startVideo, focus } = useApp();
  const { data: student, error, reload } = useData<StudentDetail>(`/api/students/${id}`, (s) => s.type === 'student' && s.id === id);
  const [aboutOpen, setAboutOpen] = useState(false);
  const [losing, setLosing] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    setAboutOpen(false);
    focus(id);
  }, [id, focus]);

  if (!student) return error ? <Empty title={error.message}><button className="btn" onClick={onClose}>Go back</button></Empty> : <Skeleton />;

  const run = async (work: () => Promise<unknown>) => {
    if (busy) return;
    setBusy(true);
    try {
      await work();
      await reload();
    } catch (failure) {
      toast((failure as Failure).message, { bad: true });
    }
    setBusy(false);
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
    <article className={cx('record', aboutOpen && 'open-about')} aria-label={student.name}>
      <header className="record-head">
        {closing === 'back' && <button className="icon-btn back" aria-label="Back to the list" onClick={onClose}><IconArrowLeft size={20} /></button>}
        <Avatar name={student.name} size="big" />
        <div className="who-is">
          <h1 className="clip">{student.name}</h1>
          <p className="facts-line"><span>{student.programme ?? 'Programme not said yet'}</span>{student.phone && <Masked value={student.phone} />}{student.city && <span>{student.city}</span>}</p>
        </div>
        <span className="stage-pick">
          <Pick label="Stage" value={student.stage} icon={<StageRing stage={student.stage} />} onChange={(to) => (to === 'lost' ? setLosing(true) : move(to as Stage))}>
            {STAGES.map((s) => <option key={s} value={s}>{STAGE_NAME[s]}</option>)}
          </Pick>
        </span>
        <button className="btn video-btn" aria-label="Video" title="Video call" disabled={blocked || busy} onClick={video}><IconVideo size={16} aria-hidden /><span>Video</span></button>
        <button className="btn primary" disabled={blocked || onLine || busy} onClick={() => dial()}><IconPhone size={16} aria-hidden /><span className="word">Call</span></button>
        <button className="icon-btn about-btn" aria-pressed={aboutOpen} aria-label="Details" title="Details" onClick={() => setAboutOpen(!aboutOpen)}><IconInfoCircle size={20} /></button>
        {closing === 'x' && <button className="icon-btn" aria-label="Close" title="Close" onClick={onClose}><IconX size={20} /></button>}
      </header>
      <NextStep student={student} onChange={() => void reload()} onMet={() => void run(() => api('POST', `/api/students/${id}/met`, {}))} />
      <div className="record-main">
        <div className="talk">
          <Timeline student={student} onCall={dial} />
          {call && <CallDock key={call.id} student={student} call={call} onDone={() => void reload()} onLost={() => setLosing(true)} />}
          {!onLine && <Composer student={student} onSent={() => void reload()} />}
        </div>
        <About student={student} onCall={dial} onChange={() => void reload()} />
      </div>
      {losing && <WhyLost name={student.name} onClose={() => setLosing(false)} onPick={(reason) => { setLosing(false); move('lost', reason); }} />}
    </article>
  );
}
