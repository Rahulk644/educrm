import type { Inbound } from './receive.ts';

/** Keeps what the student typed and drops the quoted thread below it. */
export function newText(body: string) {
  const lines = body.replace(/\r/g, '').split('\n');
  const quote = lines.findIndex((line) => /^>/.test(line) || /^On .+ wrote:$/.test(line.trim()) || /^-{2,}\s*Original Message/i.test(line) || /^_{10,}$/.test(line));
  return (quote > 0 ? lines.slice(0, quote) : lines).join('\n').trim();
}

/** Accepts the JSON an inbound-mail service posts (Postmark's field names). The office server also reads the mailbox directly over IMAP. */
export function parse(body: string): Inbound | null {
  const mail = JSON.parse(body) as { FromFull?: { Email?: string; Name?: string }; Subject?: string; TextBody?: string; StrippedTextReply?: string; MessageID?: string };
  if (!mail.FromFull?.Email || !mail.MessageID) return null;
  return {
    channel: 'email',
    kind: 'message',
    providerId: mail.MessageID,
    email: mail.FromFull.Email,
    name: mail.FromFull.Name || undefined,
    text: newText(mail.StrippedTextReply || mail.TextBody || '') || '(No text)',
    meta: { subject: mail.Subject ?? '' },
  };
}
