import type { Core } from './core.ts';
import { HOUR, MINUTE, Refusal } from './core.ts';
import type { Actor } from './access-log.ts';
import type { Role } from './types.ts';
import { proofText } from './proof.ts';
import { randomToken, sha256Hex } from './vault.ts';

// Four questions, asked in this order on every request for student data:
//   1. Is this coming from the office network?          (address of the TCP connection, and no proxy in between)
//   2. Is this PC registered, and is it really this PC? (signature from a key that cannot leave its browser)
//   3. Who is signed in on it?                          (session tied to that one PC)
//   4. Is this student theirs to see?                   (scope(), in students.ts)

/** What the server knows about a connection. `relayed`: a proxy or tunnel stood in between. `check`: sent by the break-in checks. */
export type Facts = { ip: string; relayed?: boolean; check?: boolean };

export type User = {
  id: string;
  name: string;
  email: string;
  role: Role;
  team_id: string | null;
  team_name: string | null;
  locked: string | null;
  left_at: number | null;
};
export type Device = { id: string; label: string; public_key: string; status: 'pending' | 'active' | 'revoked'; pair_code: string | null; last_seen_at: number | null; last_ip: string | null };
export type Visitor = { ip: string; device: Device; user: User };

const SESSION_MAX = 10 * HOUR;
const SESSION_IDLE = 60 * MINUTE;
const CLOCK_SLACK = 2 * MINUTE;

// ---------- 1. Network ----------

function parseAddress(ip: string): { bits: bigint; size: 32 | 128 } | null {
  const text = ip.toLowerCase().replace(/^::ffff:(?=\d+\.)/, '').replace(/%.*$/, '');
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(text)) {
    const parts = text.split('.').map(Number);
    if (parts.some((n) => n > 255)) return null;
    return { bits: parts.reduce((all, n) => (all << 8n) | BigInt(n), 0n), size: 32 };
  }
  if (!/^[0-9a-f:]+$/.test(text) || !text.includes(':')) return null;
  const [head = '', tail] = text.split('::');
  const left = head ? head.split(':') : [];
  const right = tail ? tail.split(':') : [];
  const gap = tail === undefined ? 0 : 8 - left.length - right.length;
  const groups = [...left, ...Array<string>(Math.max(gap, 0)).fill('0'), ...right];
  if (groups.length !== 8) return null;
  return { bits: groups.reduce((all, g) => (all << 16n) | BigInt(`0x${g || '0'}`), 0n), size: 128 };
}

export function inNetwork(ip: string, network: string) {
  const [base = '', length] = network.split('/');
  const a = parseAddress(ip);
  const b = parseAddress(base);
  if (!a || !b || a.size !== b.size) return false;
  const shift = BigInt(a.size - Number(length ?? a.size));
  return a.bits >> shift === b.bits >> shift;
}

/** A tunnel pointed at the office side by mistake would make the whole internet look local, so relayed requests never count as the office. */
export const isOffice = (core: Core, facts: Facts) => !facts.relayed && core.settings.officeNetworks.some((network) => inNetwork(facts.ip, network));

// ---------- 2. Device ----------

const base64 = (text: string) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));

export class Guard {
  readonly #core: Core;
  readonly #keys = new Map<string, CryptoKey>();
  readonly #nonces = new Map<string, number>();
  readonly #seen = new Map<string, Map<string, number>>();
  readonly #noted = new Map<string, number>();
  readonly #failures = new Map<string, number[]>();

  constructor(core: Core) {
    this.#core = core;
  }

  /** Writes a refusal to the access log, at most once every ten seconds per address and reason, so a flood cannot fill the disk. */
  refuse(facts: Facts, status: Refusal['status'], code: string, message: string, who: Partial<Actor> = {}, detail: Record<string, unknown> = {}): never {
    const now = this.#core.now();
    const key = `${facts.ip}|${code}|${who.userId ?? ''}|${who.deviceId ?? ''}`;
    if (now - (this.#noted.get(key) ?? 0) > 10_000) {
      this.#noted.set(key, now);
      const actor: Actor = { userId: null, name: null, deviceId: null, device: null, ...who, ip: facts.ip };
      this.#core.log.write({ action: `blocked.${code}`, actor, ok: false, detail: facts.check ? { ...detail, check: true } : detail });
      if (code === 'network' && !facts.check) this.#tellOutside(facts);
    }
    throw new Refusal(status, code, message);
  }

  /** The server lives on the office network, so any try from outside is worth a look. Once an hour per address is enough. */
  #tellOutside(facts: Facts) {
    const detail = `Blocked. The address was ${facts.ip}.`;
    const told = this.#core.db.get<{ all: number; same: number }>(
      `SELECT COUNT(*) AS "all", COALESCE(SUM(detail = ?), 0) AS same FROM alerts WHERE kind = 'network' AND at > ?`, detail, this.#core.now() - HOUR,
    )!;
    if (told.same || told.all >= 5) return;
    raiseAlert(this.#core, 'network', `Someone tried to open EduCRM ${facts.relayed ? 'through a proxy or tunnel' : 'from outside the office'}`, detail);
  }

