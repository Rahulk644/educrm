import { useEffect, useState } from 'react';
import type { QueueItem } from '../../core/types.ts';
import { useApp } from '../app-state.ts';
import { StudentView } from '../student/StudentView.tsx';
import { ChannelIcon, Empty, Skeleton, clock, cx, span, useNow } from '../ui.tsx';

/** Why this student is on the list, in the fewest words. */
export function reasonOf(item: QueueItem, now: number): { text: string; late: boolean } {
  const late = item.due !== null && item.due < now;
  if (item.reason === 'desk') return { late, text: `At reception, ${span(now - item.since)}` };
  if (item.reason === 'reply') return { late, text: `Waiting ${span(now - item.since)}` };
  if (item.reason === 'first') return { late, text: late ? `New lead, call is ${span(now - item.due!)} late` : `New lead, call by ${clock(item.due!)}` };
  if (item.reason === 'followup') return { late, text: late ? `Follow-up, ${span(now - item.due!)} late` : `Follow up at ${clock(item.due!)}` };
  return { late, text: `Quiet for ${span(now - item.since)}` };
}

/** The same in two parts for a narrow list: what it is, and the time that matters. */
function briefOf(item: QueueItem, now: number): { what: string; time: string } {
  if (item.reason === 'desk') return { what: 'At reception', time: span(now - item.since) };
  if (item.reason === 'first') return { what: 'New lead', time: item.due! < now ? `${span(now - item.due!)} late` : `by ${clock(item.due!)}` };
  if (item.reason === 'followup') return { what: 'Follow-up', time: item.due! < now ? `${span(now - item.due!)} late` : `at ${clock(item.due!)}` };
  return { what: '', time: span(now - item.since) };
}

/** Someone standing at reception, or anyone kept waiting past their time. The menu counts the same people. */
export const isUrgent = (item: QueueItem, now: number) => item.reason === 'desk' || reasonOf(item, now).late;

const GROUPS: [string, (item: QueueItem, now: number) => boolean][] = [
  ['Do first', isUrgent],
  ['Up next', (item, now) => item.reason !== 'quiet' && !isUrgent(item, now)],
  ['Gone quiet', (item) => item.reason === 'quiet'],
];

export function MyDay({ title }: { title: string }) {
  const { me, queue: { data: queue, error } } = useApp();
  const [chosen, setChosen] = useState<string | null>(null);
  const now = useNow();

  // On a big screen the first student opens by itself. On a phone the list comes first.
  useEffect(() => {
    if (!chosen && queue?.length && matchMedia('(min-width: 821px)').matches) setChosen(queue[0]!.student.id);
  }, [queue, chosen]);

  if (!queue) return error ? <Empty title={error.message} /> : <Skeleton rows={9} />;
  if (!queue.length && !chosen) return <Empty title="Nobody is waiting"><p>New leads and replies show up here the moment they arrive.</p></Empty>;

  return (
    <div className={cx('split', chosen && 'reading')}>
      <div className="queue">
        <header className="queue-head"><h1>{title}</h1></header>
        {GROUPS.map(([name, belongs]) => {
          const items = queue.filter((item) => belongs(item, now));
          return items.length > 0 && (
            <section key={name} aria-label={name}>
              <h2 className="queue-group tiny"><span className="strong">{name}</span>{items.length}</h2>
              <ul>
                {items.map((item) => {
                  const { student } = item;
                  const why = reasonOf(item, now);
                  const { what, time } = briefOf(item, now);
                  const said = item.reason === 'followup' && student.followUpNote ? student.followUpNote : student.lastText ?? student.programme ?? student.source;
                  const channel = item.reason === 'desk' ? 'walkin' : student.lastTextChannel ?? student.lastChannel;
                  return (
                    <li key={student.id}>
                      <button className="q" aria-current={student.id === chosen || undefined} onClick={() => setChosen(student.id)}>
                        <span className="via">{channel && <ChannelIcon channel={channel} />}</span>
                        <span className="name clip">{student.name}</span>
                        <span className={cx('time', why.late && 'late')} title={why.text}><span aria-hidden>{time}</span><span className="sr">{why.text}</span></span>
                        <span className="said clip">{[me.role === 'lead' && student.owner?.name.split(' ')[0], what, said].filter(Boolean).join(' · ')}</span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            </section>
          );
        })}
      </div>
      <div className="record-slot">{chosen && <StudentView id={chosen} onClose={() => setChosen(null)} closing="back" />}</div>
    </div>
  );
}
