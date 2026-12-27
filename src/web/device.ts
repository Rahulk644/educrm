import { bytesToHex, randomBytes } from '@noble/hashes/utils.js';
import { asRead, proofText } from '../core/proof.ts';

// This PC's identity: a signing key made by the browser and marked "not extractable", so no script,
// extension or person can read it out. Every request is signed with it.

type Saved = { id: string; label: string; key: CryptoKey; token: string };

let device: Saved | null = null;

function store<T>(mode: IDBTransactionMode, work: (s: IDBObjectStore) => IDBRequest<T>): Promise<T | undefined> {
  return new Promise((resolve) => {
    try {
      const open = indexedDB.open('educrm', 1);
      open.onupgradeneeded = () => open.result.createObjectStore('pc');
      open.onerror = () => resolve(undefined);
      open.onsuccess = () => {
        const request = work(open.result.transaction('pc', mode).objectStore('pc'));
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => resolve(undefined);
      };
    } catch {
      resolve(undefined); // Private windows may refuse storage. The PC then stays registered until the tab closes.
    }
  });
}

export async function loadDevice() {
  device ??= (await store<Saved | undefined>('readonly', (s) => s.get('this'))) ?? null;
  return device;
}

const save = () => store('readwrite', (s) => s.put(device, 'this'));

export async function createKey() {
  const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign', 'verify']);
  return { key: pair.privateKey, publicKey: await crypto.subtle.exportKey('jwk', pair.publicKey) };
}

export async function rememberDevice(id: string, label: string, key: CryptoKey) {
  device = { id, label, key, token: '' };
  await save();
}
export async function rememberToken(token: string) {
  if (!device) return;
  device = { ...device, token };
  await save();
}
export async function forgetDevice() {
  device = null;
  await store('readwrite', (s) => s.delete('this'));
}
export const hasToken = () => Boolean(device?.token);

export async function signedHeaders(method: string, path: string, body: string): Promise<Record<string, string>> {
  if (!device) return {};
  const time = String(Date.now());
  const nonce = bytesToHex(randomBytes(12));
  const signature = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, device.key, new TextEncoder().encode(proofText(method, asRead(path), time, nonce, body)));
  return {
    'x-device': device.id,
    'x-proof': `${time}.${nonce}.${btoa(String.fromCharCode(...new Uint8Array(signature)))}`,
    ...(device.token ? { authorization: `Bearer ${device.token}` } : {}),
  };
}
