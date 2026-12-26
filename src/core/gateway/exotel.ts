import type { ExotelAccount } from '../core.ts';
import type { Inbound, StatusUpdate } from './receive.ts';
import { ProviderError } from './provider.ts';

// Exotel carries both calls and SMS, so an office needs one telecom account. https://developer.exotel.com
// Exotel does not sign its callbacks, so their addresses contain a long secret instead.

async function post(account: ExotelAccount, http: typeof fetch, path: string, fields: Record<string, string>) {
  const response = await http(`${account.base}/v1/Accounts/${account.sid}/${path}.json`, {
    method: 'POST',
    headers: { authorization: `Basic ${btoa(`${account.key}:${account.token}`)}`, 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(fields).toString(),
  });
  const reply = (await response.json().catch(() => ({}))) as {
    Call?: { Sid: string };
    SMSMessage?: { Sid: string };
    RestException?: { Message?: string };
  };
  const id = reply.Call?.Sid ?? reply.SMSMessage?.Sid;
  if (!response.ok || !id) throw new ProviderError(reply.RestException?.Message ?? `Exotel answered ${response.status}`, response.status >= 500 || response.status === 429);
  return id;
}

/** Rings the counsellor's desk phone first, then the student, and joins the two. Both see only the office number. */
export const connectCall = (account: ExotelAccount, http: typeof fetch, call: { desk: string; student: string; reference: string; callback: string }) =>
  post(account, http, 'Calls/connect', {
    From: call.desk,
    To: call.student,
    CallerId: account.callerId,
    CustomField: call.reference,
    Record: 'false',
    StatusCallback: call.callback,
    'StatusCallbackEvents[0]': 'terminal',
    'StatusCallbackEvents[1]': 'answered',
    StatusCallbackContentType: 'application/json',
  });

export const sendSms = (account: ExotelAccount, http: typeof fetch, sms: { to: string; text: string; dltTemplateId: string; callback: string }) =>
  post(account, http, 'Sms/send', {
    From: account.smsFrom,
    To: sms.to,
    Body: sms.text,
    DltEntityId: account.dltEntityId,
    DltTemplateId: sms.dltTemplateId,
    StatusCallback: sms.callback,
  });

export type Fields = Record<string, string | undefined>;

/** A call we placed changed state. */
export function parseCallStatus(fields: Fields): StatusUpdate | null {
  if (!fields.CallSid) return null;
  const seconds = Number(fields.ConversationDuration ?? 0);
  const ended = fields.EventType !== 'answered';
  return {
    channel: 'call',
    providerId: fields.CallSid,
    eventId: fields.CustomField,
    status: !ended ? 'connected' : fields.Status === 'completed' && seconds > 0 ? 'completed' : (fields.Status === 'completed' ? 'no-answer' : fields.Status ?? 'failed'),
    seconds,
  };
}

/** A student rang the office number. Sent by the Passthru applet once the call is over. */
export function parseInboundCall(fields: Fields): Inbound | null {
  const from = fields.CallFrom ?? fields.From;
  if (!fields.CallSid || !from) return null;
  // The duration counts ringing too, so only the status says whether anyone picked up.
  const answered = fields.DialCallStatus === 'completed';
  const seconds = Number(fields.DialCallDuration ?? 0);
  return {
    channel: 'call',
    kind: 'call',
    providerId: fields.CallSid,
    phone: from,
    status: answered ? 'completed' : 'missed',
    meta: answered && seconds ? { seconds } : {},
  };
}

export function parseSms(fields: Fields): Inbound | null {
  if (!fields.SmsSid || !fields.From || fields.Body === undefined) return null;
  return { channel: 'sms', kind: 'message', providerId: fields.SmsSid, phone: fields.From, text: fields.Body };
}

export function parseSmsStatus(fields: Fields): StatusUpdate | null {
  if (!fields.SmsSid || !fields.Status) return null;
  const status = { sent: 'delivered', delivered: 'delivered', failed: 'failed', 'failed-dnd': 'failed' }[fields.Status] ?? 'sent';
  return { channel: 'sms', providerId: fields.SmsSid, status, error: status === 'failed' ? (fields.DetailedStatus ?? 'Not delivered') : undefined };
}
