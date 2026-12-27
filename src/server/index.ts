import { X509Certificate } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:https';
import type { IncomingMessage } from 'node:http';
import { createServer as createTcpServer } from 'node:net';
import { join } from 'node:path';
import { serve } from '@hono/node-server';
import { Hono } from 'hono';
import { createCore } from '../core/core.ts';
import { DAY, HOUR, startOfDay } from '../core/core.ts';
import { addTestLogins } from '../core/demo/logins.ts';
import { seed } from '../core/demo/seed.ts';
import { createSimulator } from '../core/demo/simulator.ts';
import type { Facts } from '../core/guard.ts';
import { start } from '../core/start.ts';
import { spokenCode } from '../core/vault.ts';
import { backup } from './backup.ts';
import { dataDir, demo, env, masterKey, ports, providers, publicUrl, tlsFiles } from './config.ts';
import { watchMailbox } from './mailbox.ts';
import { openDb } from './sqlite.ts';
import { staticFiles } from './static.ts';

const host = env.OFFICE_HOST ?? (demo ? '127.0.0.1' : '0.0.0.0');
const gatewayHost = env.GATEWAY_HOST ?? '127.0.0.1';

// Ports first, so a second copy started by mistake says so and touches nothing.
const problemWith = (port: number, at: string) =>
  new Promise<string | null>((done) => {
    const probe = createTcpServer().once('error', (e: NodeJS.ErrnoException) => done(e.code ?? e.message)).listen(port, at, () => probe.close(() => done(null)));
  });
for (const [name, port, at] of [['OFFICE_PORT', ports.office, host], ['GATEWAY_PORT', ports.gateway, gatewayHost], ...(demo ? [['HOME_PORT', ports.home, '127.0.0.1'] as const] : [])] as const) {
  const problem = await problemWith(port, at);
  if (!problem) continue;
  console.error(problem === 'EADDRINUSE' ? `\nPort ${port} is already in use. If EduCRM is running in another window, close it there. If not, set ${name} to another number in .env.\n` : `\nCannot open port ${port} on ${at}: ${problem}. ${name} and ${name.replace('PORT', 'HOST')} are set in .env.\n`);
  process.exit(1);
}

// The made-up office starts afresh each time, so its "waiting 18 min" is true. Only ever its own folder, never one named in .env.
if (demo && !env.EDUCRM_DATA && !process.argv.includes('--keep')) rmSync(dataDir, { recursive: true, force: true });
mkdirSync(dataDir, { recursive: true, mode: 0o700 });
const db = openDb(join(dataDir, 'educrm.db'));
const master = masterKey();

let simulated: typeof fetch | undefined;
const core = createCore({
  db, masterKey: master, providers: providers(), publicUrl, demo,
  homeUrl: demo ? `http://localhost:${ports.home}` : null,
  iceServers: env.ICE_SERVERS ? (JSON.parse(env.ICE_SERVERS) as RTCIceServer[]) : [],
  http: (input, init) => (simulated ?? fetch)(input, { signal: AbortSignal.timeout(15_000), ...init }),
});

const people = () => db.get<{ n: number }>(`SELECT COUNT(*) AS n FROM users`)!.n;
if (demo && !people()) {
  await seed(core, { students: Number(env.DEMO_STUDENTS ?? 420) });
  await addTestLogins(core);
}
if (!demo && !people()) {
  console.error('\nNobody can sign in yet. Run "npm run setup" first.\n');
  process.exit(1);
}

const active = db.get<{ n: number }>(`SELECT COUNT(*) AS n FROM devices WHERE status = 'active' AND approved_by != 'Seed'`)!.n;
const setupCode = active ? null : (env.SETUP_CODE ?? spokenCode());
const { gateway, office, stop } = start(core, { setupCode });

// ---------- What each listener serves ----------

