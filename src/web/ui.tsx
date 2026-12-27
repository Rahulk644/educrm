import type { ChangeEvent, KeyboardEvent, ReactNode } from 'react';
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import {
  IconBrandWhatsapp, IconChevronDown, IconDeviceMobileMessage, IconDoorEnter, IconMail, IconMessageCircle, IconPhone, IconSearch, IconVideo,
} from '@tabler/icons-react';
import type { Channel, Stage } from '../core/types.ts';
import { PATH, STAGE_NAME } from '../core/types.ts';
import { useApp } from './app-state.ts';

export const cx = (...names: (string | false | null | undefined)[]) => names.filter(Boolean).join(' ');

// ---------- Channels, people and stages ----------

const CHANNEL_ICON = {
  whatsapp: IconBrandWhatsapp,
  call: IconPhone,
  sms: IconDeviceMobileMessage,
  email: IconMail,
  webchat: IconMessageCircle,
  video: IconVideo,
  walkin: IconDoorEnter,
} satisfies Record<Channel, unknown>;

const inChannel = (channel: Channel) => ({ '--c': `var(--${channel})` }) as React.CSSProperties;

/** In the colour of the words around it, so in a list only a late student stands out. */
export function ChannelIcon({ channel, size = 16 }: { channel: Channel; size?: number }) {
  const Icon = CHANNEL_ICON[channel];
  return <Icon size={size} stroke={1.9} aria-hidden />;
}

/** A channel as a stop on the line, in its own colour. */
export function ChannelStop({ channel, title }: { channel: Channel; title?: string }) {
  const Icon = CHANNEL_ICON[channel];
  return <span className="disc" style={inChannel(channel)} title={title}><Icon size={16} stroke={1.9} aria-hidden /></span>;
}

export const firstName = (name: string) => name.split(' ')[0] ?? name;

/** Initials, where a name needs a face: the sign-in list and the search box. */
export function Avatar({ name }: { name: string }) {
  const letters = name.split(' ').map((part) => part[0]).slice(0, 2).join('');
  return <span className="avatar" aria-hidden>{letters}</span>;
}

/** Fills up as the student moves along: empty when new, full when enrolled. */
export function StageRing({ stage, size = 14 }: { stage: Stage; size?: number }) {
  const step = PATH.indexOf(stage);
  const around = 2 * Math.PI * 5;
  return (
    <svg className={cx('ring', stage)} width={size} height={size} viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      {stage === 'enrolled' ? <><circle cx="7" cy="7" r="6" fill="currentColor" /><path d="m4.4 7.2 1.8 1.8 3.4-3.7" stroke="var(--panel)" strokeWidth="1.6" /></>
        : stage === 'lost' ? <><circle cx="7" cy="7" r="5" strokeWidth="1.5" /><path d="m5.2 5.2 3.6 3.6m0-3.6L5.2 8.8" strokeWidth="1.5" /></>
        : <><circle cx="7" cy="7" r="5" stroke="var(--line-strong)" />{step > 0 && <circle cx="7" cy="7" r="5" strokeDasharray={`${(step / 5) * around} ${around}`} transform="rotate(-90 7 7)" strokeLinecap="butt" />}</>}
    </svg>
  );
}

export function StageTag({ stage }: { stage: Stage }) {
  return <span className="stage"><StageRing stage={stage} />{STAGE_NAME[stage]}</span>;
}

/** "+91 ••••• ••210" with the dots quiet and the last digits clear. */
export function Masked({ value, onClick, title }: { value: string; onClick?: () => void; title?: string }) {
  const parts = value.split(/(•[•\s]*•|•)/);
  const inside = parts.map((part, i) => (part.includes('•') ? <span key={i} className="dots">{part}</span> : part));
  return onClick ? <button type="button" className="masked" onClick={onClick} title={title}><IconPhone size={14} aria-hidden /><span>{inside}</span></button> : <span className="masked">{inside}</span>;
}

// ---------- Pieces every page shares ----------

