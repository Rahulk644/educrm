import { hmac } from '@noble/hashes/hmac.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex, utf8ToBytes } from '@noble/hashes/utils.js';

export const sign = (secret: string, body: string) => bytesToHex(hmac(sha256, utf8ToBytes(secret), utf8ToBytes(body)));

/** Compares in constant time, so a wrong guess gives away nothing about how close it was. */
export function same(a: string, b: string) {
  let difference = a.length ^ b.length;
  for (let i = 0; i < a.length; i += 1) difference |= a.charCodeAt(i) ^ b.charCodeAt(i % Math.max(b.length, 1));
  return difference === 0;
}

/** `retry` is false when trying again would fail the same way. */
export class ProviderError extends Error {
  readonly retry: boolean;
  constructor(message: string, retry: boolean) {
    super(message);
    this.retry = retry;
  }
}
