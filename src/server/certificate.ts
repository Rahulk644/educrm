import { generateKeyPairSync, randomBytes, sign } from 'node:crypto';
import { isIPv4 } from 'node:net';

// A certificate for this one server, so office PCs can reach it over https without a domain name, a purchase or
// an outside authority. It is marked "not an authority", so trusting it vouches for no other website.

const DAYS = 825; // the longest that every browser accepts

function tlv(tag: number, ...parts: Uint8Array[]) {
  const body = Buffer.concat(parts);
  const size = body.length < 128 ? [body.length] : body.length < 256 ? [0x81, body.length] : [0x82, body.length >> 8, body.length & 255];
  return Buffer.concat([Buffer.from([tag, ...size]), body]);
}
const sequence = (...parts: Uint8Array[]) => tlv(0x30, ...parts);
const oid = (hex: string) => tlv(0x06, Buffer.from(hex, 'hex'));
const time = (at: number) => tlv(0x17, Buffer.from(`${new Date(at).toISOString().replace(/\D/g, '').slice(2, 14)}Z`));
const extension = (id: string, value: Uint8Array, critical = false) => sequence(oid(id), ...(critical ? [Buffer.from('0101ff', 'hex')] : []), tlv(0x04, value));
const pem = (name: string, der: Uint8Array) => `-----BEGIN ${name}-----\n${Buffer.from(der).toString('base64').match(/.{1,64}/g)!.join('\n')}\n-----END ${name}-----\n`;

const ECDSA_SHA256 = sequence(oid('2a8648ce3d040302'));

/** `address` is what people type into the browser: the server's office IP address or its name on the network. */
export function createCertificate(address: string, now = Date.now()) {
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const name = sequence(tlv(0x31, sequence(oid('550403'), tlv(0x0c, Buffer.from(`EduCRM at ${address}`)))));
  const reachedAt = [address, 'localhost'].map((host) => (isIPv4(host) ? tlv(0x87, Buffer.from(host.split('.').map(Number))) : tlv(0x82, Buffer.from(host))));
  const facts = sequence(
    tlv(0xa0, tlv(0x02, Buffer.from([2]))), // X.509 version 3
    tlv(0x02, Buffer.from([1, ...randomBytes(15)])),
    ECDSA_SHA256,
    name,
    sequence(time(now - 86_400_000), time(now + DAYS * 86_400_000)),
    name,
    publicKey.export({ type: 'spki', format: 'der' }),
    tlv(0xa3, sequence(
      extension('551d13', sequence(), true), // not an authority
      extension('551d0f', Buffer.from('03020780', 'hex'), true), // may sign a handshake
      extension('551d25', sequence(oid('2b06010505070301'))), // as a web server
      extension('551d11', sequence(...reachedAt)),
    )),
  );
  const signature = sign('sha256', facts, privateKey);
  return {
    cert: pem('CERTIFICATE', sequence(facts, ECDSA_SHA256, tlv(0x03, Buffer.from([0]), signature))),
    key: privateKey.export({ type: 'pkcs8', format: 'pem' }) as string,
  };
}
