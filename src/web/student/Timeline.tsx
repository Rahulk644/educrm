import { useEffect, useRef } from 'react';
import { IconNote } from '@tabler/icons-react';
import type { Channel, MaskedContact, Stage, StudentDetail, TimelineEvent } from '../../core/types.ts';
import { CHANNELS, CHANNEL_NAME, STAGE_NAME } from '../../core/types.ts';
import { ChannelStop, Masked, Pick, clock, cx, day, dayKey, firstName, length } from '../ui.tsx';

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
  if (e.kind === 'visit') return e.status === 'waiting' ? `${them} is at reception` : `${them} visited`;
  if (e.kind === 'form') return e.channel === 'walkin' ? 'Added at the desk' : `${them} filled the website form`;
  if (e.kind === 'note') return `Note by ${us}`;
  return e.direction === 'in' ? them : us;
}

/** Two messages in a row from the same side on the same channel share one heading. */
const follows = (e: TimelineEvent, before?: TimelineEvent) =>
  before !== undefined && e.kind === 'message' && before.kind === 'message' && before.channel === e.channel && before.direction === e.direction && before.by?.id === e.by?.id && dayKey(before.at) === dayKey(e.at) && e.at - before.at < 600_000;

/** One quiet list in place of a button for every channel. */
export function ChannelPick({ events, value, onChange }: { events: TimelineEvent[]; value: Channel | 'note' | null; onChange(to: Channel | 'note' | null): void }) {
  const notes = events.filter((e) => e.kind === 'note').length;
  const used = CHANNELS.map((c) => [c, events.filter((e) => e.channel === c).length] as const).filter(([, n]) => n > 0);
  if (used.length + (notes ? 1 : 0) < 2) return null;
  return (
    <Pick label="Show one channel" className={cx('small', !value && 'bare')} on={value !== null} value={value ?? ''} onChange={(to) => onChange((to || null) as Channel | 'note' | null)}>
      <option value="">All channels</option>
      {used.map(([c, n]) => <option key={c} value={c}>{CHANNEL_NAME[c]}, {n}</option>)}
      {notes > 0 && <option value="note">Notes, {notes}</option>}
    </Pick>
  );
}

export function Timeline({ student, only, onCall }: { student: StudentDetail; only: Channel | 'note' | null; onCall(contactId?: string): void }) {
  const shown = student.events.filter((e) => !only || (only === 'note' ? e.kind === 'note' : e.channel === only));

  // Open at the newest event, and stay there when something new arrives or the reply box grows.
  const lastId = student.events.at(-1)?.id;
  const spine = useRef<HTMLDivElement>(null);
  const atEnd = useRef(true);
  const toEnd = () => void spine.current?.scrollTo({ top: 1e7 });
  useEffect(toEnd, [student.id, lastId, only]);
  useEffect(() => {
    const watcher = new ResizeObserver(() => atEnd.current && toEnd());
    watcher.observe(spine.current!);
    return () => watcher.disconnect();
  }, []);

  return (
    <div
      className="spine" tabIndex={0} role="region" aria-label="Timeline" ref={spine}
      onScroll={(e) => { const el = e.currentTarget; atEnd.current = el.scrollHeight - el.scrollTop - el.clientHeight < 48; }}
    >
      <ol>
        {shown.map((e, i) => [
          dayKey(e.at) !== (shown[i - 1] ? dayKey(shown[i - 1]!.at) : '') && <li key={`d${e.at}`} className="day">{day(e.at)}</li>,
          <Entry key={e.id} e={e} same={follows(e, shown[i - 1])} student={student} onCall={onCall} />,
        ])}
      </ol>
    </div>
  );
}

function Entry({ e, same, student, onCall }: { e: TimelineEvent; same: boolean; student: StudentDetail; onCall(contactId?: string): void }) {
  const time = <time dateTime={new Date(e.at).toISOString()}>{clock(e.at)}</time>;
  if (e.kind === 'stage' || e.kind === 'assigned' || e.kind === 'consent') {
    return (
      <li className="ev minor" title={clock(e.at)}>
        {e.kind === 'stage' && <>Moved to <b>{STAGE_NAME[e.meta.to as Stage]}</b>{e.meta.reason ? `. ${e.meta.reason}` : ''}</>}
        {e.kind === 'assigned' && <>Given to <b>{e.meta.to}</b>. {e.meta.reason}</>}
        {e.kind === 'consent' && <><b>Asked us to stop.</b> {e.meta.reason}</>}
      </li>
    );
  }
  const bad = e.status === 'failed' || e.status === 'retrying';
  const status = e.direction === 'out' && e.kind === 'message' && STATUS[e.status ?? ''];
  return (
    <li className={cx('ev', e.kind === 'note' ? 'note' : e.direction, same && 'same')} title={same ? clock(e.at) : undefined}>
      {!same && (e.channel ? <ChannelStop channel={e.channel} title={CHANNEL_NAME[e.channel]} /> : <span className="disc"><IconNote size={16} stroke={1.9} aria-hidden /></span>)}
      {!same && (
        <div className="who">
          <b className="clip">{headline(e, student.name)}</b>
          <span className="via">{e.kind === 'message' && e.channel && <>{CHANNEL_NAME[e.channel]}{e.meta.auto ? ', automatic' : ''}, </>}{time}</span>
          {e.meta.outcome && <span className="chip">{e.meta.outcome}</span>}
        </div>
      )}
      {e.meta.subject && <div className="subject">{e.meta.subject}</div>}
      {e.text && (
        <div className="line">
          <div className="said"><Said text={e.text} contacts={student.contacts} onCall={onCall} /></div>
          {status && <span className={cx('status', bad && 'bad')}>{status}{e.meta.error ? `. ${e.meta.error}` : ''}</span>}
        </div>
      )}
    </li>
  );
}
