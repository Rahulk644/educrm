import { gcm } from '@noble/ciphers/aes.js';
import { hkdf } from '@noble/hashes/hkdf.js';
import { hmac } from '@noble/hashes/hmac.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex, randomBytes, utf8ToBytes } from '@noble/hashes/utils.js';
import type { ContactKind } from './types.ts';

// Three keys come from one master key: contacts, message text and matching each get their own.
// Only src/core/gateway/send.ts may call openContact(). tests/security.test.ts enforces that.

const encode = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes));
const decode = (text: string) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));

function derive(master: Uint8Array, purpose: string) {
  return hkdf(sha256, master, undefined, utf8ToBytes(`educrm/${purpose}/v1`), 32);
}

function seal(key: Uint8Array, plain: string, context: string) {
  const nonce = randomBytes(12);
  const sealed = gcm(key, nonce, utf8ToBytes(context)).encrypt(utf8ToBytes(plain));
  return `${encode(nonce)}.${encode(sealed)}`;
}

function open(key: Uint8Array, sealed: string, context: string) {
  const [nonce, body] = sealed.split('.');
  if (!nonce || !body) throw new Error('Sealed value is malformed');
  return new TextDecoder().decode(gcm(key, decode(nonce), utf8ToBytes(context)).decrypt(decode(body)));
}

export class Vault {
  readonly #contacts: Uint8Array;
  readonly #text: Uint8Array;
  readonly #lookup: Uint8Array;
  /** Key for the access-log chain. */
  readonly logKey: Uint8Array;

  constructor(master: Uint8Array) {
    if (master.length !== 32) throw new Error('The master key must be 32 bytes');
    this.#contacts = derive(master, 'contacts');
    this.#text = derive(master, 'text');
    this.#lookup = derive(master, 'lookup');
    this.logKey = derive(master, 'access-log');
  }

  /** `owner` is the contact's id. It is bound into the ciphertext, so values cannot be swapped between rows. */
  sealContact(value: string, owner: string) {
    return seal(this.#contacts, value, `contact:${owner}`);
  }
  openContact(sealed: string, owner: string) {
    return open(this.#contacts, sealed, `contact:${owner}`);
  }

  sealText(value: string, owner: string) {
    return seal(this.#text, value, `text:${owner}`);
  }
  openText(sealed: string, owner: string) {
    return open(this.#text, sealed, `text:${owner}`);
  }

  /** Same contact in, same hash out, so we can match a caller to a student without storing the number readably. */
  lookup(kind: ContactKind, value: string) {
    return bytesToHex(hmac(sha256, this.#lookup, utf8ToBytes(`${kind}:${value}`)));
  }
}

export const sha256Hex = (value: string | Uint8Array) =>
  bytesToHex(sha256(typeof value === 'string' ? utf8ToBytes(value) : value));

export function randomToken(bytes = 32) {
  return bytesToHex(randomBytes(bytes));
}

const ALPHABET = 'abcdefghjkmnpqrstvwxyz23456789';
export function newId(prefix: string) {
  return `${prefix}_${Array.from(randomBytes(14), (b) => ALPHABET[b % ALPHABET.length]).join('')}`;
}

/** Codes people read aloud: no 0/O or 1/I. */
export function spokenCode() {
  const chars = '23456789ABCDEFGHJKMNPQRSTVWXYZ';
  const pick = Array.from(randomBytes(6), (b) => chars[b % chars.length]).join('');
  return `${pick.slice(0, 3)}-${pick.slice(3)}`;
}
