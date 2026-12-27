import { useEffect, useRef, useState } from 'react';
import { IconSend } from '@tabler/icons-react';
import { readEvents } from '../web/api.ts';
import { transport } from '../web/transport.ts';
import { Pick } from '../web/ui.tsx';

type Message = { id: string; at: number; mine: boolean; text: string; who: string | null };
type Site = { institute: string; programmes: string[] };

export const OFFLINE = 'You seem to be offline. Check your internet and try again.';

async function ask<T>(path: string, body?: object, token?: string): Promise<T> {
  const response = await transport().gateway(path, {
    method: body ? 'POST' : 'GET',
    body: body && JSON.stringify(body),
    headers: { ...(body ? { 'content-type': 'application/json' } : {}), ...(token ? { 'x-chat': token } : {}) },
  }).catch(() => { throw new Error(OFFLINE); });
  const answer = (await response.json()) as T & { error?: string };
  if (!response.ok) throw new Error(answer.error ?? 'That did not work. Try again.');
  return answer;
}

/** Does one thing at a time, so a double tap sends once, and keeps what went wrong for the page to show. */
function useAttempt() {
  const [problem, setProblem] = useState('');
  const [busy, setBusy] = useState(false);
  const working = useRef(false);
  const attempt = (work: () => Promise<void>) => async (e: React.FormEvent) => {
    e.preventDefault();
    if (working.current) return;
    working.current = true;
    setBusy(true);
    setProblem('');
    try {
      await work();
    } catch (error) {
      setProblem((error as Error).message);
    }
    working.current = false;
    setBusy(false);
  };
  return { attempt, busy, problem, setProblem };
}

function useSite() {
  const [site, setSite] = useState<Site>({ institute: '', programmes: [] });
  useEffect(() => void ask<Site>('/gw/options').then(setSite).catch(() => undefined), []);
  return site;
}

/** The chat on the institute's website. It works for anyone, so it knows only what this visitor typed. */
export function Chat({ prefill }: { prefill?: { name: string; phone: string } }) {
  const site = useSite();
  const [token, setToken] = useState('');
  const [messages, setMessages] = useState<Message[]>([]);
  const [form, setForm] = useState({ name: prefill?.name ?? '', phone: prefill?.phone ?? '', message: '', consent: Boolean(prefill) });
  const [text, setText] = useState('');
  const { attempt, busy, problem, setProblem } = useAttempt();
  const end = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!token) return;
    const stop = new AbortController();
    void (async () => {
      while (!stop.signal.aborted) {
        try {
          const response = await transport().gateway('/gw/chat/stream', { headers: { 'x-chat': token }, signal: stop.signal });
          if (response.status === 401) {
            setToken('');
            setProblem('This chat has ended. Start a new one.');
            return;
          }
          await readEvents(response, (data) => setMessages(JSON.parse(data) as Message[]));
        } catch {
          // Reconnect below.
        }
        await new Promise((done) => setTimeout(done, 1500));
      }
    })();
    return () => stop.abort();
  }, [token, setProblem]);
  useEffect(() => void end.current?.scrollIntoView({ block: 'nearest' }), [messages.length]);

  if (!token) {
    return (
      <form className="chat-start" onSubmit={attempt(async () => setToken((await ask<{ token: string }>('/gw/chat/start', form)).token))}>
        <h1>Ask {site.institute || 'us'} anything</h1>
        <label className="field"><span>Your name</span><input className="input" autoComplete="name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></label>
        <label className="field"><span>Mobile number</span><input className="input" inputMode="tel" autoComplete="tel" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} /></label>
        <label className="field"><span>Your question</span><textarea className="input" rows={3} value={form.message} onChange={(e) => setForm({ ...form, message: e.target.value })} /></label>
        <label className="check"><input type="checkbox" checked={form.consent} onChange={(e) => setForm({ ...form, consent: e.target.checked })} /><span>You may contact me about my admission. I can ask you to stop at any time.</span></label>
        {problem && <p className="problem" role="alert">{problem}</p>}
        <button className="btn primary" disabled={busy}>Start chat</button>
      </form>
    );
  }
  return (
    <>
      <div className="thread" aria-live="polite">
        {messages.map((m) => <div key={m.id} className={m.mine ? 'msg mine' : 'msg'}>{!m.mine && m.who && <b style={{ display: 'block' }}>{m.who}</b>}<Linked text={m.text} /></div>)}
        {messages.length <= 1 && <p className="tiny" style={{ margin: '8px auto' }}>A counsellor will reply here.</p>}
        <div ref={end} />
      </div>
      {problem && <p className="problem" role="alert" style={{ padding: '8px 16px 0' }}>{problem}</p>}
      <form className="write" onSubmit={attempt(async () => { if (!text.trim()) return; await ask('/gw/chat/send', { text }, token); setText(''); })}>
        <input className="input" aria-label="Message" placeholder="Write a message" autoComplete="off" value={text} onChange={(e) => setText(e.target.value)} />
        <button className="btn primary" aria-label="Send" title="Send" disabled={busy}><IconSend size={18} aria-hidden /></button>
      </form>
    </>
  );
}

export function Linked({ text }: { text: string }) {
  return text.split(/(https?:\/\/\S+)/).map((part, i) => (i % 2 ? <a key={i} href={part} target="_blank" rel="noreferrer">{part}</a> : part));
}

export function Enquiry() {
  const site = useSite();
  const [form, setForm] = useState({ name: '', phone: '', email: '', programme: '', city: '', message: '', under18: false, consent: false, website: '' });
  const [sent, setSent] = useState(false);
  const { attempt, busy, problem } = useAttempt();
  const set = (key: keyof typeof form) => (e: { target: { value: string } }) => setForm({ ...form, [key]: e.target.value });
  if (sent) return <div className="chat-start"><h1>Thank you, {form.name.split(' ')[0]}.</h1><p>A counsellor will call you soon from our office number.</p></div>;
  return (
    <form className="chat-start" onSubmit={attempt(async () => { await ask('/gw/enquiry', form); setSent(true); })}>
      <h1>Ask about admission</h1>
      <label className="field"><span>Your name</span><input className="input" autoComplete="name" value={form.name} onChange={set('name')} /></label>
      <label className="field"><span>Mobile number</span><input className="input" inputMode="tel" autoComplete="tel" value={form.phone} onChange={set('phone')} /></label>
      <label className="field"><span>Email <span className="hint">Optional</span></span><input className="input" type="email" autoComplete="email" value={form.email} onChange={set('email')} /></label>
      <label className="field"><span>Programme</span><Pick label="Programme" className="wide" value={form.programme} onChange={(programme) => setForm({ ...form, programme })}><option value="">Not sure yet</option>{site.programmes.map((p) => <option key={p}>{p}</option>)}</Pick></label>
      <label className="field"><span>Your question <span className="hint">Optional</span></span><textarea className="input" rows={3} value={form.message} onChange={set('message')} /></label>
      <input className="sr" tabIndex={-1} aria-hidden autoComplete="off" value={form.website} onChange={set('website')} />
      <label className="check"><input type="checkbox" checked={form.under18} onChange={(e) => setForm({ ...form, under18: e.target.checked })} /><span>I am under 18</span></label>
      <label className="check"><input type="checkbox" checked={form.consent} onChange={(e) => setForm({ ...form, consent: e.target.checked })} /><span>{site.institute} may contact me about my admission. I can ask them to stop at any time.</span></label>
      {problem && <p className="problem" role="alert">{problem}</p>}
      <button className="btn primary big" disabled={busy}>Send</button>
    </form>
  );
}
