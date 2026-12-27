import { useEffect, useMemo, useRef, useState } from 'react';
import type { Channel, StudentDetail, Template, Topic } from '../../core/types.ts';
import { CHANNEL_NAME } from '../../core/types.ts';
import type { Failure } from '../api.ts';
import { api, useData } from '../api.ts';
import { useApp } from '../app-state.ts';
import { Menu, firstName, whenIn } from '../ui.tsx';

type Tab = 'whatsapp' | 'sms' | 'email' | 'webchat' | 'note';
/** Unsent text survives moving between students. */
const drafts = new Map<string, string>();

export function Composer({ student, onSent }: { student: StudentDetail; onSent(): void }) {
  const { me } = useApp();
  const { data: templates = [] } = useData<Template[]>('/api/templates');
  const first = firstName(student.name);
  const lastIn = student.events.findLast((e) => e.direction === 'in' && e.kind === 'message');

  const start: Tab = useMemo(() => {
    const channel = lastIn?.channel;
    if (channel === 'webchat') return student.webchatOnline ? 'webchat' : 'whatsapp';
    return channel === 'sms' || channel === 'email' ? channel : 'whatsapp';
  }, [student.id]); // eslint-disable-line -- the tab is chosen when a student opens, not on every message
  const [tab, setTab] = useState<Tab>(start);
  const [text, setText] = useState('');
  const [subject, setSubject] = useState('');
  const [templateId, setTemplateId] = useState<string | null>(null);
  const [problem, setProblem] = useState('');
  const [busy, setBusy] = useState(false);
  const area = useRef<HTMLTextAreaElement>(null);
  const key = `${student.id}|${tab}`;

  useEffect(() => setTab(start), [student.id, start]);
  useEffect(() => {
    setText(drafts.get(key) ?? '');
    setSubject('');
    setTemplateId(null);
    setProblem('');
  }, [key]);

  const channel = tab === 'note' ? null : (tab as Channel);
  const templateOnly = tab === 'sms' || (tab === 'whatsapp' && !student.whatsappUntil);
  const topic: Topic | undefined = lastIn && student.waitingSince ? lastIn.meta.topic : undefined;
  const choices = templates.filter((t) => channel && (templateOnly ? t.approvedFor : t.channels).includes(channel) && t.id !== 'welcome_notice');
  // What they asked about decides which ready message is offered beside the menu.
  const offered = topic && choices.find((t) => t.topic === topic);
  const fill = (template: Template) =>
    template.body.replace(/\{\{(\w+)\}\}/g, (_, name: string) => ({ name: first, programme: student.programme ?? 'your programme', counsellor: firstName(student.owner?.name ?? me.name), institute: me.institute })[name] ?? '');
  const lastSubject = student.events.findLast((e) => e.channel === 'email' && e.direction === 'in' && e.meta.subject)?.meta.subject;
  const usualSubject = lastSubject ? `Re: ${lastSubject.replace(/^re:\s*/i, '')}` : `Your admission at ${me.institute}`;

  const change = (value: string) => {
    setText(value);
    setProblem('');
    drafts.set(key, value);
  };
  const choose = (template: Template) => {
    setProblem('');
    if (templateOnly) setTemplateId(template.id === templateId ? null : template.id);
    else change(fill(template));
    area.current?.focus();
  };

  const chosen = templateOnly ? templates.find((t) => t.id === templateId) : undefined;
  const ready = templateOnly ? Boolean(chosen) : text.trim() !== '';
  const send = async () => {
    if (!ready || busy) return;
    setBusy(true);
    setProblem('');
    try {
      if (tab === 'note') await api('POST', `/api/students/${student.id}/notes`, { text });
      else await api('POST', `/api/students/${student.id}/messages`, { channel, ...(chosen ? { templateId: chosen.id } : { text }), ...(tab === 'email' && subject.trim() ? { subject } : {}) });
      drafts.delete(key);
      setText('');
      setSubject('');
      setTemplateId(null);
      onSent();
    } catch (error) {
      setProblem((error as Failure).message);
    } finally {
      setBusy(false);
      area.current?.focus();
    }
  };

  if (student.consent === 'withdrawn') {
    return <div className="reply"><p className="muted">{first} asked us to stop, so nobody can call or write to them.</p></div>;
  }

  const tabs: Tab[] = ['whatsapp', 'sms', 'email', ...(student.webchatOnline ? (['webchat'] as const) : []), 'note'];
  const until = student.whatsappUntil;
  // What the channel allows is said where the words go, not in a label of its own.
  const placeholder =
    tab === 'sms' ? 'SMS takes templates only'
    : templateOnly ? `Templates only, until ${first} writes on WhatsApp`
    : tab === 'webchat' ? `Write to ${first}, on the website now. Keep personal matters for a call.`
    : tab === 'note' ? 'Only your team sees notes'
    : tab === 'whatsapp' && until ? `Write to ${first}. Free until ${whenIn(until).replace('today, ', '')}` : `Write to ${first}`;

  return (
    <div className="reply">
      <div className="box">
        <div className="top">
          <div className="tabs" role="tablist" aria-label="Reply on">
            {tabs.map((t) => <button key={t} role="tab" aria-selected={tab === t} onClick={() => setTab(t)}>{t === 'note' ? 'Note' : CHANNEL_NAME[t]}</button>)}
          </div>
          {offered && <button className="btn quiet small offer" aria-pressed={templateOnly ? offered.id === templateId : undefined} title={fill(offered)} onClick={() => choose(offered)}>{offered.name}</button>}
          {choices.length > 0 && <Menu label="Templates" items={choices.map((t) => ({ key: t.id, run: () => choose(t), view: <><b>{t.name}</b><span className="tiny clip">{fill(t)}</span></> }))} />}
        </div>
        {tab === 'email' && <input className="subject" aria-label="Subject" placeholder={usualSubject} autoComplete="off" value={subject} onChange={(e) => setSubject(e.target.value)} />}
        <div className="words">
          <textarea
            ref={area}
            rows={1}
            aria-label={tab === 'note' ? 'Note' : `Message on ${CHANNEL_NAME[tab as Channel]}`}
            aria-invalid={problem ? true : undefined}
            placeholder={placeholder}
            value={templateOnly ? (chosen ? fill(chosen) : '') : text}
            readOnly={templateOnly}
            onChange={(e) => change(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                void send();
              }
            }}
          />
          <button className="btn primary small" disabled={!ready || busy} onClick={() => void send()}>{tab === 'note' ? 'Save note' : busy ? 'Sending' : 'Send'}</button>
        </div>
        <p className="problem" role="alert">{problem}</p>
      </div>
    </div>
  );
}
