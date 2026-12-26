import { useState } from 'react';
import type { Stage, StudentRow } from '../../core/types.ts';
import { LOST_REASONS, STAGE_NAME } from '../../core/types.ts';
import type { Failure } from '../api.ts';
import { api, useData } from '../api.ts';
import { useApp } from '../app-state.ts';
import { Dialog, Empty, Skeleton, firstName, span } from '../ui.tsx';

type Column = { stage: Stage; count: number; students: StudentRow[] };
type Options = { programmes: string[]; counsellors: { id: string; name: string }[] };

export function Pipeline() {
  const { me, open, toast } = useApp();
  const [programme, setProgramme] = useState('');
  const [owner, setOwner] = useState('');
  const { data: options } = useData<Options>('/api/options');
  const query = new URLSearchParams({ ...(programme && { programme }), ...(owner && { owner }) }).toString();
  const { data: columns, error, reload } = useData<Column[]>(`/api/pipeline${query && `?${query}`}`, (s) => s.type === 'student');
  const [dragged, setDragged] = useState<StudentRow | null>(null);
  const [over, setOver] = useState<Stage | null>(null);
  const [losing, setLosing] = useState<StudentRow | null>(null);

  const move = async (student: StudentRow, stage: Stage, reason?: string) => {
    if (student.stage === stage) return;
    if (stage === 'lost' && !reason) return setLosing(student);
    try {
      await api('POST', `/api/students/${student.id}/stage`, { stage, reason });
      toast(`${firstName(student.name)} moved to ${STAGE_NAME[stage]}`);
    } catch (failure) {
      toast((failure as Failure).message, { bad: true });
    }
    await reload();
  };

  return (
    <>
      <div className="toolbar">
        <select className="input" aria-label="Programme" value={programme} onChange={(e) => setProgramme(e.target.value)}>
          <option value="">Every programme</option>{options?.programmes.map((p) => <option key={p}>{p}</option>)}
        </select>
        {me.role !== 'counsellor' && (
          <select className="input" aria-label="Counsellor" value={owner} onChange={(e) => setOwner(e.target.value)}>
            <option value="">Every counsellor</option>{options?.counsellors.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        )}
        <span className="muted small hide-phone" style={{ marginLeft: 'auto' }}>Drag a student to change stage</span>
      </div>
      {!columns ? (error ? <Empty title={error.message} /> : <Skeleton />) : (
        <div className="board body">
          {columns.map((col) => (
            <section
              key={col.stage} className={over === col.stage ? 'col over' : 'col'} aria-label={STAGE_NAME[col.stage]}
              onDragOver={(e) => { e.preventDefault(); setOver(col.stage); }}
              onDragLeave={() => setOver(null)}
              onDrop={() => { setOver(null); if (dragged) void move(dragged, col.stage); }}
            >
              <div className="col-head"><h2>{STAGE_NAME[col.stage]}</h2><span className="muted small">{col.count}</span></div>
              <div className="col-list">
                {col.students.map((s) => (
                  <button key={s.id} className={dragged?.id === s.id ? 'card drag' : 'card'} draggable onDragStart={() => setDragged(s)} onDragEnd={() => setDragged(null)} onClick={() => open(s.id)}>
                    <span className="strong clip">{s.name}</span>
                    <span className="row small muted" style={{ gap: 6 }}>
                      <span className="clip grow">{s.programme ?? 'Programme not said'}</span>
                      {me.role !== 'counsellor' && s.owner && <span className="tiny" style={{ flex: 'none' }}>{firstName(s.owner.name)}</span>}
                    </span>
                    <span className="small">
                      {s.waitingSince ? <span className="chip soon" style={{ height: 20 }}>Waiting {span(Date.now() - s.waitingSince)}</span> : <span className="tiny">{span(Date.now() - s.stageAt)} here</span>}
                    </span>
                  </button>
                ))}
                {col.count > col.students.length && <p className="tiny" style={{ padding: '4px 6px' }}>and {col.count - col.students.length} more in Students</p>}
              </div>
            </section>
          ))}
        </div>
      )}
      {losing && (
        <Dialog className="" label="Mark as lost" onClose={() => setLosing(null)}>
          <div className="ask">
            <h1>Why did we lose {firstName(losing.name)}?</h1>
            <div style={{ display: 'grid', gap: 6 }}>
              {LOST_REASONS.map((reason) => <button key={reason} className="btn" style={{ justifyContent: 'flex-start' }} onClick={() => { setLosing(null); void move(losing, 'lost', reason); }}>{reason}</button>)}
            </div>
            <button className="btn quiet" onClick={() => setLosing(null)}>Cancel</button>
          </div>
        </Dialog>
      )}
    </>
  );
}
