import { useEffect, useState } from 'react';
import type { QueueItem } from '../../core/types.ts';
import { useData } from '../api.ts';
import { StudentView } from '../student/StudentView.tsx';
import { ChannelIcon, Empty, Skeleton, clock, plural, span, useNow } from '../ui.tsx';

/** Why this student is on the list, in the fewest words. */
export function reasonOf(item: QueueItem, now: number): { text: string; tone: '' | 'late' | 'soon' } {
  const waited = span(now - item.since);
  if (item.reason === 'desk') return { text: `At reception, ${waited}`, tone: item.overdue ? 'late' : 'soon' };
  if (item.reason === 'reply') return { text: `Waiting ${waited}`, tone: item.due! < now ? 'late' : 'soon' };
  if (item.reason === 'first') return item.due! < now ? { text: `New, ${span(now - item.due!)} late`, tone: 'late' } : { text: `New, call by ${clock(item.due!)}`, tone: 'soon' };
  if (item.reason === 'followup') return item.due! < now ? { text: `Follow up, ${span(now - item.due!)} late`, tone: 'late' } : { text: `Follow up at ${clock(item.due!)}`, tone: '' };
  return { text: `Quiet for ${waited}`, tone: '' };
}

export function MyDay() {
  const { data: queue, error } = useData<QueueItem[]>('/api/queue', (s) => s.type === 'student' || s.type === 'queue');
  const [chosen, setChosen] = useState<string | null>(null);
  const now = useNow();
  const wide = matchMedia('(min-width: 821px)').matches;

  // On a big screen the first student opens by itself. On a phone the list comes first.
  useEffect(() => {
    if (wide && !chosen && queue?.length) setChosen(queue[0]!.student.id);
  }, [queue, chosen, wide]);

  if (!queue) return error ? <Empty title={error.message} /> : <Skeleton rows={9} />;
  if (!queue.length && !chosen) return <Empty title="Nobody is waiting"><p>New leads and replies show up here the moment they arrive.</p></Empty>;

  const due = queue.filter((item) => item.reason !== 'quiet');
  const late = queue.filter((item) => item.due !== null && item.due < now && item.reason !== 'desk').length;
  return (
    <div className={chosen ? 'split reading' : 'split'}>
      <div className="queue">
        <div className="queue-head">
          <h2>{due.length ? `${plural(due.length, 'student')} to answer` : 'Nobody is waiting'}</h2>
          {late > 0 && <span className="small strong" style={{ color: 'var(--late)' }}>{late} late</span>}
        </div>
        <ul>
          {queue.map((item) => {
            const { student } = item;
            const why = reasonOf(item, now);
            const icon = item.reason === 'followup' ? student.lastChannel : student.lastTextChannel ?? student.lastChannel;
            return (
              <li key={student.id}>
                <button className="q" aria-current={student.id === chosen || undefined} onClick={() => setChosen(student.id)}>
                  <span className="name clip">{student.name}</span>
                  <span className={`why ${why.tone}`}>{why.text}</span>
                  <span className="said">
                    {icon && <ChannelIcon channel={icon} size={14} />}
                    <span className="clip">{item.reason === 'followup' && student.followUpNote ? student.followUpNote : student.lastText ?? `${student.programme ?? 'New enquiry'}, ${student.city ?? student.source}`}</span>
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      </div>
      <div className="record-slot">{chosen && <StudentView id={chosen} onClose={() => setChosen(null)} />}</div>
    </div>
  );
}
