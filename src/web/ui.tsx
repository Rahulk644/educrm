import type { ReactNode } from 'react';
import { useEffect, useRef, useState } from 'react';
import {
  IconBrandWhatsapp, IconDeviceMobileMessage, IconDoorEnter, IconMail, IconMessageCircle, IconPhone, IconVideo,
} from '@tabler/icons-react';
import type { Channel, Stage } from '../core/types.ts';
import { PATH, STAGE_NAME } from '../core/types.ts';

export const CHANNEL_ICON = {
  whatsapp: IconBrandWhatsapp,
  call: IconPhone,
  sms: IconDeviceMobileMessage,
  email: IconMail,
  webchat: IconMessageCircle,
  video: IconVideo,
  walkin: IconDoorEnter,
} satisfies Record<Channel, unknown>;

export function ChannelIcon({ channel, size = 16 }: { channel: Channel; size?: number }) {
  const Icon = CHANNEL_ICON[channel];
  return <Icon size={size} stroke={1.9} color={`var(--${channel})`} aria-hidden />;
}

export const firstName = (name: string) => name.split(' ')[0] ?? name;

export function Avatar({ name, big }: { name: string; big?: boolean }) {
  const letters = name.split(' ').map((part) => part[0]).slice(0, 2).join('');
  return <span className={big ? 'avatar big' : 'avatar'} aria-hidden>{letters}</span>;
}

/** Stage name with its place on the path, so progress reads without knowing the names. */
export function StageTag({ stage, bare }: { stage: Stage; bare?: boolean }) {
  const reached = PATH.indexOf(stage);
  return (
    <span className={`stage ${stage}`}>
      <span className="pips" aria-hidden>{PATH.slice(1).map((step, i) => <i key={step} className={i < reached ? 'on' : ''} />)}</span>
      {!bare && STAGE_NAME[stage]}
    </span>
  );
}

/** "+91 ••••• ••210" with the dots quiet and the last digits clear. */
export function Masked({ value, onClick, title }: { value: string; onClick?: () => void; title?: string }) {
  const parts = value.split(/(•[•\s]*•|•)/);
  const inside = parts.map((part, i) => (part.includes('•') ? <span key={i} className="dots">{part}</span> : part));
  return onClick ? <button type="button" className="masked" onClick={onClick} title={title}>{inside}</button> : <span className="masked">{inside}</span>;
}

export function Skeleton({ rows = 6 }: { rows?: number }) {
  return <div className="skeleton" aria-hidden>{Array.from({ length: rows }, (_, i) => <i key={i} />)}</div>;
}

export function Empty({ title, children }: { title: string; children?: ReactNode }) {
  return <div className="empty"><h2>{title}</h2>{children}</div>;
}

export function Switch({ checked, onChange, children }: { checked: boolean; onChange(next: boolean): void; children: ReactNode }) {
  return <label className="check switch"><input type="checkbox" role="switch" checked={checked} onChange={(e) => onChange(e.target.checked)} /><span>{children}</span></label>;
}

/** A native dialog: the browser traps focus, closes on Escape and gives focus back. */
export function Dialog({ onClose, className, children, label }: { onClose(): void; className: string; children: ReactNode; label: string }) {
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

/** Re-renders now and then so "18 min" keeps counting. */
export function useNow(every = 15_000) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), every);
    return () => clearInterval(timer);
  }, [every]);
  return now;
}

export const rupees = (amount: number, digits = 0) => `₹${amount.toLocaleString('en-IN', { minimumFractionDigits: digits, maximumFractionDigits: digits })}`;
export const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString('en-IN')} ${n === 1 ? one : many}`;

/** An Indian-time hour, `days` from today, as a timestamp. */
export function officeHour(days: number, hour: number) {
  const offset = 5.5 * 3_600_000;
  const today = Math.floor((Date.now() + offset) / 86_400_000) * 86_400_000 - offset;
  return today + days * 86_400_000 + hour * 3_600_000;
}
