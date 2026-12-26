import { randomBytes } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Channel } from '../core/types.ts';
import type { Providers } from '../core/core.ts';
import { demoProviders } from '../core/demo/simulator.ts';
import { randomToken } from '../core/vault.ts';
import { smtpMailbox } from './mailbox.ts';

export const env = process.env;
export const demo = process.argv.includes('--demo') || env.EDUCRM_DEMO === '1';
export const dataDir = env.EDUCRM_DATA ?? (demo ? 'data/demo' : 'data');
export const ports = { office: Number(env.OFFICE_PORT ?? 4000), gateway: Number(env.GATEWAY_PORT ?? 4001), home: Number(env.HOME_PORT ?? 4002) };
export const publicUrl = (env.PUBLIC_URL ?? `http://localhost:${ports.gateway}`).replace(/\/$/, '');

/** Your own certificate if you set one in .env, otherwise the one "npm run setup" made. */
export const tlsFiles = { cert: env.TLS_CERT || join(dataDir, 'tls', 'educrm.crt'), key: env.TLS_KEY || join(dataDir, 'tls', 'educrm.key') };

/** One 32-byte key opens everything. It sits beside the database only until you move it to an environment variable or a USB key. */
export function masterKey() {
  if (env.EDUCRM_MASTER_KEY) return new Uint8Array(Buffer.from(env.EDUCRM_MASTER_KEY, 'hex'));
  const path = join(dataDir, 'master.key');
  if (!existsSync(path)) {
    mkdirSync(dataDir, { recursive: true, mode: 0o700 });
    writeFileSync(path, randomBytes(32).toString('hex'), { mode: 0o600 });
    chmodSync(path, 0o600);
  }
  return new Uint8Array(Buffer.from(readFileSync(path, 'utf8').trim(), 'hex'));
}

/** Real accounts for the channels set up in .env. In the demo the rest are simulated; in an office they are switched off. */
export function providers(): Providers {
  const stand = demoProviders(() => randomToken(16));
  const has = (...names: string[]) => names.every((name) => env[name]);
  const real: Partial<Providers> = {};
  const live = new Set<Channel>();
  if (has('WHATSAPP_PHONE_NUMBER_ID', 'WHATSAPP_TOKEN', 'WHATSAPP_APP_SECRET', 'WHATSAPP_VERIFY_TOKEN')) {
    live.add('whatsapp');
    real.whatsapp = {
      base: env.WHATSAPP_API_BASE ?? 'https://graph.facebook.com/v26.0',
      phoneNumberId: env.WHATSAPP_PHONE_NUMBER_ID!, token: env.WHATSAPP_TOKEN!, appSecret: env.WHATSAPP_APP_SECRET!, verifyToken: env.WHATSAPP_VERIFY_TOKEN!,
    };
  }
  if (has('EXOTEL_SID', 'EXOTEL_API_KEY', 'EXOTEL_API_TOKEN', 'EXOTEL_CALLER_ID', 'EXOTEL_WEBHOOK_SECRET')) {
    live.add('call').add('sms');
    real.exotel = {
      base: env.EXOTEL_API_BASE ?? 'https://api.in.exotel.com', sid: env.EXOTEL_SID!, key: env.EXOTEL_API_KEY!, token: env.EXOTEL_API_TOKEN!, callerId: env.EXOTEL_CALLER_ID!,
      smsFrom: env.EXOTEL_SMS_FROM ?? '', dltEntityId: env.EXOTEL_DLT_ENTITY_ID ?? '', webhookSecret: env.EXOTEL_WEBHOOK_SECRET!,
    };
  }
  if (has('MAIL_ADDRESS', 'MAIL_PASSWORD', 'SMTP_HOST')) {
    live.add('email');
    real.mailbox = smtpMailbox();
  }
  const rest = (['whatsapp', 'call', 'sms', 'email'] as Channel[]).filter((channel) => !live.has(channel));
  return { ...stand, ...real, simulated: demo ? rest : [], off: demo ? [] : rest };
}
