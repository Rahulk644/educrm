import { useEffect, useRef, useState } from 'react';
import { IconPhone, IconPhoneOff, IconSend, IconX } from '@tabler/icons-react';
import type { PhoneState } from '../../core/demo/simulator.ts';
import { CHANNEL_NAME } from '../../core/types.ts';
import { readEvents } from '../api.ts';
import { Chat, Linked } from '../../student/Chat.tsx';
import { VideoJoin } from '../../student/VideoJoin.tsx';
import { transport } from '../transport.ts';
import { ChannelStop, clock, firstName, length, useSeconds } from '../ui.tsx';

const APPS = ['whatsapp', 'sms', 'email', 'webchat'] as const;
type App = (typeof APPS)[number];
const post = (path: string, body: object = {}) => transport().office(path, { method: 'POST', body: JSON.stringify(body) });

/** The other end of the line, for demos. What is typed here reaches EduCRM as a real provider webhook. */
export function Phone({ studentId, onClose }: { studentId: string; onClose(): void }) {
  const [phone, setPhone] = useState<PhoneState | null>(null);
  const [app, setApp] = useState<App>('whatsapp');
  const [text, setText] = useState('');
  const [videoToken, setVideoToken] = useState<string | null>(null);
  const thread = useRef<HTMLDivElement>(null);
  const now = useSeconds();

  useEffect(() => {
    const stop = new AbortController();
    setPhone(null);
    setVideoToken(null);
    void transport().office(`/sim/stream/${studentId}`, { signal: stop.signal }).then((r) => (r.ok ? readEvents(r, (data) => setPhone(JSON.parse(data) as PhoneState)) : undefined)).catch(() => undefined);
    return () => stop.abort();
  }, [studentId]);

  const messages = app === 'webchat' ? [] : (phone?.threads[app] ?? []);
  useEffect(() => void thread.current?.scrollTo({ top: 1e6 }), [messages.length, app, phone?.videoLink]);
  // A new message opens its own app, the way a notification would.
  const latest = phone && (['whatsapp', 'sms', 'email'] as const).map((t) => [t, phone.threads[t].at(-1)] as const).filter(([, m]) => m && !m.mine).sort((a, b) => b[1]!.at - a[1]!.at)[0];
  const seen = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (!latest) return;
    if (seen.current && seen.current !== latest[1]!.id) setApp(latest[0]);
    seen.current = latest[1]!.id;
  }, [latest?.[1]?.id]); // eslint-disable-line

  // The office ended the call before the student joined, so there is nothing left to join.
  useEffect(() => {
    if (phone && !phone.videoLink) setVideoToken(null);
  }, [phone]);

  const call = phone?.call;
  return (
    <aside className="phone" aria-label="Student's phone, demo">
      <div className="phone-top">
        <span className="grow"><b className="clip" style={{ display: 'block' }}>{phone ? `${firstName(phone.name)}'s phone` : 'Phone'}</b><span className="tiny">Demo. Write or call as the student</span></span>
        <button className="icon-btn" aria-label="Put the phone away" title="Put the phone away" onClick={onClose}><IconX size={18} /></button>
      </div>
      {videoToken ? <VideoJoin token={videoToken} onLeave={() => { setVideoToken(null); void post(`/sim/video/${studentId}/done`); }} />
        : call ? (
          <div className="ringing">
            <b>{call.incoming ? 'Calling the office' : 'Tamarind University'}</b>
            <span role="status">{call.state === 'connected' ? length((now - call.startedAt) / 1000) : call.incoming ? 'Ringing' : 'Incoming call'}</span>
            <div className="row" style={{ gap: 32, marginTop: 32 }}>
              <button className="round" aria-label="Hang up" title="Hang up" style={{ background: 'var(--late-solid)' }} onClick={() => void post(`/sim/call/${call.sid}/hang-up`)}><IconPhoneOff /></button>
              {call.state === 'ringing' && <button className="round" aria-label={call.incoming ? 'Office picks up' : 'Answer'} title={call.incoming ? 'Office picks up' : 'Answer'} style={{ background: 'var(--good-solid)' }} onClick={() => void post(`/sim/call/${call.sid}/answer`)}><IconPhone /></button>}
            </div>
            {call.incoming && call.state === 'ringing' && <span style={{ marginTop: 16 }}>Press green for the counsellor to pick up</span>}
          </div>
        ) : app === 'webchat' ? phone && <Chat key={studentId} prefill={{ name: phone.name, phone: phone.phone }} /> : (
          <>
            <div className="thread" ref={thread}>
              {messages.map((m) => <div key={m.id} className={m.mine ? 'msg mine' : 'msg'}>{m.subject && <b style={{ display: 'block' }}>{m.subject}</b>}<Linked text={m.text} /><time>{clock(m.at)}</time></div>)}
              {phone && !messages.length && <p className="tiny" style={{ margin: 'auto' }}>No messages here yet</p>}
              {phone?.videoLink && <button className="btn primary" onClick={() => setVideoToken(phone.videoLink!.split('/v/')[1]!)}>Open the video link</button>}
            </div>
            <form className="write" onSubmit={(e) => { e.preventDefault(); if (!text.trim()) return; void post(`/sim/phone/${studentId}/send`, { channel: app, text }); setText(''); }}>
              <input className="input" aria-label="Write as the student" placeholder="Write as the student" autoComplete="off" value={text} onChange={(e) => setText(e.target.value)} />
              <button className="btn primary" aria-label="Send" title="Send"><IconSend size={18} aria-hidden /></button>
            </form>
          </>
        )}
      {!videoToken && (
        <div className="apps">
          {APPS.map((a) => <button key={a} aria-pressed={app === a && !call} onClick={() => setApp(a)}><ChannelStop channel={a} />{a === 'webchat' ? 'Website' : CHANNEL_NAME[a]}</button>)}
          <button onClick={() => void post(`/sim/phone/${studentId}/ring`)} disabled={Boolean(call)} title="Call the office"><ChannelStop channel="call" />Call</button>
        </div>
      )}
    </aside>
  );
}
