import { hmac } from '@noble/hashes/hmac.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex, utf8ToBytes } from '@noble/hashes/utils.js';
import type { Db } from './db.ts';
import type { ChainCheck } from './types.ts';

export type Actor = { userId: string | null; name: string | null; deviceId: string | null; device: string | null; ip: string | null };
export const SYSTEM: Actor = { userId: null, name: null, deviceId: null, device: null, ip: null };

type Entry = {
  seq: number;
  at: number;
  user_id: string | null;
  who: string | null;
  device_id: string | null;
  device: string | null;
  ip: string | null;
  action: string;
  student_id: string | null;
  ok: number;
  detail: string;
  prev: string;
  hash: string;
};

const GENESIS = '0'.repeat(64);

/**
 * Who saw or did what, in order. Each entry's hash covers the entry and the hash before it, using a key
 * that is not in the database. Change, remove or reorder any row and every later hash stops matching.
 * A seal on the last entry shows when the newest ones have been cut off.
 */
export class AccessLog {
  readonly #db: Db;
  readonly #key: Uint8Array;
  readonly #now: () => number;

  constructor(db: Db, key: Uint8Array, now: () => number) {
    this.#db = db;
    this.#key = key;
    this.#now = now;
  }

  write(entry: { action: string; actor: Actor; studentId?: string | null; ok?: boolean; detail?: Record<string, unknown>; at?: number }) {
    return this.#db.tx(() => {
      const last = this.#db.get<{ seq: number; hash: string }>(`SELECT seq, hash FROM access_log ORDER BY seq DESC LIMIT 1`);
      const row = {
        seq: (last?.seq ?? 0) + 1,
        at: entry.at ?? this.#now(),
        user_id: entry.actor.userId,
        who: entry.actor.name,
        device_id: entry.actor.deviceId,
        device: entry.actor.device,
        ip: entry.actor.ip,
        action: entry.action,
        student_id: entry.studentId ?? null,
        ok: entry.ok === false ? 0 : 1,
        detail: JSON.stringify(entry.detail ?? {}),
        prev: last?.hash ?? GENESIS,
      };
      const hash = this.#hash(row);
      this.#db.run(
        `INSERT INTO access_log (seq, at, user_id, who, device_id, device, ip, action, student_id, ok, detail, prev, hash)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        row.seq, row.at, row.user_id, row.who, row.device_id, row.device, row.ip, row.action, row.student_id, row.ok, row.detail, row.prev,
        hash,
      );
      this.#db.run(`INSERT INTO access_log_end (id, seal) VALUES (1, ?) ON CONFLICT (id) DO UPDATE SET seal = excluded.seal`, this.#seal(hash));
      return row.seq;
    });
  }

  #hash(row: Omit<Entry, 'hash'>) {
    const parts = [row.seq, row.at, row.user_id, row.who, row.device_id, row.device, row.ip, row.action, row.student_id, row.ok, row.detail, row.prev];
    return bytesToHex(hmac(sha256, this.#key, utf8ToBytes(JSON.stringify(parts))));
  }

  #seal(hash: string) {
    return bytesToHex(hmac(sha256, this.#key, utf8ToBytes(`end:${hash}`)));
  }

  /** Recomputes the whole chain, a page at a time. */
  verify(): ChainCheck {
    const started = performance.now();
    let prev = GENESIS;
    let entries = 0;
    let after = 0;
    for (;;) {
      const page = this.#db.all<Entry>(`SELECT * FROM access_log WHERE seq > ? ORDER BY seq LIMIT 2000`, after);
      if (!page.length) break;
      const broken = this.check(page, prev, after + 1);
      if (broken !== null) return { ok: false, entries, firstBad: broken, head: prev, ms: Math.round(performance.now() - started) };
      const last = page.at(-1)!;
      prev = last.hash;
      after = last.seq;
      entries += page.length;
    }
    const end = this.#db.get<{ seal: string }>(`SELECT seal FROM access_log_end`);
    const whole = entries === 0 ? !end : end?.seal === this.#seal(prev);
    return { ok: whole, entries, firstBad: whole ? null : after + 1, head: prev, ms: Math.round(performance.now() - started) };
  }

  /** Returns the first entry that does not fit, or null when all of them do. */
  check(entries: Entry[], prev: string, firstSeq: number): number | null {
    let expected = firstSeq;
    for (const entry of entries) {
      if (entry.seq !== expected || entry.prev !== prev || entry.hash !== this.#hash(entry)) return expected;
      prev = entry.hash;
      expected += 1;
    }
    return null;
  }

  tail(count: number) {
    return this.#db.all<Entry>(`SELECT * FROM (SELECT * FROM access_log ORDER BY seq DESC LIMIT ?) ORDER BY seq`, count);
  }
}
