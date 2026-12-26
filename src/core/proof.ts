import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex, utf8ToBytes } from '@noble/hashes/utils.js';

/** What a PC signs for each request. The body goes in as a hash, so nothing can be changed on the way. */
export const proofText = (method: string, pathAndQuery: string, time: string, nonce: string, body: string) =>
  [method.toUpperCase(), pathAndQuery, time, nonce, bytesToHex(sha256(utf8ToBytes(body)))].join('\n');
