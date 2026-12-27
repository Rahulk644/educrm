import { randomBytes } from 'node:crypto';
import { openDb } from '../src/server/sqlite.ts';
import type { Settings } from '../src/core/core.ts';
import { createCore } from '../src/core/core.ts';
import { asRead, proofText } from '../src/core/proof.ts';
import { start } from '../src/core/start.ts';
import { createSimulator, demoProviders } from '../src/core/demo/simulator.ts';
import { demoPhone, seed } from '../src/core/demo/seed.ts';
import { randomToken } from '../src/core/vault.ts';

export const OFFICE = '192.168.1.50';
export const HOME = '49.36.112.8';

export async function office(options: { students?: number; settings?: Partial<Settings> } = {}) {
  const db = openDb(':memory:');
  let offset = 0;
  const providers = demoProviders(() => randomToken(16));
  let sim: ReturnType<typeof createSimulator> | undefined;
  const core = createCore({
    db, masterKey: new Uint8Array(randomBytes(32)), providers, publicUrl: 'http://gateway.test', demo: true, settings: options.settings,
    now: () => Date.now() + offset, http: (input, init) => sim!.http(input, init),
  });
  await seed(core, { students: options.students ?? 60 });
  const running = start(core, { setupCode: 'SET-UP1' });
  running.stop();
  const toGateway = async (request: Request) => running.gateway.app.fetch(request, { ip: '203.0.113.9' });
  sim = createSimulator(core, toGateway);
  return { ...running, sim, toGateway, db, wait: (ms: number) => void (offset += ms) };
}
export type Office = Awaited<ReturnType<typeof office>>;

/** A PC with its own key, exactly as the browser makes one. */
export class Pc {
  id = '';
  token = '';
  ip = OFFICE;
  readonly #o: Office;
  #keys!: CryptoKeyPair;
  constructor(o: Office) {
    this.#o = o;
  }
  async register(label = 'Test PC', extra: object = {}) {
    this.#keys = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign', 'verify']);
    const publicKey = await crypto.subtle.exportKey('jwk', this.#keys.publicKey);
    const response = await this.raw('POST', '/api/devices/request', JSON.stringify({ label, publicKey, ...extra }), {});
    const answer = (await response.json()) as { id: string; pairCode: string | null };
    this.id = answer.id;
    return { status: response.status, ...answer };
  }
  approve() {
    this.#o.db.run(`UPDATE devices SET status = 'active' WHERE id = ?`, this.id);
    return this;
  }
  async signIn(userId: string) {
    const answer = await this.post('/api/demo/sign-in', { userId });
    this.token = (answer.body as { token: string }).token;
    return this;
  }
  async proof(method: string, path: string, body = '', time = this.#o.core.now()) {
    const nonce = randomToken(12);
    const signature = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, this.#keys.privateKey, new TextEncoder().encode(proofText(method, asRead(path), String(time), nonce, body)));
    return { 'x-device': this.id, 'x-proof': `${time}.${nonce}.${Buffer.from(signature).toString('base64')}`, authorization: `Bearer ${this.token}` };
  }
  async raw(method: string, path: string, body: string | undefined, headers: Record<string, string>) {
    return this.#o.office.app.fetch(new Request(`http://office${path}`, { method, body, headers }), { ip: this.ip });
  }
  async send<T = unknown>(method: string, path: string, body?: object, headers?: Record<string, string>) {
    const text = body ? JSON.stringify(body) : '';
    const response = await this.raw(method, path, body ? text : undefined, headers ?? (await this.proof(method, path, text)));
    const answer = await response.text();
    return { status: response.status, text: answer, body: JSON.parse(answer || 'null') as T, code: (JSON.parse(answer || '{}') as { code?: string }).code };
  }
  get = <T = unknown>(path: string) => this.send<T>('GET', path);
  post = <T = unknown>(path: string, body: object = {}) => this.send<T>('POST', path, body);
}

export async function pc(o: Office, userId?: string) {
  const one = new Pc(o);
  await one.register();
  one.approve();
  if (userId) await one.signIn(userId);
  return one;
}

export { demoPhone };
export const pause = (ms: number) => new Promise((done) => setTimeout(done, ms));
