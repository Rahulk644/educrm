import { useEffect, useRef, useState } from 'react';
import { IconPhone, IconPhoneOff, IconX } from '@tabler/icons-react';
import type { PhoneState } from '../../core/demo/simulator.ts';
import { readEvents } from '../api.ts';
import { Chat, Linked } from '../../student/Chat.tsx';
import { VideoJoin } from '../../student/VideoJoin.tsx';
import { transport } from '../transport.ts';
import { ChannelIcon, clock, firstName, length, useNow } from '../ui.tsx';

type Tab = 'whatsapp' | 'sms' | 'email' | 'webchat';
const post = (path: string, body: object = {}) => transport().office(path, { method: 'POST', body: JSON.stringify(body) });

/** The other end of the line, for demos. What is typed here reaches EduCRM as a real provider webhook. */
export function Phone({ studentId, onClose }: { studentId: string; onClose(): void }) {
  const [phone, setPhone] = useState<PhoneState | null>(null);
  const [tab, setTab] = useState<Tab>('whatsapp');
  const [text, setText] = useState('');
  const [videoToken, setVideoToken] = useState<string | null>(null);
  const thread = useRef<HTMLDivElement>(null);
  const now = useNow(1000);

  useEffect(() => {
    const stop = new AbortController();
    setPhone(null);
    setVideoToken(null);
    void transport().office(`/sim/stream/${studentId}`, { signal: stop.signal }).then((r) => (r.ok ? readEvents(r, (data) => setPhone(JSON.parse(data) as PhoneState)) : undefined)).catch(() => undefined);
    return () => stop.abort();
  }, [studentId]);

  const messages = tab === 'webchat' ? [] : (phone?.threads[tab] ?? []);
  useEffect(() => void thread.current?.scrollTo({ top: 1e6 }), [messages.length, tab]);
  // A new message opens its own tab, the way a notification would.
  const latest = phone && (['whatsapp', 'sms', 'email'] as const).map((t) => [t, phone.threads[t].at(-1)] as const).filter(([, m]) => m && !m.mine).sort((a, b) => b[1]!.at - a[1]!.at)[0];
  const seen = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (!latest) return;
    if (seen.current && seen.current !== latest[1]!.id) setTab(latest[0]);
    seen.current = latest[1]!.id;
  }, [latest?.[1]?.id]); // eslint-disable-line

  const call = phone?.call;
  return (
    <aside className="phone" aria-label="Student's phone, demo">
      <div className="phone-top">
        <div className="row"><b className="strong grow clip">{phone ? `${firstName(phone.name)}'s phone` : 'Phone'}</b><span className="chip" style={{ height: 20 }}>Demo</span><button className="icon-btn" aria-label="Put the phone away" onClick={onClose} style={{ width: 26, height: 26 }}><IconX size={16} /></button></div>
        <div className="tabs" role="tablist" aria-label="App">
          {(['whatsapp', 'sms', 'email', 'webchat'] as const).map((t) => <button key={t} role="tab" aria-selected={tab === t} aria-label={t} onClick={() => setTab(t)} style={{ padding: '0 11px' }}><ChannelIcon channel={t} size={17} /></button>)}
          <button aria-label="Call the office" onClick={() => void post(`/sim/phone/${studentId}/ring`)} style={{ marginLeft: 'auto', padding: '0 11px' }}><IconPhone size={17} /></button>
        </div>
      </div>
      {videoToken ? <VideoJoin token={videoToken} onLeave={() => { setVideoToken(null); void post(`/sim/video/${studentId}/done`); }} />
        : call ? (
          <div className="ringing">
            <b style={{ fontSize: 20 }}>{call.incoming ? 'Calling the office' : 'Tamarind University'}</b>
            <span style={{ opacity: 0.8 }}>{call.state === 'connected' ? length((now - call.startedAt) / 1000) : call.incoming ? 'Ringing' : 'Incoming call'}</span>
            <div className="row" style={{ gap: 28, marginTop: 30 }}>
              <button className="round" aria-label="Hang up" style={{ background: '#d8482f' }} onClick={() => void post(`/sim/call/${call.sid}/hang-up`)}><IconPhoneOff /></button>
              {call.state === 'ringing' && <button className="round" aria-label={call.incoming ? 'Office picks up' : 'Answer'} style={{ background: '#17804f' }} onClick={() => void post(`/sim/call/${call.sid}/answer`)}><IconPhone /></button>}
            </div>
            {call.incoming && call.state === 'ringing' && <span className="small" style={{ opacity: 0.7 }}>Green: the counsellor picks up</span>}
          </div>
        ) : tab === 'webchat' ? <Chat key={studentId} prefill={phone ? { name: phone.name, phone: phone.phone } : undefined} /> : (
          <>
            <div className="thread" ref={thread}>
              {messages.map((m) => <div key={m.id} className={m.mine ? 'msg mine' : 'msg'}>{m.subject && <b className="strong" style={{ display: 'block' }}>{m.subject}</b>}<Linked text={m.text} /><span className="tiny" style={{ display: 'block', textAlign: 'right' }}>{clock(m.at)}</span></div>)}
              {phone && !messages.length && <p className="tiny" style={{ textAlign: 'center', margin: 'auto' }}>No messages here yet</p>}
              {phone?.videoLink && <button className="btn primary" onClick={() => setVideoToken(phone.videoLink!.split('/v/')[1]!)}>Join video call</button>}
            </div>
            <form onSubmit={(e) => { e.preventDefault(); if (!text.trim()) return; void post(`/sim/phone/${studentId}/send`, { channel: tab, text }); setText(''); }}>
              <input className="input" aria-label="Write as the student" placeholder="Write as the student" value={text} onChange={(e) => setText(e.target.value)} />
              <button className="btn primary">Send</button>
            </form>
          </>
        )}
    </aside>
  );
}
