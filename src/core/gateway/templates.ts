import type { Channel, Template } from '../types.ts';

// Wording that WhatsApp and the SMS operators have to approve before use, so it lives in code and is reviewed like code.
// `dltId` is the id the operator gives each approved SMS template. These are placeholders until an office registers its own.

type Registered = Template & { dltId: string };

const both: Channel[] = ['whatsapp', 'sms'];
const everywhere: Channel[] = ['whatsapp', 'sms', 'email', 'webchat'];

export const TEMPLATES: Registered[] = [
  {
    id: 'welcome_notice',
    name: 'Welcome and privacy notice',
    topic: null,
    body: 'Thanks for writing to {{institute}} admissions. {{counsellor}} will reply here soon. We use your details only for your admission. Reply STOP any time and we will not contact you again.',
    channels: everywhere,
    approvedFor: both,
    dltId: 'DLT-0001',
  },
  {
    id: 'follow_up',
    name: 'Follow up',
    topic: null,
    body: 'Hi {{name}}, this is {{counsellor}} from {{institute}}. Do you still have questions about {{programme}}? Reply here and I will help.',
    channels: everywhere,
    approvedFor: both,
    dltId: 'DLT-0002',
  },
  {
    id: 'missed_you',
    name: 'Tried to call',
    topic: null,
    body: 'Hi {{name}}, {{counsellor}} from {{institute}} tried to call you about {{programme}}. Reply with a good time and I will call again.',
    channels: everywhere,
    approvedFor: both,
    dltId: 'DLT-0003',
  },
  {
    id: 'fee_details',
    name: 'Fees and instalments',
    topic: 'fees',
    body: 'Hi {{name}}, the fee for {{programme}} can be paid in four instalments with no extra charge. Shall I walk you through the full breakup on a quick call?',
    channels: ['whatsapp', 'email', 'webchat'],
    approvedFor: ['whatsapp'],
    dltId: '',
  },
  {
    id: 'scholarship',
    name: 'Scholarships',
    topic: 'scholarship',
    body: 'Hi {{name}}, scholarships for {{programme}} depend on your Class 12 or entrance score. Tell me your score and I will check what you qualify for.',
    channels: ['whatsapp', 'email', 'webchat'],
    approvedFor: ['whatsapp'],
    dltId: '',
  },
  {
    id: 'hostel',
    name: 'Hostel',
    topic: 'hostel',
    body: 'Hi {{name}}, we have separate hostels for girls and boys, with meals and a warden on each floor. Would you like to see the rooms on a video call?',
    channels: ['whatsapp', 'email', 'webchat'],
    approvedFor: ['whatsapp'],
    dltId: '',
  },
  {
    id: 'documents',
    name: 'Documents needed',
    topic: 'documents',
    body: 'Hi {{name}}, for {{programme}} please bring or upload your Class 10 and 12 marksheets, a photo and any one ID. Please do not send ID numbers in chat.',
    channels: everywhere,
    approvedFor: both,
    dltId: 'DLT-0004',
  },
  {
    id: 'visit',
    name: 'Campus visit',
    topic: 'visit',
    body: 'Hi {{name}}, you and your family are welcome on campus any day from 10 am to 5 pm. Tell me your day and I will meet you at reception.',
    channels: everywhere,
    approvedFor: both,
    dltId: 'DLT-0005',
  },
  {
    id: 'placements',
    name: 'Placements',
    topic: 'placements',
    body: 'Hi {{name}}, I can share last year\'s placement report for {{programme}} and connect you with a student who was placed. Would that help?',
    channels: ['whatsapp', 'email', 'webchat'],
    approvedFor: ['whatsapp'],
    dltId: '',
  },
  {
    id: 'deadline',
    name: 'Last date reminder',
    topic: 'deadline',
    body: 'Hi {{name}}, the last date to apply for {{programme}} is close. It takes about ten minutes. Shall I help you finish it today?',
    channels: everywhere,
    approvedFor: both,
    dltId: 'DLT-0006',
  },
  {
    id: 'video_invite',
    name: 'Video call link',
    topic: null,
    body: '{{counsellor}} from {{institute}} is ready to talk by video. Join with the link in this message.',
    channels: both,
    approvedFor: both,
    dltId: 'DLT-0007',
  },
];

export const fill = (body: string, values: Record<string, string>) => body.replace(/\{\{(\w+)\}\}/g, (_, key: string) => values[key] ?? '');