const isolation = { 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer', 'cross-origin-opener-policy': 'same-origin' };
const officeFiles = staticFiles('dist/office', 'index.html', {
  ...isolation,
  'x-frame-options': 'DENY',
  'permissions-policy': 'camera=(self), microphone=(self), geolocation=(), display-capture=(), usb=(), serial=()',
  // The screens can talk to this server and nowhere else, so even a bad browser script has nowhere to send data.
  'content-security-policy': `default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'self'${demo ? ` ${publicUrl}` : ''}; media-src 'self' blob:; base-uri 'none'; form-action 'self'; frame-ancestors 'none'`,
});
const studentFiles = staticFiles('dist/public', 'student.html', {
  ...isolation,
  'permissions-policy': 'camera=(self), microphone=(self), geolocation=()',
  'content-security-policy': `default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'self'; media-src 'self' blob:; base-uri 'none'; form-action 'self'`,
});

const officeSide = new Hono<{ Bindings: Facts }>();
officeSide.get('/config.js', (c) => c.body(`globalThis.EDUCRM_PUBLIC_URL=${JSON.stringify(demo ? publicUrl : '')}`, 200, { 'content-type': 'text/javascript', 'cache-control': 'no-store' }));
officeSide.all('/api/*', (c) => office.app.fetch(c.req.raw, c.env));
if (demo) {
  const simulator = createSimulator(core, async (request) => gateway.app.fetch(request, { ip: '127.0.0.1' }));
  simulated = simulator.http;
  officeSide.all('/sim/*', (c) => simulator.sim.fetch(c.req.raw, c.env));
}
officeSide.get('*', (c) => officeFiles(c.req.path));

const publicSide = new Hono<{ Bindings: Facts }>();
publicSide.all('/gw/*', (c) => gateway.app.fetch(c.req.raw, c.env));
publicSide.get('/widget.js', (c) => c.body(readFileSync('src/student/widget.js', 'utf8').replace('__GATEWAY__', publicUrl), 200, { 'content-type': 'text/javascript' }));
publicSide.get('*', (c) => studentFiles(c.req.path));

// ---------- Listeners ----------

type Incoming = { incoming: IncomingMessage };
const secure = existsSync(tlsFiles.cert) && existsSync(tlsFiles.key) ? { cert: readFileSync(tlsFiles.cert), key: readFileSync(tlsFiles.key) } : null;
const tls = secure ? { createServer, serverOptions: secure } : {};

// The address comes from the TCP connection itself. No header can change it.
const address = (raw: unknown): Facts => ({ ip: (raw as Incoming).incoming.socket.remoteAddress ?? '' });
const servers = [
  serve({ fetch: (request, raw) => officeSide.fetch(request, address(raw)), port: ports.office, hostname: host, ...tls }),
  serve({ fetch: (request, raw) => publicSide.fetch(request, address(raw)), port: ports.gateway, hostname: gatewayHost }),
];
// Demo only: the same office app, told that every visitor is on home broadband. It can only refuse.
if (demo) servers.push(serve({ fetch: (request) => officeSide.fetch(request, { ip: '49.36.112.8' }), port: ports.home, hostname: '127.0.0.1' }));

const stopping = new AbortController();
if (env.IMAP_HOST && !core.providers.simulated.includes('email')) void watchMailbox(gateway.takeOne, stopping.signal);

const backupDir = env.BACKUP_DIR || join(dataDir, 'backups');
const nightly = () => {
  const next = startOfDay(core.now()) + 2 * HOUR;
  setTimeout(() => {
    try {
      const { target } = backup(db, master, backupDir);
      core.log.write({ action: 'backup.saved', actor: { userId: null, name: null, deviceId: null, device: null, ip: null }, detail: { file: target.split(/[\\/]/).at(-1) } });
    } catch (error) {
      console.error('Backup failed:', error);
    }
    nightly();
  }, (next > core.now() ? next : next + DAY) - core.now()).unref();
};
if (!demo) nightly();

const certificate = secure && new X509Certificate(secure.cert);
const name = host !== '0.0.0.0' ? host : (/(?:IP Address|DNS):([^,\s]+)/.exec(certificate?.subjectAltName ?? '')?.[1] ?? 'localhost');
const base = `${secure ? 'https' : 'http'}://${name === '127.0.0.1' ? 'localhost' : name}:${ports.office}`;
console.log(`
  EduCRM is running${demo ? ' (demo with made-up students)' : ''}.

  Office screens    ${base}${setupCode ? `/?setup=${setupCode}` : ''}
  Students and providers    ${publicUrl}${demo ? `\n  Same PC, but "at home"    http://localhost:${ports.home}` : ''}
${setupCode ? `\n  Open the first address on the PC that should be registered first. Setup code: ${setupCode}\n` : ''}`);
if (!demo && !secure) console.log('  Browsers register a PC only over https or on localhost. Run "npm run setup" to make a certificate.\n');
if (certificate && Date.parse(certificate.validTo) - Date.now() < 30 * DAY) console.log(`  The certificate ends on ${certificate.validTo}. Run "npm run setup" to renew it.\n`);

const close = () => {
  stopping.abort();
  stop();
  for (const server of servers) {
    server.close();
    if ('closeAllConnections' in server) server.closeAllConnections();
  }
  db.close();
  process.exit(0);
};
process.on('SIGINT', close);
process.on('SIGTERM', close);