export function PageHead({ title, note, children }: { title: string; note?: ReactNode; children?: ReactNode }) {
  const { find } = useApp();
  return (
    <header className="page-head">
      <h1>{title}</h1>
      {note && <span className="muted">{note}</span>}
      <div className="tools">{children}<button className="icon-btn only-small" aria-label="Find a student" onClick={find}><IconSearch size={20} /></button></div>
    </header>
  );
}

/** One number in a strip of four: what it is, how much, and one short line about it. */
export function Stat({ label, more, late, children }: { label: string; more?: ReactNode; late?: boolean; children: ReactNode }) {
  return <div className="stat"><span className="label">{label}</span><span className={cx('value', late && 'late')}>{children}</span>{more && <span className="more">{more}</span>}</div>;
}

/** A browser's own select in the shape of a button. `on` marks a filter that is narrowing the list. */
export function Pick({ label, value, onChange, children, icon, className, on }: { label: string; value: string; onChange(value: string): void; children: ReactNode; icon?: ReactNode; className?: string; on?: boolean }) {
  return (
    <span className={cx('pick', className, on && 'on')}>
      {icon}
      <select aria-label={label} title={label} value={value} onChange={(e: ChangeEvent<HTMLSelectElement>) => onChange(e.target.value)}>{children}</select>
      <IconChevronDown size={14} stroke={2} aria-hidden />
    </span>
  );
}

/** What stands in while a page loads. `tiles` has the shape of the pages of numbers, so nothing jumps when they arrive. */
export function Skeleton({ rows = 6, tiles }: { rows?: number; tiles?: boolean }) {
  if (tiles) return <div className="pad tiles tiles-loading" aria-hidden><i className="tile" /><i className="tile" /><i className="tile" /></div>;
  return <div className="skeleton" aria-hidden>{Array.from({ length: rows }, (_, i) => <i key={i} />)}</div>;
}

export function Empty({ title, children }: { title: string; children?: ReactNode }) {
  return <div className="empty"><h2>{title}</h2>{children}</div>;
}

export function Switch({ checked, onChange, children }: { checked: boolean; onChange(next: boolean): void; children: ReactNode }) {
  return <label className="row"><input type="checkbox" role="switch" checked={checked} onChange={(e) => onChange(e.target.checked)} /><span>{children}</span></label>;
}

/** A native dialog: the browser traps focus, closes on Escape and gives focus back. */
export function Dialog({ onClose, className, children, label }: { onClose(): void; className?: string; children: ReactNode; label: string }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current;
    dialog?.showModal();
    return () => dialog?.close();
  }, []);
  return (
    <dialog ref={ref} className={className} aria-label={label} onCancel={(e) => { e.preventDefault(); onClose(); }} onClick={(e) => { if (e.target === ref.current) onClose(); }}>
      {children}
    </dialog>
  );
}

/** A button that opens a short list. Arrow keys move, Escape closes, a click elsewhere closes. */
export function Menu({ label, items }: { label: ReactNode; items: { key: string; view: ReactNode; run(): void }[] }) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    root.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus();
    const away = (e: PointerEvent) => !root.current?.contains(e.target as Node) && setOpen(false);
    document.addEventListener('pointerdown', away);
    return () => document.removeEventListener('pointerdown', away);
  }, [open]);
  const keys = (e: KeyboardEvent) => {
    if (!open) return;
    const all = [...root.current!.querySelectorAll<HTMLElement>('[role="menuitem"]')];
    const at = all.indexOf(document.activeElement as HTMLElement);
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      all[(at + (e.key === 'ArrowDown' ? 1 : -1) + all.length) % all.length]?.focus();
    }
    if (e.key === 'Tab') setOpen(false);
    if (e.key === 'Escape') {
      e.stopPropagation();
      setOpen(false);
      root.current!.querySelector('button')!.focus();
    }
  };
  return (
    <div className="menu-root" ref={root} onKeyDown={keys}>
      <button type="button" className="btn quiet small" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)}>{label}</button>
      {open && <div className="menu" role="menu">{items.map((item) => <button key={item.key} type="button" role="menuitem" onClick={() => { setOpen(false); item.run(); }}>{item.view}</button>)}</div>}
    </div>
  );
}

