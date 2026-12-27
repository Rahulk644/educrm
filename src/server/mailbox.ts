import { ImapFlow } from 'imapflow';
import { simpleParser } from 'mailparser';
import { createTransport } from 'nodemailer';
import type { Mailbox } from '../core/core.ts';
import { MINUTE } from '../core/core.ts';
import type { Mail } from '../core/gateway/email.ts';
import { randomToken } from '../core/vault.ts';

const { env } = process;

/** Sends through the office's existing mailbox. */
export function smtpMailbox(): Mailbox {
  const transport = createTransport({
    host: env.SMTP_HOST, port: Number(env.SMTP_PORT ?? 465), secure: (env.SMTP_SECURE ?? '1') === '1',
    auth: { user: env.MAIL_ADDRESS, pass: env.MAIL_PASSWORD },
    ...(env.SMTP_ALLOW_PLAIN === '1' ? { ignoreTLS: true } : {}),
  });
  return {
    address: env.MAIL_ADDRESS!,
    webhookSecret: env.MAIL_WEBHOOK_SECRET ?? randomToken(24),
    send: async (mail) => void (await transport.sendMail({ from: env.MAIL_ADDRESS, to: mail.to, subject: mail.subject, text: mail.text, messageId: mail.messageId, inReplyTo: mail.inReplyTo, references: mail.inReplyTo })),
  };
}

type Take = (channel: 'email', raw: string) => Promise<unknown>;

/**
 * Reads the mailbox from inside the office. The connection goes out, so email needs no public address at all.
 * The mail host says when something arrives (IMAP IDLE). Every five minutes we also look for ourselves.
 */
export async function watchMailbox(take: Take, stop: AbortSignal) {
  let wait = 2000;
  while (!stop.aborted) {
    const client = new ImapFlow({
      host: env.IMAP_HOST!, port: Number(env.IMAP_PORT ?? 993), secure: (env.IMAP_SECURE ?? '1') === '1',
      auth: { user: env.MAIL_ADDRESS!, pass: env.MAIL_PASSWORD! }, logger: false, maxIdleTime: 5 * MINUTE,
    });
    let arrived = () => undefined as void;
    client.on('exists', () => arrived());
    client.on('error', () => undefined); // The loop below reconnects.
    const close = () => void client.logout().catch(() => client.close());
    stop.addEventListener('abort', close);
    try {
      await client.connect();
      const lock = await client.getMailboxLock('INBOX');
      try {
        wait = 2000;
        while (!stop.aborted) {
          const next = new Promise<void>((done) => (arrived = done)); // set before reading, so mail that lands meanwhile is not missed
          await readNew(client, take);
          await Promise.race([next, client.idle()]);
        }
      } finally {
        lock.release();
      }
    } catch (error) {
      if (!stop.aborted) console.error(`Mailbox: ${error instanceof Error ? error.message : String(error)}. Trying again in ${Math.round(wait / 1000)} s`);
    }
    stop.removeEventListener('abort', close);
    await new Promise((done) => setTimeout(done, wait));
    wait = Math.min(wait * 2, 60_000);
  }
}

async function readNew(client: ImapFlow, take: Take) {
  const unread = await client.search({ seen: false }, { uid: true });
  for (const uid of unread || []) {
    const message = await client.fetchOne(String(uid), { source: true }, { uid: true });
    if (!message || !message.source) continue;
    const mail = await simpleParser(message.source);
    const from = mail.from?.value[0];
    // Newsletters and bounces are not students.
    const automatic = mail.headers.has('list-unsubscribe') || /^(auto|bulk)/i.test(String(mail.headers.get('auto-submitted') ?? '')) || /mailer-daemon|no-?reply/i.test(from?.address ?? '');
    if (from?.address && !automatic) {
      await take('email', JSON.stringify({
        FromFull: { Email: from.address, Name: from.name }, Subject: mail.subject, TextBody: mail.text, MessageID: mail.messageId ?? `uid-${uid}`, Date: mail.date?.toISOString(),
      } satisfies Mail));
    }
    await client.messageFlagsAdd(String(uid), ['\\Seen'], { uid: true });
  }
}
