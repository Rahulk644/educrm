import { useEffect, useMemo, useRef, useState } from 'react';
import type { Channel, MaskedContact, StudentDetail, TimelineEvent } from '../../core/types.ts';
import { CHANNELS, CHANNEL_NAME, STAGE_NAME } from '../../core/types.ts';
import type { Stage } from '../../core/types.ts';
import { ChannelIcon, Masked, clock, day, dayKey, firstName, length } from '../ui.tsx';

const TOKEN = /\{\{(con_[a-z0-9]+)\}\}/;

/** Text with any contact inside shown masked, and callable. */
function Said({ text, contacts, onCall }: { text: string; contacts: MaskedContact[]; onCall(contactId: string): void }) {
  return text.split(TOKEN).map((part, i) => {
    if (i % 2 === 0) return part;
    const contact = contacts.find((c) => c.id === part);
    if (!contact) return '•••••';
    return contact.kind === 'phone'
      ? <Masked key={i} value={contact.masked} onClick={() => onCall(contact.id)} title="Call through the office line" />
      : <Masked key={i} value={contact.masked} />;
  });
}

const STATUS: Record<string, string> = {
  sending: 'Sending', sent: 'Sent', delivered: 'Delivered', read: 'Read', retrying: 'Not sent yet, trying again', failed: 'Not sent',
};

function headline(e: TimelineEvent, student: string): string {
  const them = firstName(student);
  const us = e.by ? firstName(e.by.name) : 'EduCRM';
  const { seconds } = e.meta;
  if (e.kind === 'call') {
    const caller = e.direction === 'in' ? them : us;
    if (e.status === 'ringing') return `${caller} is calling`;
    if (e.status === 'connected') return `${caller} is on a call`;
    if (e.status === 'completed') return `${caller} called${seconds ? `, ${length(seconds)}` : ''}`;
    return `${caller} called, ${e.direction === 'in' ? 'missed' : e.status === 'busy' ? 'line busy' : 'no answer'}`;
  }
  if (e.kind === 'video') {
    if (e.status === 'completed') return `Video call${seconds ? `, ${length(seconds)}` : ''}`;
    if (e.status === 'live') return 'Video call now';
    if (e.status === 'invited') return `${us} sent a video link`;
    return 'Video call, not joined';
  }
  if (e.kind === 'visit') return e.status === 'waiting' ? `${them} is at reception, token ${e.meta.token}` : `${them} visited`;
  if (e.kind === 'form') return e.channel === 'walkin' ? 'Added at the desk' : `${them} filled the website form`;
  if (e.kind === 'note') return `Note by ${us}`;
  return e.direction === 'in' ? them : us;
}

export function Timeline({ student, onCall, onMet }: { student: StudentDetail; onCall(contactId?: string): void; onMet(): void }) {
  const [only, setOnly] = useState<Channel | 'note' | null>(null);
  const { events } = student;

  const counts = useMemo(() => {
    const found = new Map<Channel, number>();
    for (const e of events) if (e.channel) found.set(e.channel, (found.get(e.channel) ?? 0) + 1);
    return found;
  }, [events]);
  const shown = events.filter((e) => !only || (only === 'note' ? e.kind === 'note' : e.channel === only));

  // Open at the newest event, and stay there when something new arrives or the reply box grows.
  const lastId = events.at(-1)?.id;
  const spine = useRef<HTMLDivElement>(null);
  const atEnd = useRef(true);
  const toEnd = () => void spine.current?.scrollTo({ top: 1e7 });
  useEffect(toEnd, [student.id, lastId, only]);
  useEffect(() => {
    const watcher = new ResizeObserver(() => atEnd.current && toEnd());
    watcher.observe(spine.current!);
    return () => watcher.disconnect();
  }, []);

  let previousDay = '';
  let previous: TimelineEvent | undefined;
  return (
    <>
      <div className="filters" role="group" aria-label="Show one channel">
        <button aria-pressed={!only} onClick={() => setOnly(null)}>Everything</button>
        {CHANNELS.filter((c) => counts.has(c)).map((c) => (
          <button key={c} aria-pressed={only === c} onClick={() => setOnly(only === c ? null : c)} title={CHANNEL_NAME[c]}>
            <ChannelIcon channel={c} /> {CHANNEL_NAME[c]} {counts.get(c)}
          </button>
        ))}
        {events.some((e) => e.kind === 'note') && <button aria-pressed={only === 'note'} onClick={() => setOnly(only === 'note' ? null : 'note')}>Notes</button>}
      </div>
      <div
        className="spine" tabIndex={0} role="region" aria-label="Timeline" ref={spine}
        onScroll={(e) => { const el = e.currentTarget; atEnd.current = el.scrollHeight - el.scrollTop - el.clientHeight < 48; }}
      >
        <ol>
          {shown.map((e) => {
            const newDay = dayKey(e.at) !== previousDay;
            previousDay = dayKey(e.at);
            const same = !newDay && previous !== undefined && e.kind === 'message' && previous.kind === 'message' && previous.channel === e.channel && previous.direction === e.direction && e.at - previous.at < 600_000;
            previous = e;
            return [
              newDay && <li key={`d${e.at}`} className="day">{day(e.at)}</li>,
              <Entry key={e.id} e={e} same={same} student={student} onCall={onCall} onMet={onMet} />,
            ];
          })}
        </ol>
      </div>
    </>
  );
}