// ---------- Time, in the office's own zone ----------

const zone = 'Asia/Kolkata';
const clockFormat = new Intl.DateTimeFormat('en-IN', { hour: 'numeric', minute: '2-digit', hour12: true, timeZone: zone });
const dayFormat = new Intl.DateTimeFormat('en-IN', { weekday: 'short', day: 'numeric', month: 'short', timeZone: zone });
const dateFormat = new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', timeZone: zone });
const keyFormat = new Intl.DateTimeFormat('en-CA', { timeZone: zone });

export const clock = (at: number) => clockFormat.format(at);
export const dayKey = (at: number) => keyFormat.format(at);
export const date = (at: number) => dateFormat.format(at);

export function day(at: number) {
  const key = dayKey(at);
  if (key === dayKey(Date.now())) return 'Today';
  if (key === dayKey(Date.now() - 86_400_000)) return 'Yesterday';
  if (key === dayKey(Date.now() + 86_400_000)) return 'Tomorrow';
  return dayFormat.format(at);
}
export const when = (at: number) => `${day(at)}, ${clock(at)}`;
/** The same inside a sentence: "tomorrow, 11:00 am", but still "Tue, 29 Dec, 11:00 am". */
export const whenIn = (at: number) => when(at).replace(/^(Today|Yesterday|Tomorrow)/, (word) => word.toLowerCase());

export function span(ms: number) {
  const minutes = Math.max(0, Math.round(ms / 60_000));
  if (minutes < 60) return `${Math.max(1, minutes)} min`;
  if (minutes < 60 * 36) return `${Math.round(minutes / 60)} h`;
  return `${Math.round(minutes / 1440)} days`;
}
export const ago = (at: number) => (Date.now() - at < 45_000 ? 'just now' : `${span(Date.now() - at)} ago`);

export function length(seconds: number) {
  const m = Math.floor(seconds / 60);
  const s = Math.round(seconds % 60);
  return m ? `${m} min${s ? ` ${s} s` : ''}` : `${s} s`;
}

// Waits keep counting on screen. One clock for the whole page, so the same wait never reads 18 minutes in the list and 19 beside it.
const watchers = new Set<() => void>();
let pageTime = Date.now();
let ticking: ReturnType<typeof setInterval> | undefined;
const tick = () => {
  pageTime = Date.now();
  for (const tell of watchers) tell();
};
const watch = (tell: () => void) => {
  watchers.add(tell);
  ticking ??= setInterval(tick, 15_000);
  if (Date.now() - pageTime > 1000) tick();
  return () => {
    watchers.delete(tell);
    if (watchers.size) return;
    clearInterval(ticking);
    ticking = undefined;
  };
};
export const useNow = () => useSyncExternalStore(watch, () => pageTime);

/** A clock that moves every second, for how long a call has lasted. */
export function useSeconds() {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  return now;
}

export const rupees = (amount: number, digits = 0) => `₹${amount.toLocaleString('en-IN', { minimumFractionDigits: digits, maximumFractionDigits: digits })}`;
export const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString('en-IN')} ${n === 1 ? one : many}`;

/** An Indian-time hour, `days` from today, as a timestamp. */
function officeHour(days: number, hour: number) {
  const offset = 5.5 * 3_600_000;
  const today = Math.floor((Date.now() + offset) / 86_400_000) * 86_400_000 - offset;
  return today + days * 86_400_000 + hour * 3_600_000;
}

/** The times people pick for a follow-up, leaving out any that have passed. */
export const followUpTimes = () =>
  ([['Today, 5 pm', officeHour(0, 17)], ['Tomorrow, 11 am', officeHour(1, 11)], ['In 3 days', officeHour(3, 11)], ['In a week', officeHour(7, 11)]] as [string, number][]).filter(([, at]) => at > Date.now());
