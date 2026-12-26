import { useEffect, useMemo, useRef, useState } from 'react';
import type { Channel, StudentDetail, Template, Topic } from '../../core/types.ts';
import { CHANNEL_NAME } from '../../core/types.ts';
import type { Failure } from '../api.ts';
import { api, useData } from '../api.ts';
import { useApp } from '../app-state.ts';
import { ChannelIcon, clock, day, firstName } from '../ui.tsx';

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
  const [templateId, setTemplateId] = useState<string | null>(null);
  const [problem, setProblem] = useState('');
  const [busy, setBusy] = useState(false);
  const area = useRef<HTMLTextAreaElement>(null);
  const key = `${student.id}|${tab}`;

  useEffect(() => setTab(start), [student.id, start]);
  useEffect(() => {
    setText(drafts.get(key) ?? '');
    setTemplateId(null);
    setProblem('');
  }, [key]);

  const channel = tab === 'note' ? null : (tab as Channel);
  const templateOnly = tab === 'sms' || (tab === 'whatsapp' && !student.whatsappUntil);
  const topic: Topic | undefined = lastIn && student.waitingSince ? lastIn.meta.topic : undefined;
  const choices = templates
    .filter((t) => channel && (templateOnly ? t.approvedFor : t.channels).includes(channel) && t.id !== 'welcome_notice')
    .sort((a, b) => Number(b.topic === topic && topic !== undefined) - Number(a.topic === topic && topic !== undefined));
  const fill = (template: Template) =>
    template.body.replace(/\{\{(\w+)\}\}/g, (_, name: string) => ({ name: first, programme: student.programme ?? 'your programme', counsellor: firstName(student.owner?.name ?? me.name), institute: me.institute })[name] ?? '');

  const change = (value: string) => {
    setText(value);
    setProblem('');
    drafts.set(key, value);
  };
  const choose = (template: Template) => {
    if (templateOnly) setTemplateId(template.id === templateId ? null : template.id);
    else {
      change(fill(template));
      area.current?.focus();
    }
  };

  const chosen = templates.find((t) => t.id === templateId);
  const ready = templateOnly ? Boolean(chosen) : text.trim() !== '';
  const send = async () => {
    if (!ready || busy) return;
    setBusy(true);
    setProblem('');
    try {
      if (tab === 'note') await api('POST', `/api/students/${student.id}/notes`, { text });
      else await api('POST', `/api/students/${student.id}/messages`, { channel, ...(chosen ? { templateId: chosen.id } : { text }) });
      drafts.delete(key);
      setText('');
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
  const hint =
    tab === 'whatsapp' ? (student.whatsappUntil ? `Free to reply until ${day(student.whatsappUntil) === 'Today' ? '' : `${day(student.whatsappUntil).toLowerCase()}, `}${clock(student.whatsappUntil)}` : `${first} has not written in 24 hours, so WhatsApp allows approved messages only`)
    : tab === 'sms' ? 'Indian SMS rules allow approved messages only'
    : tab === 'webchat' ? `Someone using ${first}'s details is on the website. Keep personal matters for a call`
    : tab === 'note' ? 'Only your team sees notes'
    : '';

  return (
    <div className="reply">
      <div className="tabs" role="tablist" aria-label="Reply on">
        {tabs.map((t) => (
          <button key={t} role="tab" aria-selected={tab === t} onClick={() => setTab(t)}>
            {t !== 'note' && <ChannelIcon channel={t} />} {t === 'note' ? 'Note' : CHANNEL_NAME[t]}
          </button>
        ))}
      </div>
      {choices.length > 0 && (
        <div className="suggest" role="group" aria-label="Ready messages">
          {choices.slice(0, 8).map((t) => <button key={t.id} aria-pressed={templateOnly ? t.id === templateId : undefined} onClick={() => choose(t)}>{t.name}</button>)}
        </div>
      )}
      <div className="box">
        <textarea
          ref={area}
          rows={templateOnly ? 3 : 2}
          aria-label={tab === 'note' ? 'Note' : `Message on ${CHANNEL_NAME[tab as Channel]}`}
          placeholder={templateOnly ? 'Pick a message above' : tab === 'note' ? 'What should the team know?' : `Write to ${first}`}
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
        <div className="foot">
          <span className={problem ? 'problem grow' : 'tiny grow'} role={problem ? 'alert' : undefined}>{problem || hint}</span>
          <button className="btn primary small" disabled={!ready || busy} onClick={() => void send()}>{tab === 'note' ? 'Save note' : busy ? 'Sending' : 'Send'}</button>
        </div>
      </div>
    </div>
  );
}