function Entry({ e, same, student, onCall, onMet }: { e: TimelineEvent; same: boolean; student: StudentDetail; onCall(contactId?: string): void; onMet(): void }) {
  const waiting = e.direction === 'in' && student.waitingSince !== null && e.at >= student.waitingSince;
  if (e.kind === 'stage' || e.kind === 'assigned' || e.kind === 'consent') {
    return (
      <li className="ev minor">
        <span className="node" />
        {e.kind === 'stage' && <>Moved to <b>{STAGE_NAME[e.meta.to as Stage]}</b>{e.meta.reason ? `. ${e.meta.reason}` : ''}</>}
        {e.kind === 'assigned' && <>Given to <b>{e.meta.to}</b>. {e.meta.reason}</>}
        {e.kind === 'consent' && <><b>Asked us to stop.</b> {e.meta.reason}</>}
      </li>
    );
  }
  const side = e.kind === 'note' ? 'note' : e.direction === 'out' ? 'out' : 'in';
  const colour = { '--c': e.channel ? `var(--${e.channel})` : 'var(--soon)' } as React.CSSProperties;
  return (
    <li className={`ev ${side} ${same ? 'same' : ''}`} style={colour}>
      <span className="node" title={e.channel ? CHANNEL_NAME[e.channel] : 'Note'}>
        {e.channel ? <ChannelIcon channel={e.channel} size={15} /> : <span className="strong" aria-hidden>N</span>}
      </span>
      {!same && (
        <div className="who">
          <b>{headline(e, student.name)}</b>
          {e.kind === 'message' && e.channel && <span className="muted">{CHANNEL_NAME[e.channel]}</span>}
          {e.meta.outcome && <span className="chip" style={{ height: 20 }}>{e.meta.outcome}</span>}
          <time dateTime={new Date(e.at).toISOString()}>{clock(e.at)}</time>
          {e.kind === 'visit' && e.status === 'waiting' && <button className="btn small" onClick={onMet}>I have met them</button>}
        </div>
      )}
      {e.meta.subject && <div className="small strong">{e.meta.subject}</div>}
      {e.text && <div className={waiting ? 'said waiting' : 'said'}><Said text={e.text} contacts={student.contacts} onCall={onCall} /></div>}
      {e.direction === 'out' && e.kind === 'message' && (
        <div className={`status ${e.status === 'failed' || e.status === 'retrying' ? 'bad' : ''}`}>
          {STATUS[e.status ?? ''] ?? ''}{e.meta.auto ? ', automatic' : ''}{e.meta.error ? `. ${e.meta.error}` : ''}{same ? `, ${clock(e.at)}` : ''}
        </div>
      )}
    </li>
  );
}
