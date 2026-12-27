import type { Inbound } from './receive.ts';

/** Keeps what the student typed and drops the quoted thread below it. */
function newText(body: string) {
  const lines = body.replace(/\r/g, '').split('\n');
  const quote = lines.findIndex((line) => /^>/.test(line) || /^On .+ wrote:$/.test(line.trim()) || /^-{2,}\s*Original Message/i.test(line) || /^_{10,}$/.test(line));
  return (quote > 0 ? lines.slice(0, quote) : lines).join('\n').trim();
}

/** One mail as an inbound-mail service posts it (Postmark's field names). Mail read from the office mailbox over IMAP takes the same shape. */
export type Mail = { FromFull?: { Email?: string; Name?: string }; Subject?: string; TextBody?: string; StrippedTextReply?: string; MessageID?: string; Date?: string };

export function parse(body: string): Inbound | null {
  const mail = JSON.parse(body) as Mail;
  if (!mail.FromFull?.Email || !mail.MessageID) return null;
  return {
    channel: 'email',
    kind: 'message',
    providerId: mail.MessageID,
    at: Date.parse(mail.Date ?? '') || undefined,
    email: mail.FromFull.Email,
    name: mail.FromFull.Name || undefined,
    text: newText(mail.StrippedTextReply || mail.TextBody || '') || '(No text)',
    meta: { subject: mail.Subject ?? '' },
  };
}
