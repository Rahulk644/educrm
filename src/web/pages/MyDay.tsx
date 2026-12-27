import { useEffect, useState } from 'react';
import type { QueueItem } from '../../core/types.ts';
import { useApp } from '../app-state.ts';
import { StudentView } from '../student/StudentView.tsx';
import { Avatar, Empty, Skeleton, clock, cx, span, useNow } from '../ui.tsx';

/** Why this student is on the list, in the fewest words. */
export function reasonOf(item: QueueItem, now: number): { text: string; late: boolean } {
  const late = item.due !== null && item.due < now;
  if (item.reason === 'desk') return { late, text: `At reception, ${span(now - item.since)}` };
  if (item.reason === 'reply') return { late, text: `Waiting ${span(now - item.since)}` };
  if (item.reason === 'first') return { late, text: late ? `New lead, call is ${span(now - item.due!)} late` : `New lead, call by ${clock(item.due!)}` };
  if (item.reason === 'followup') return { late, text: late ? `Follow-up, ${span(now - item.due!)} late` : `Follow up at ${clock(item.due!)}` };
  return { late, text: `Quiet for ${span(now - item.since)}` };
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
                  return (
                    <li key={student.id}>
                      <button className="q" aria-current={student.id === chosen || undefined} onClick={() => setChosen(student.id)}>
                        <Avatar name={student.name} size="mid" channel={item.reason === 'desk' ? 'walkin' : student.lastTextChannel ?? student.lastChannel} />
                        <span>
                          <span className="name clip">{student.name}</span>
                          <span className={cx('why clip', why.late && 'late')}>{why.text}{me.role === 'lead' && student.owner ? `, with ${student.owner.name.split(' ')[0]}` : ''}</span>
                          <span className="said clip">{item.reason === 'followup' && student.followUpNote ? student.followUpNote : student.lastText ?? `${student.programme ?? 'New enquiry'}, ${student.city ?? student.source}`}</span>
                        </span>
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
