import type { WhatsAppAccount } from '../core.ts';
import type { Inbound, StatusUpdate } from './receive.ts';
import { ProviderError, same, sign } from './provider.ts';

// WhatsApp Business Platform, Cloud API. https://developers.facebook.com/docs/whatsapp/cloud-api

export const isGenuine = (account: WhatsAppAccount, body: string, header: string | undefined) =>
  header !== undefined && same(header, `sha256=${sign(account.appSecret, body)}`);

type Message = {
  id: string;
  /** Missing when the person hides their number behind a username. */
  from?: string;
  from_user_id?: string;
  timestamp: string;
  type: string;
  text?: { body: string };
  button?: { text: string };
  interactive?: { button_reply?: { title: string }; list_reply?: { title: string } };
  image?: { caption?: string };
  video?: { caption?: string };
  document?: { filename?: string; caption?: string };
  contacts?: { name?: { formatted_name?: string }; phones?: { phone?: string }[] }[];
  system?: { type?: string; user_id?: string; previous_user_id?: string };
};
type Payload = {
  entry?: {
    changes?: {
      value?: {
        contacts?: { wa_id?: string; user_id?: string; profile?: { name?: string } }[];
        messages?: Message[];
        statuses?: { id: string; status: string; errors?: { title?: string }[] }[];
      };
    }[];
  }[];
};

function readable(message: Message): string {
  if (message.text) return message.text.body;
  if (message.button) return message.button.text;
  const choice = message.interactive?.button_reply?.title ?? message.interactive?.list_reply?.title;
  if (choice) return choice;
  if (message.document) return `Sent a document: ${message.document.filename ?? 'file'}${message.document.caption ? `. ${message.document.caption}` : ''}`;
  if (message.image) return message.image.caption ? `Sent a photo. ${message.image.caption}` : 'Sent a photo';
  if (message.video) return message.video.caption ? `Sent a video. ${message.video.caption}` : 'Sent a video';
  if (message.contacts) {
    return message.contacts.map((c) => `Shared a contact: ${c.name?.formatted_name ?? ''} ${c.phones?.map((p) => p.phone).join(', ') ?? ''}`.trim()).join('\n');
  }
  return { audio: 'Sent a voice note', location: 'Shared a location', sticker: 'Sent a sticker' }[message.type] ?? 'Sent something EduCRM cannot show';
}

export type Renamed = { from: string; to: string };

export function parse(body: string): { messages: Inbound[]; statuses: StatusUpdate[]; renamed: Renamed[] } {
  const payload = JSON.parse(body) as Payload;
  const messages: Inbound[] = [];
  const statuses: StatusUpdate[] = [];
  const renamed: Renamed[] = [];
  for (const change of payload.entry?.flatMap((entry) => entry.changes ?? []) ?? []) {
    const value = change.value ?? {};
    for (const message of value.messages ?? []) {
      if (message.type === 'system') {
        const { previous_user_id: from, user_id: to } = message.system ?? {};
        if (from && to) renamed.push({ from, to });
        continue;
      }
      const sender = value.contacts?.find((c) => (message.from ? c.wa_id === message.from : c.user_id === message.from_user_id));
      messages.push({
        channel: 'whatsapp',
        kind: 'message',
        providerId: message.id,
        at: Number(message.timestamp) * 1000,
        phone: message.from ? `+${message.from}` : undefined,
        whatsappId: message.from_user_id ?? sender?.user_id,
        name: sender?.profile?.name,
        text: readable(message),
      });
    }
    for (const status of value.statuses ?? []) {
      statuses.push({ channel: 'whatsapp', providerId: status.id, status: status.status, error: status.errors?.[0]?.title });
    }
  }
  return { messages, statuses, renamed };
}

export type WhatsAppBody = { text: string } | { template: string; values: string[] };

/** `to` is a phone number, or WhatsApp's id for someone who keeps their number hidden. */
export async function send(account: WhatsAppAccount, http: typeof fetch, to: string, body: WhatsAppBody) {
  const content =
    'text' in body
      ? { type: 'text', text: { body: body.text, preview_url: false } }
      : {
          type: 'template',
          template: {
            name: body.template,
            language: { code: 'en' },
            components: [{ type: 'body', parameters: body.values.map((text) => ({ type: 'text', text })) }],
          },
        };
  const response = await http(`${account.base}/${account.phoneNumberId}/messages`, {
    method: 'POST',
    headers: { authorization: `Bearer ${account.token}`, 'content-type': 'application/json' },
    body: JSON.stringify({ messaging_product: 'whatsapp', recipient_type: 'individual', ...(to.startsWith('+') ? { to: to.slice(1) } : { recipient: to }), ...content }),
  });
  const reply = (await response.json().catch(() => ({}))) as { messages?: { id: string }[]; error?: { message?: string } };
  const id = reply.messages?.[0]?.id;
  if (!response.ok || !id) throw new ProviderError(reply.error?.message ?? `WhatsApp answered ${response.status}`, response.status >= 500 || response.status === 429);
  return id;
}
