import type { AllocationSettings, Channel, Role, Signal } from './types.ts';
import type { Db } from './db.ts';
import { SCHEMA } from './db.ts';
import { Vault } from './vault.ts';
import { AccessLog } from './access-log.ts';

// Everything a request handler needs, built once at start-up. No module in src/core imports
// anything from Node, so the same code runs on the office server, in tests and in a browser tab.

export type WhatsAppAccount = { base: string; phoneNumberId: string; token: string; appSecret: string; verifyToken: string };
export type ExotelAccount = {
  base: string;
  sid: string;
  key: string;
  token: string;
  callerId: string;
  smsFrom: string;
  dltEntityId: string;
  webhookSecret: string;
};
export type Mail = { to: string; subject: string; text: string; messageId: string; inReplyTo?: string };
export type Mailbox = { address: string; send(mail: Mail): Promise<void>; webhookSecret: string };

export type Providers = {
  whatsapp: WhatsAppAccount;
  exotel: ExotelAccount;
  mailbox: Mailbox;
  /** Channels answered by the built-in provider simulator instead of a real account. */
  simulated: Channel[];
  /** Channels with no account set up yet. */
  off: Channel[];
};

/** Rupees. Sources are in docs/cost-per-seat.xlsx. */
export type Rates = {
  whatsappReply: number;
  whatsappTemplate: number;
  whatsappFreeReplies: number;
  sms: number;
  callMinute: number;
  platformMonthly: number;
};

export type Settings = AllocationSettings & {
  institute: string;
  programmes: string[];
  officeNetworks: string[];
  /** Different students one person may open, see in lists, or look up by number in ten minutes. Past that it is copying, so the account locks. */
  limits: Record<'open' | 'list' | 'find', Record<Role, number>>;
  /** Days a record is kept, locked, after consent is withdrawn. Rule 8(3) of the DPDP Rules sets one year as the minimum. */
  keepDays: number;
  rates: Rates;
};

export const DEFAULT_SETTINGS: Settings = {
  institute: 'Tamarind University',
  programmes: ['B.Tech CSE', 'BCA', 'BBA', 'B.Com (Hons)', 'B.Des', 'MBA', 'MCA'],
  officeNetworks: ['127.0.0.1/32', '::1/128', '10.0.0.0/8', '172.16.0.0/12', '192.168.0.0/16'],
  matchProgramme: true,
  matchLanguage: true,
  firstContactMinutes: 15,
  replyMinutes: 10,
  autoReassign: true,
  limits: {
    open: { counsellor: 40, lead: 120, manager: 200 },
    list: { counsellor: 300, lead: 600, manager: 1000 },
    find: { counsellor: 30, lead: 30, manager: 30 },
  },
  keepDays: 365,
  rates: {
    whatsappReply: 0.115,
    whatsappTemplate: 0.115,
    whatsappFreeReplies: 1000,
    sms: 0.205,
    callMinute: 1,
    platformMonthly: 512.35, // the whole office, from docs/cost-per-seat.xlsx
  },
};

export class Bus {
  readonly #listeners = new Set<(signal: Signal, audience: Audience) => void>();
  subscribe(listener: (signal: Signal, audience: Audience) => void) {
    this.#listeners.add(listener);
    return () => void this.#listeners.delete(listener);
  }
  publish(signal: Signal, audience: Audience = {}) {
    for (const listener of this.#listeners) listener(signal, audience);
  }
}

/** Who may receive a signal. Empty means managers only. */
export type Audience = { userId?: string | null; teamId?: string | null; everyone?: boolean };

export type Core = {
  db: Db;
  vault: Vault;
  log: AccessLog;
  bus: Bus;
  settings: Settings;
  providers: Providers;
  publicUrl: string;
  /** Relay servers for video between networks. Empty means direct connections only. */
  iceServers: RTCIceServer[];
  /** In the demo, an address where the same server treats this PC as being at home. */
  homeUrl: string | null;
  demo: boolean;
  /** The throwaway accounts of a running break-in test. They raise no alerts. Everyone else still does. */
  testers: Set<string>;
  now(): number;
  http: typeof fetch;
};

export function createCore(options: {
  db: Db;
  masterKey: Uint8Array;
  providers: Providers;
  publicUrl: string;
  iceServers?: RTCIceServer[];
  homeUrl?: string | null;
  demo?: boolean;
  settings?: Partial<Settings>;
  now?: () => number;
  http?: typeof fetch;
}): Core {
  const { db } = options;
  const now = options.now ?? Date.now;
  db.exec(SCHEMA);
  const vault = new Vault(options.masterKey);
  const saved = db.get<{ value: string }>(`SELECT value FROM settings WHERE key = 'settings'`);
  const stored = saved ? (JSON.parse(saved.value) as Partial<Settings>) : {};
  return {
    db,
    vault,
    log: new AccessLog(db, vault.logKey, now),
    bus: new Bus(),
    settings: { ...DEFAULT_SETTINGS, ...options.settings, ...stored },
    providers: options.providers,
    publicUrl: options.publicUrl,
    iceServers: options.iceServers ?? [],
    homeUrl: options.homeUrl ?? null,
    demo: options.demo ?? false,
    testers: new Set(),
    now,
    http: options.http ?? ((input, init) => fetch(input, init)),
  };
}

export function saveSettings(core: Core, change: Partial<Settings>) {
  Object.assign(core.settings, change);
  core.db.run(
    `INSERT INTO settings (key, value) VALUES ('settings', ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value`,
    JSON.stringify(core.settings),
  );
}

/** A request we understood and turned down. The message is written for the person who will read it. */
export class Refusal extends Error {
  readonly status: 400 | 401 | 403 | 404 | 409 | 413 | 423 | 429;
  readonly code: string;
  constructor(status: Refusal['status'], code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export const MINUTE = 60_000;
export const HOUR = 60 * MINUTE;
export const DAY = 24 * HOUR;

/** Midnight in India. The office works on Indian time whatever the server's clock is set to. */
export function startOfDay(at: number) {
  const offset = 5.5 * HOUR;
  return Math.floor((at + offset) / DAY) * DAY - offset;
}
