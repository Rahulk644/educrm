import { useState } from 'react';
import { IconArrowsExchange, IconClock } from '@tabler/icons-react';
import type { Stage, StudentRow } from '../../core/types.ts';
import { STAGES, STAGE_NAME } from '../../core/types.ts';
import type { Failure } from '../api.ts';
import { api, useData } from '../api.ts';
import { useApp, useFilters } from '../app-state.ts';
import { WhyLost } from '../student/WhyLost.tsx';
import { Empty, PageHead, Pick, Skeleton, StageRing, cx, firstName, plural, span, useNow } from '../ui.tsx';

type Column = { stage: Stage; count: number; students: StudentRow[] };
type Options = { programmes: string[]; counsellors: { id: string; name: string }[] };
const FINISHED: Stage[] = ['enrolled', 'lost'];

export function Pipeline() {
  const { me, open, toast } = useApp();
  const [{ programme, owner }, set] = useFilters(['programme', 'owner'] as const);
  const { data: options } = useData<Options>('/api/options');
  const query = new URLSearchParams({ ...(programme && { programme }), ...(owner && { owner }) }).toString();
  const { data: columns, error, reload } = useData<Column[]>(`/api/pipeline${query && `?${query}`}`, (s) => s.type === 'student');
  const [dragged, setDragged] = useState<StudentRow | null>(null);
  const [over, setOver] = useState<Stage | null>(null);
  const [losing, setLosing] = useState<StudentRow | null>(null);
  const [wide, setWide] = useState<Stage[]>([]);
  const now = useNow();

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
  const dropOn = (stage: Stage) => ({
    onDragOver: (e: React.DragEvent) => { e.preventDefault(); setOver(stage); },
    onDragLeave: () => setOver(null),
    onDrop: () => { setOver(null); if (dragged) void move(dragged, stage); },
  });
  const active = columns?.filter((c) => !FINISHED.includes(c.stage)).reduce((sum, c) => sum + c.count, 0);

  return (
    <>
      <PageHead title="Pipeline" note={active === undefined ? '' : `${plural(active, 'student')} in progress`}>
        <Pick label="Programme" value={programme} on={Boolean(programme)} onChange={(value) => set({ programme: value })}>
          <option value="">Every programme</option>{options?.programmes.map((p) => <option key={p}>{p}</option>)}
        </Pick>
        {me.role !== 'counsellor' && (
          <Pick label="Counsellor" value={owner} on={Boolean(owner)} onChange={(value) => set({ owner: value })}>
            <option value="">Every counsellor</option>{options?.counsellors.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </Pick>
        )}
      </PageHead>
      {!columns ? (error ? <Empty title={error.message} /> : <Skeleton />) : (
        <div className="board">
          {columns.map((col) => FINISHED.includes(col.stage) && !wide.includes(col.stage) ? (
            <section key={col.stage} className={cx('col shut', over === col.stage && 'over')} aria-label={STAGE_NAME[col.stage]} {...dropOn(col.stage)}>
              <button title={`Show ${STAGE_NAME[col.stage].toLowerCase()} students`} onClick={() => setWide([...wide, col.stage])}><StageRing stage={col.stage} />{STAGE_NAME[col.stage]}<span className="n">{col.count}</span></button>
            </section>
          ) : (
            <section key={col.stage} className={cx('col', over === col.stage && 'over')} aria-label={STAGE_NAME[col.stage]} {...dropOn(col.stage)}>
              <h2 className="col-head" style={{ fontSize: 14, lineHeight: '20px' }}><StageRing stage={col.stage} />{STAGE_NAME[col.stage]}<span className="n">{col.count}</span></h2>
              <div className="col-list">
                {col.students.map((s) => (
                  <div key={s.id} className={cx('card', dragged?.id === s.id && 'drag')} draggable onDragStart={(e) => { e.dataTransfer.setData('text/plain', ''); setDragged(s); }} onDragEnd={() => setDragged(null)}>
                    <button onClick={() => open(s.id)}>
                      <span className="name"><span className="clip">{s.name}</span>{me.role !== 'counsellor' && s.owner && <span className="tiny" title={`With ${s.owner.name}`}><span aria-hidden>{s.owner.name.split(' ').map((part) => part[0]).join('')}</span><span className="sr">With {s.owner.name}</span></span>}</span>
                      <span className="foot">
                        <span className="clip">{s.programme ?? 'Not said yet'}</span>
                        {s.waitingSince
                          ? <span className={cx('row', now - s.waitingSince > me.replyMinutes * 60_000 && 'late')} title="Waiting for a reply"><IconClock size={12} stroke={2.2} aria-hidden /><span className="sr">Waiting </span>{span(now - s.waitingSince)}</span>
                          : <span title="In this stage">{span(now - s.stageAt)}</span>}
                      </span>
                    </button>
                    <span className="move" title="Move to another stage">
                      <IconArrowsExchange size={16} aria-hidden />
                      <select aria-label={`Move ${s.name} to`} value={s.stage} onChange={(e) => void move(s, e.target.value as Stage)}>{STAGES.map((stage) => <option key={stage} value={stage}>{STAGE_NAME[stage]}</option>)}</select>
                    </span>
                  </div>
                ))}
                {col.count > col.students.length && <a className="btn quiet small" href={`#students?${new URLSearchParams({ stage: col.stage, ...(programme && { programme }), ...(owner && { owner }) })}`}>Show all {col.count}</a>}
                {col.count === 0 && <p className="tiny" style={{ padding: '4px 4px 12px' }}>Nobody here</p>}
              </div>
            </section>
          ))}
        </div>
      )}
      {losing && <WhyLost name={losing.name} onClose={() => setLosing(null)} onPick={(reason) => { setLosing(null); void move(losing, 'lost', reason); }} />}
    </>
  );
}
