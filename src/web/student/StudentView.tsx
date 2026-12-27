import { useEffect, useState } from 'react';
import { IconArrowLeft, IconPhone, IconVideo, IconX } from '@tabler/icons-react';
import type { Channel, Stage, StudentDetail } from '../../core/types.ts';
import { STAGES, STAGE_NAME } from '../../core/types.ts';
import type { Failure } from '../api.ts';
import { api, useData } from '../api.ts';
import { useApp } from '../app-state.ts';
import { Empty, Masked, Pick, Skeleton, StageRing, cx, firstName } from '../ui.tsx';
import { About } from './About.tsx';
import { CallDock, openCall } from './CallDock.tsx';
import { Composer } from './Composer.tsx';
import { WhyLost } from './WhyLost.tsx';
import { NextStep } from './NextStep.tsx';
import { ChannelPick, Timeline } from './Timeline.tsx';

/** One student: who they are, what to do next, everything said so far, and the reply. */
export function StudentView({ id, onClose, closing }: { id: string; onClose(): void; closing: 'back' | 'x' }) {
  const { me, toast, startVideo, focus } = useApp();
  const { data: student, error, reload } = useData<StudentDetail>(`/api/students/${id}`, (s) => s.type === 'student' && s.id === id);
  const [aboutOpen, setAboutOpen] = useState(false);
  const [only, setOnly] = useState<Channel | 'note' | null>(null);
  const [losing, setLosing] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    setAboutOpen(false);
    setOnly(null);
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
  const dial = (contactId?: string) => {
    setAboutOpen(false); // the call shows in the conversation
    void run(() => api('POST', `/api/students/${id}/call`, { contactId }));
  };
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
        <div className="who-is">
          <div className="title">
            <h1 className="clip">{student.name}</h1>
            <Pick label="Stage" className="bare small" value={student.stage} icon={<StageRing stage={student.stage} />} onChange={(to) => (to === 'lost' ? setLosing(true) : move(to as Stage))}>
              {STAGES.map((s) => <option key={s} value={s}>{STAGE_NAME[s]}</option>)}
            </Pick>
          </div>
          <p className="facts-line"><span>{student.programme ?? 'Programme not said yet'}</span>{student.phone && <Masked value={student.phone} />}{student.city && <span>{student.city}</span>}</p>
        </div>
        <button className="icon-btn" aria-label="Video call" title="Video call" disabled={blocked || busy} onClick={video}><IconVideo size={20} stroke={1.8} /></button>
        <button className="btn primary" disabled={blocked || onLine || busy} onClick={() => dial()}><IconPhone size={16} aria-hidden />Call</button>
        {closing === 'x' && <button className="icon-btn" aria-label="Close" title="Close" onClick={onClose}><IconX size={20} /></button>}
      </header>
      <NextStep student={student} onCall={call !== undefined} onChange={() => void reload()} onMet={() => void run(() => api('POST', `/api/students/${id}/met`, {}))} />
      <div className="record-main">
        <div className="views">
          <div className="tabs" role="tablist" aria-label="Show">
            <button role="tab" aria-selected={!aboutOpen} onClick={() => setAboutOpen(false)}>Conversation</button>
            <button role="tab" aria-selected={aboutOpen} onClick={() => setAboutOpen(true)}>Details</button>
          </div>
          <ChannelPick events={student.events} value={only} onChange={setOnly} />
        </div>
        <div className="talk">
          <Timeline student={student} only={only} onCall={dial} />
          {/* One thing at a time: the call and how it went, then the reply box. An unsent reply is kept. */}
          {call ? <CallDock key={call.id} student={student} call={call} onDone={() => void reload()} onLost={() => setLosing(true)} /> : <Composer student={student} onSent={() => void reload()} />}
        </div>
        <About student={student} onCall={dial} onChange={() => void reload()} />
      </div>
      {losing && <WhyLost name={student.name} onClose={() => setLosing(false)} onPick={(reason) => { setLosing(false); move('lost', reason); }} />}
    </article>
  );
}