  checkNetwork(facts: Facts, path: string) {
    if (isOffice(this.#core, facts)) return;
    this.refuse(facts, 403, 'network', facts.relayed ? 'Open EduCRM at its own office address, not through a proxy or tunnel.' : 'EduCRM only opens on the office network.', {}, { path });
  }

  findDevice(id: string | undefined) {
    return id ? this.#core.db.get<Device>(`SELECT id, label, public_key, status, pair_code, last_seen_at, last_ip FROM devices WHERE id = ?`, id) : undefined;
  }

  async checkDevice(request: Request, body: string, facts: Facts): Promise<Device> {
    const now = this.#core.now();
    const device = this.findDevice(request.headers.get('x-device') ?? undefined);
    if (!device) this.refuse(facts, 401, 'device', 'This PC is not registered.');
    const who = { deviceId: device.id, device: device.label };
    if (device.status === 'pending') throw new Refusal(401, 'device-pending', 'A manager still needs to approve this PC.');
    if (device.status === 'revoked') this.refuse(facts, 401, 'device-revoked', 'This PC was removed. Ask a manager to register it again.', who);

    const [time = '', nonce = '', signature = ''] = (request.headers.get('x-proof') ?? '').split('.');
    if (!/^\d{13}$/.test(time) || !/^[0-9a-f]{24}$/.test(nonce) || !signature) this.refuse(facts, 401, 'proof', 'This request was not signed by a registered PC.', who);
    if (Math.abs(now - Number(time)) > CLOCK_SLACK) this.refuse(facts, 401, 'clock', "This PC's clock is wrong. Set it to automatic and try again.", who);

    const url = new URL(request.url);
    const text = proofText(request.method, url.pathname + url.search, time, nonce, body);
    if (!(await this.#verify(device, signature, text))) this.refuse(facts, 401, 'proof', 'This request was not signed by a registered PC.', who);

    // Checked after the slow step above, so two copies sent at the same moment cannot both pass.
    if (this.#nonces.has(nonce)) this.refuse(facts, 401, 'replay', 'This request was already used once.', who);
    this.#nonces.set(nonce, now + 2 * CLOCK_SLACK);
    if (now - (device.last_seen_at ?? 0) > MINUTE || device.last_ip !== facts.ip) {
      this.#core.db.run(`UPDATE devices SET last_seen_at = ?, last_ip = ? WHERE id = ?`, now, facts.ip, device.id);
    }
    return device;
  }

  async #verify(device: Device, signature: string, text: string) {
    try {
      let key = this.#keys.get(device.id);
      if (!key) {
        key = await crypto.subtle.importKey('jwk', JSON.parse(device.public_key), { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
        this.#keys.set(device.id, key);
      }
      return await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, key, base64(signature), new TextEncoder().encode(text));
    } catch {
      return false;
    }
  }

  // ---------- 3. Session ----------

  startSession(user: User, device: Device) {
    const token = randomToken();
    const now = this.#core.now();
    this.#core.db.run(`INSERT INTO sessions (token_hash, user_id, device_id, created_at, seen_at) VALUES (?, ?, ?, ?, ?)`, sha256Hex(token), user.id, device.id, now, now);
    this.#core.db.run(`UPDATE devices SET last_user = ? WHERE id = ?`, user.name, device.id);
    return token;
  }

  endSession(token: string) {
    this.#core.db.run(`DELETE FROM sessions WHERE token_hash = ?`, sha256Hex(token));
  }

  checkSession(token: string | undefined, device: Device, facts: Facts): Visitor {
    const { db } = this.#core;
    const now = this.#core.now();
    const hash = token ? sha256Hex(token) : '';
    const session = hash
      ? db.get<{ user_id: string; device_id: string; created_at: number; seen_at: number }>(`SELECT user_id, device_id, created_at, seen_at FROM sessions WHERE token_hash = ?`, hash)
      : undefined;
    if (!session) throw new Refusal(401, 'signin', 'Sign in to continue.');
    const user = this.findUser(session.user_id);
    if (!user) throw new Refusal(401, 'signin', 'Sign in to continue.');
    if (session.device_id !== device.id) {
      this.refuse(facts, 401, 'session', 'This sign-in belongs to another PC.', { userId: user.id, name: user.name, deviceId: device.id, device: device.label });
    }
    if (now - session.created_at > SESSION_MAX || now - session.seen_at > SESSION_IDLE) {
      db.run(`DELETE FROM sessions WHERE token_hash = ?`, hash);
      throw new Refusal(401, 'signin', 'You were signed out after a break. Sign in again.');
    }
    if (user.locked) throw new Refusal(423, 'locked', user.locked);
    if (now - session.seen_at > MINUTE) db.run(`UPDATE sessions SET seen_at = ? WHERE token_hash = ?`, now, hash);
    return { ip: facts.ip, device, user };
  }

  findUser(id: string) {
    return this.#core.db.get<User>(
      `SELECT u.id, u.name, u.email, u.role, u.team_id, t.name AS team_name, u.locked, u.left_at FROM users u LEFT JOIN teams t ON t.id = u.team_id WHERE u.id = ?`,
      id,
    );
  }

  /** Five wrong passwords in 15 minutes and that name on that PC has to wait. */
  tooManyFailures(key: string) {
    const recent = (this.#failures.get(key) ?? []).filter((at) => this.#core.now() - at < 15 * MINUTE);
    this.#failures.set(key, recent);
    return recent.length >= 5;
  }
  noteFailure(key: string) {
    this.#failures.set(key, [...(this.#failures.get(key) ?? []), this.#core.now()]);
  }

  // ---------- Copying a list by hand ----------

  /**
   * Going through student after student, page after page, or number after number is what copying looks like.
   * Each has a ten-minute limit in settings. Past it, the account locks until someone senior has asked why.
   */
  countSeen(visitor: Visitor, how: 'open' | 'list' | 'find', ids: string[]) {
    const now = this.#core.now();
    const key = `${visitor.user.id}|${how}`;
    const seen = this.#seen.get(key) ?? new Map<string, number>();
    for (const [id, at] of seen) if (now - at > 10 * MINUTE) seen.delete(id);
    for (const id of ids) seen.set(id, now);
    this.#seen.set(key, seen);
    const limit = this.#core.settings.limits[how][visitor.user.role];
    if (seen.size <= limit) return;
    this.#seen.delete(key);
    const did = { open: `Opened ${seen.size} students`, list: `Went through lists of ${seen.size} students`, find: `Looked up ${seen.size} numbers or emails` }[how];
    const reason = `${did} in 10 minutes. ${visitor.user.role === 'manager' ? 'Another manager' : 'A team lead or manager'} can unlock this account.`;
    this.#core.db.tx(() => {
      this.#core.db.run(`UPDATE users SET locked = ? WHERE id = ?`, reason, visitor.user.id);
      this.#core.log.write({ action: 'account.locked', actor: actorOf(visitor), ok: false, detail: { how, count: seen.size, limit } });
      raiseAlert(this.#core, 'locked', `${visitor.user.name}'s account is locked`, `${did} in 10 minutes on ${visitor.device.label}.`, visitor.user.id);
    });
    this.#core.bus.publish({ type: 'locked', reason }, { userId: visitor.user.id });
    throw new Refusal(423, 'locked', reason);
  }

  sweep() {
    const now = this.#core.now();
    for (const [nonce, until] of this.#nonces) if (until < now) this.#nonces.delete(nonce);
    for (const [key, at] of this.#noted) if (now - at > MINUTE) this.#noted.delete(key);
  }

  signOutEverywhere(userId: string) {
    this.#core.db.run(`DELETE FROM sessions WHERE user_id = ?`, userId);
  }

  forgetDevice(id: string) {
    this.#keys.delete(id);
    this.#core.db.run(`DELETE FROM sessions WHERE device_id = ?`, id);
  }
}

export const actorOf = (visitor: Visitor): Actor => ({
  userId: visitor.user.id,
  name: visitor.user.name,
  deviceId: visitor.device.id,
  device: visitor.device.label,
  ip: visitor.ip,
});

export function raiseAlert(core: Core, kind: string, title: string, detail: string, userId: string | null = null) {
  if (userId && core.testers.has(userId)) return;
  core.db.run(`INSERT INTO alerts (id, at, kind, title, detail, user_id) VALUES (?, ?, ?, ?, ?, ?)`, `alr_${randomToken(8)}`, core.now(), kind, title, detail, userId);
  core.bus.publish({ type: 'alert', title });
}

// ---------- Passwords ----------

const ROUNDS = 600_000;

async function stretch(password: string, salt: Uint8Array<ArrayBuffer>, rounds: number) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: rounds }, key, 256);
  return btoa(String.fromCharCode(...new Uint8Array(bits)));
}

export async function hashPassword(password: string) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  return `${ROUNDS}$${btoa(String.fromCharCode(...salt))}$${await stretch(password, salt, ROUNDS)}`;
}

export async function checkPassword(password: string, stored: string | null) {
  const [rounds, salt, expected] = (stored ?? '').split('$');
  if (!rounds || !salt || !expected) return false;
  const actual = await stretch(password, base64(salt), Number(rounds));
  let difference = actual.length ^ expected.length;
  for (let i = 0; i < actual.length; i += 1) difference |= actual.charCodeAt(i) ^ expected.charCodeAt(i % expected.length);
  return difference === 0;
}
