import { useEffect, useRef, useState } from 'react';
import { readEvents } from '../web/api.ts';
import { transport } from '../web/transport.ts';

type Message = { id: string; at: number; mine: boolean; text: string; who: string | null };
type Site = { institute: string; programmes: string[] };

async function ask<T>(path: string, body?: object, token?: string): Promise<T> {
  const response = await transport().gateway(path, {
    method: body ? 'POST' : 'GET',
    body: body && JSON.stringify(body),
    headers: { ...(body ? { 'content-type': 'application/json' } : {}), ...(token ? { 'x-chat': token } : {}) },
  });
  const answer = (await response.json()) as T & { error?: string };
  if (!response.ok) throw new Error(answer.error ?? 'That did not work. Try again.');
  return answer;
}

export function useSite() {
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
  const [problem, setProblem] = useState('');
  const end = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!token) return;
    const stop = new AbortController();
    void (async () => {
      while (!stop.signal.aborted) {
        try {
          const response = await transport().gateway('/gw/chat/stream', { headers: { 'x-chat': token }, signal: stop.signal });
          await readEvents(response, (data) => setMessages(JSON.parse(data) as Message[]));
        } catch {
          // Reconnect below.
        }
        await new Promise((done) => setTimeout(done, 1500));
      }
    })();
    return () => stop.abort();
  }, [token]);
  useEffect(() => void end.current?.scrollIntoView({ block: 'nearest' }), [messages.length]);

  const attempt = (work: () => Promise<void>) => async (e: React.FormEvent) => {
    e.preventDefault();
    setProblem('');
    try {
      await work();
    } catch (error) {
      setProblem((error as Error).message);
    }
  };

  if (!token) {
    return (
      <form className="chat-start" onSubmit={attempt(async () => setToken((await ask<{ token: string }>('/gw/chat/start', form)).token))}>
        <b className="strong">Ask {site.institute || 'us'} anything</b>
        <label className="field"><span>Your name</span><input className="input" autoComplete="name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></label>
        <label className="field"><span>Mobile number</span><input className="input" inputMode="tel" autoComplete="tel" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} /></label>
        <label className="field"><span>Your question</span><textarea className="input" rows={3} value={form.message} onChange={(e) => setForm({ ...form, message: e.target.value })} /></label>
        <label className="check small"><input type="checkbox" checked={form.consent} onChange={(e) => setForm({ ...form, consent: e.target.checked })} /><span>You may contact me about my admission. I can ask you to stop at any time.</span></label>
        {problem && <p className="problem" role="alert">{problem}</p>}
        <button className="btn primary">Start chat</button>
      </form>
    );
  }
  return (
    <>
      <div className="thread" aria-live="polite">
        {messages.map((m) => <div key={m.id} className={m.mine ? 'msg mine' : 'msg'}>{!m.mine && m.who && <b className="strong" style={{ display: 'block' }}>{m.who}</b>}<Linked text={m.text} /></div>)}
        {messages.length <= 1 && <p className="tiny" style={{ textAlign: 'center' }}>A counsellor will reply here.</p>}
        <div ref={end} />
      </div>
      <form onSubmit={attempt(async () => { if (!text.trim()) return; await ask('/gw/chat/send', { text }, token); setText(''); })}>
        <input className="input" aria-label="Message" placeholder={problem || 'Write a message'} value={text} onChange={(e) => setText(e.target.value)} />
        <button className="btn primary">Send</button>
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
  const [problem, setProblem] = useState('');
  const set = (key: keyof typeof form) => (e: { target: { value: string } }) => setForm({ ...form, [key]: e.target.value });
  if (sent) return <div className="chat-start"><h1 style={{ fontSize: 24 }}>Thank you, {form.name.split(' ')[0]}.</h1><p>A counsellor will call you soon from our office number.</p></div>;
  return (
    <form
      className="chat-start"
      onSubmit={async (e) => {
        e.preventDefault();
        setProblem('');
        try {
          await ask('/gw/enquiry', form);
          setSent(true);
        } catch (error) {
          setProblem((error as Error).message);
        }
      }}
    >
      <h1 style={{ fontSize: 24 }}>Ask about admission</h1>
      <label className="field"><span>Your name</span><input className="input" autoComplete="name" value={form.name} onChange={set('name')} /></label>
      <label className="field"><span>Mobile number</span><input className="input" inputMode="tel" autoComplete="tel" value={form.phone} onChange={set('phone')} /></label>
      <label className="field"><span>Email <span className="hint">Optional</span></span><input className="input" type="email" autoComplete="email" value={form.email} onChange={set('email')} /></label>
      <label className="field"><span>Programme</span><select className="input" value={form.programme} onChange={set('programme')}><option value="">Not sure yet</option>{site.programmes.map((p) => <option key={p}>{p}</option>)}</select></label>
      <label className="field"><span>Your question <span className="hint">Optional</span></span><textarea className="input" rows={3} value={form.message} onChange={set('message')} /></label>
      <input className="sr" tabIndex={-1} aria-hidden autoComplete="off" value={form.website} onChange={set('website')} />
      <label className="check"><input type="checkbox" checked={form.under18} onChange={(e) => setForm({ ...form, under18: e.target.checked })} /><span>I am under 18</span></label>
      <label className="check"><input type="checkbox" checked={form.consent} onChange={(e) => setForm({ ...form, consent: e.target.checked })} /><span>{site.institute} may contact me about my admission. I can ask them to stop at any time.</span></label>
      {problem && <p className="problem" role="alert">{problem}</p>}
      <button className="btn primary big">Send</button>
    </form>
  );
}
