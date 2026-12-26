import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto';
import { mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync, gzipSync } from 'node:zlib';

const KEEP = 14;
const keyFrom = (master: Uint8Array) => Buffer.from(hkdfSync('sha256', master, '', 'educrm/backup/v1', 32));

/** A consistent copy of the live database, compressed and sealed with AES-256-GCM. Useless without the master key. */
export function backup(db: { copyTo(path: string): void }, master: Uint8Array, folder: string) {
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  const plain = join(folder, `.copy-${process.pid}.db`);
  const target = join(folder, `educrm-${new Date().toISOString().slice(0, 10)}.backup`);
  try {
    db.copyTo(plain);
    const nonce = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', keyFrom(master), nonce);
    const sealed = Buffer.concat([cipher.update(gzipSync(readFileSync(plain))), cipher.final()]);
    writeFileSync(target, Buffer.concat([nonce, cipher.getAuthTag(), sealed]), { mode: 0o600 });
  } finally {
    rmSync(plain, { force: true });
  }
  const old = readdirSync(folder).filter((name) => /^educrm-.*\.backup$/.test(name)).sort().slice(0, -KEEP);
  for (const name of old) rmSync(join(folder, name));
  return { target, bytes: statSync(target).size };
}

export function restore(file: string, master: Uint8Array, target: string) {
  const sealed = readFileSync(file);
  const decipher = createDecipheriv('aes-256-gcm', keyFrom(master), sealed.subarray(0, 12));
  decipher.setAuthTag(sealed.subarray(12, 28));
  writeFileSync(target, gunzipSync(Buffer.concat([decipher.update(sealed.subarray(28)), decipher.final()])), { mode: 0o600, flag: 'wx' });
}
