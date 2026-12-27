// The contract between the office server and the CRM screens. Both sides import this file.

export const CHANNELS = ['whatsapp', 'call', 'sms', 'email', 'webchat', 'video', 'walkin'] as const;
export type Channel = (typeof CHANNELS)[number];

export const CHANNEL_NAME: Record<Channel, string> = {
  whatsapp: 'WhatsApp',
  call: 'Call',
  sms: 'SMS',
  email: 'Email',
  webchat: 'Web chat',
  video: 'Video',
  walkin: 'Walk-in',
};
/** The same inside a sentence: "got in touch by email". */
export const CHANNEL_HOW: Record<Channel, string> = {
  whatsapp: 'on WhatsApp',
  call: 'by phone',
  sms: 'by SMS',
  email: 'by email',
  webchat: 'on the website',
  video: 'by video',
  walkin: 'in person',
};

export const STAGES = ['new', 'contacted', 'counselling', 'applied', 'offer', 'enrolled', 'lost'] as const;
export type Stage = (typeof STAGES)[number];
/** The stages a student moves through. "Lost" sits outside the path. */
export const PATH = STAGES.slice(0, 6) as Stage[];

export const STAGE_NAME: Record<Stage, string> = {
  new: 'New',
  contacted: 'Contacted',
  counselling: 'Counselling',
  applied: 'Applied',
  offer: 'Offer made',
  enrolled: 'Enrolled',
  lost: 'Lost',
};

export const LOST_REASONS = ['Joined elsewhere', 'Fees too high', 'Not eligible', 'Not reachable', 'Changed plans'] as const;

export type Role = 'counsellor' | 'lead' | 'manager';
export const ROLE_NAME: Record<Role, string> = { counsellor: 'Counsellor', lead: 'Team lead', manager: 'Manager' };

export type PersonRef = { id: string; name: string };

/** A contact as staff see it. The full value never leaves the vault. */
export type ContactKind = 'phone' | 'email' | 'whatsapp';
export type MaskedContact = { id: string; kind: ContactKind; label: string; masked: string; primary: boolean };

export type Consent = 'given' | 'notice' | 'withdrawn';

export type StudentRow = {
  id: string;
  name: string;
  programme: string | null;
  city: string | null;
  language: string | null;
  source: string;
  stage: Stage;
  stageAt: number;
  owner: PersonRef | null;
  phone: string | null;
  email: string | null;
  createdAt: number;
  lastActivityAt: number;
  lastChannel: Channel | null;
  /** The last thing said by either side, and where. */
  lastText: string | null;
  lastTextChannel: Channel | null;
  waitingSince: number | null;
  firstContactDueAt: number | null;
  followUpAt: number | null;
  followUpNote: string | null;
  consent: Consent;
};

export type EventKind = 'message' | 'call' | 'video' | 'visit' | 'form' | 'note' | 'stage' | 'assigned' | 'consent';

export type TimelineEvent = {
  id: string;
  at: number;
  channel: Channel | null;
  direction: 'in' | 'out' | 'internal';
  kind: EventKind;
  /** Contacts inside the text are tokens such as {{con_ab12}}; look them up in StudentDetail.contacts. */
  text: string | null;
  by: PersonRef | null;
  status: string | null;
  meta: EventMeta;
};

export type EventMeta = {
  subject?: string;
  seconds?: number;
  outcome?: string;
  template?: string;
  from?: string;
  to?: string;
  reason?: string;
  topic?: Topic;
  error?: string;
  token?: number;
  purpose?: string;
  via?: string;
  contact?: string;
  templateId?: string;
  auto?: boolean;
};

export const TOPICS = ['fees', 'scholarship', 'hostel', 'placements', 'documents', 'visit', 'deadline', 'courses'] as const;
export type Topic = (typeof TOPICS)[number];

export type StudentDetail = StudentRow & {
  contacts: MaskedContact[];
  events: TimelineEvent[];
  minor: boolean;
  guardianConsent: boolean;
  consentAt: number | null;
  consentVia: string | null;
  lostReason: string | null;
  /** When the WhatsApp 24-hour reply window closes, or null if it is shut. */
  whatsappUntil: number | null;
  webchatOnline: boolean;
  eraseAfter: number | null;
};

export type QueueReason = 'desk' | 'reply' | 'first' | 'followup' | 'quiet';
export type QueueItem = { student: StudentRow; reason: QueueReason; since: number; due: number | null; overdue: boolean };

export type Me = {
  id: string;
  name: string;
  role: Role;
  team: PersonRef | null;
  device: { id: string; label: string };
  institute: string;
  demo: boolean;
  replyMinutes: number;
  firstContactMinutes: number;
  /** Security alerts no manager has looked at yet. Always 0 for everyone else. */
  unseenAlerts: number;
};

export type Gate = {
  institute: string;
  office: boolean;
  device: 'none' | 'pending' | 'active' | 'revoked';
  deviceLabel: string | null;
  pairCode: string | null;
  needsSetup: boolean;
  demo: boolean;
  homeUrl: string | null;
  demoAccounts: { id: string; name: string; email: string; role: Role; blurb: string }[];
  demoPassword: string | null;
};

export type Template = { id: string; name: string; topic: Topic | null; body: string; channels: Channel[]; approvedFor: Channel[] };

export type TeamMember = {
  id: string;
  name: string;
  role: Role;
  teamName: string | null;
  available: boolean;
  locked: string | null;
  programmes: string[];
  languages: string[];
  open: number;
  capacity: number;
  waiting: number;
  firstOverdue: number;
  followUpsOverdue: number;
  contactsToday: number;
  enrolled30: number;
  firstReplyMinutes: number | null;
};

export type Report = {
  leads30: number;
  leadsPrev30: number;
  enrolled30: number;
  enrolledPrev30: number;
  firstReplyMinutes: number | null;
  firstReplyPrev: number | null;
  inTimePct: number | null;
  funnel: { stage: Stage; reached: number }[];
  sources: { source: string; leads: number; enrolled: number }[];
  channels: { channel: Channel; inbound: number; outbound: number }[];
  daily: { day: number; leads: number }[];
  cost: CostNow;
};

export type CostNow = { seats: number; platform: number; usage: number; lines: { label: string; units: string; amount: number }[] };

export type DeviceRow = {
  id: string;
  label: string;
  status: 'pending' | 'active' | 'revoked';
  pairCode: string | null;
  requestedAt: number;
  approvedBy: string | null;
  lastSeenAt: number | null;
  lastIp: string | null;
  lastUser: string | null;
  current: boolean;
};

export type LogEntry = {
  seq: number;
  at: number;
  who: string | null;
  device: string | null;
  ip: string | null;
  action: string;
  student: PersonRef | null;
  ok: boolean;
  detail: Record<string, unknown>;
};

export type ChainCheck = { ok: boolean; entries: number; firstBad: number | null; head: string; ms: number };

export type Alert = { id: string; at: number; kind: string; title: string; detail: string; userId: string | null; seen: boolean };

export type SecurityOverview = {
  networks: string[];
  devices: { active: number; pending: number };
  blocked24h: number;
  views24h: number;
  chain: ChainCheck;
  alerts: Alert[];
};

export type BreakInResult = { id: string; title: string; tried: string; answer: string; blocked: boolean; ms: number };

export type ChannelHealth = {
  channel: Channel;
  mode: 'live' | 'simulated' | 'built-in' | 'off';
  provider: string;
  in24h: number;
  out24h: number;
  failed24h: number;
  lastAt: number | null;
  medianMs: number | null;
};

export type GatewayFailure = { id: string; at: number; channel: Channel; direction: 'in' | 'out'; reason: string; attempts: number };

export type AllocationSettings = {
  matchProgramme: boolean;
  matchLanguage: boolean;
  firstContactMinutes: number;
  replyMinutes: number;
  autoReassign: boolean;
};

/** A live signal. It carries ids and, for the pop-up, a first name. Everything else is fetched through a logged request. */
export type Signal =
  | { type: 'student'; id: string }
  | { type: 'queue' }
  | { type: 'alert'; title: string }
  | { type: 'call'; id: string; studentId: string; status: string }
  | { type: 'incoming'; studentId: string; channel: Channel; name: string }
  | { type: 'video'; room: string; message: unknown }
  | { type: 'locked'; reason: string }
  | { type: 'settings' };

export type ApiError = { error: string; code: string };
