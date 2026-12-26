import type { ContactKind } from './types.ts';

// Finding, hiding and swapping out contact details. Everything here is pure text work.
// When in doubt it hides: a hidden roll number is a nuisance, a visible phone number is a leak.

export type FoundContact = { kind: 'phone' | 'email'; value: string; start: number; end: number };

const EMAIL = /[a-z0-9._%+-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,}/gi;
const DIGIT_RUN = /(?:\+\s?)?\d(?:[\s.\-()]{0,2}\d){9,14}/g;
const DATE = /^(?:\d{1,2}[\s.-]\d{1,2}[\s.-]\d{4}|\d{4}-\d\d-\d\d)/;
/** Words that say a ten-digit number is not a phone. They never excuse a number that a mobile could have. */
const LABEL = /\b(?:application|registration|enrol?ment|roll|reference|ref|receipt|order|transaction|txn|utr|admit card|hall ticket)\b[^.\n]{0,20}$/i;

/** Hindi digits count too: ९८७६५ is the start of a phone number. Length is unchanged, so positions still match. */
const plainDigits = (text: string) => text.replace(/[०-९]/g, (d) => String(d.charCodeAt(0) - 0x0966));

export function normalisePhone(raw: string): string | null {
  const text = plainDigits(raw).trim();
  const digits = text.replace(/\D/g, '');
  if (digits.length === 10) return `+91${digits}`;
  if (digits.length === 11 && digits.startsWith('0')) return `+91${digits.slice(1)}`;
  if (digits.length === 12 && digits.startsWith('91')) return `+${digits}`;
  if (text.startsWith('+') && digits.length >= 8 && digits.length <= 15) return `+${digits}`;
  return null;
}

export function normaliseEmail(raw: string): string | null {
  const email = raw.trim().toLowerCase();
  return /^[a-z0-9._%+-]+@[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}$/.test(email) ? email : null;
}

/** The number in a run of digits, if someone could dial it: an Indian mobile, a landline with or without its 0, or a + and country code. */
function dialled(run: string, before = '') {
  if (/^\d{4}[\s-]\d{4}[\s-]\d{4}$/.test(run)) return null; // Aadhaar grouping, handled by dropIdNumbers
  const digits = run.replace(/\D/g, '');
  const mobile = /^(?:0{0,2}91|0)?([6-9]\d{9})$/.exec(digits)?.[1];
  if (mobile) return `+91${mobile}`;
  if (run.startsWith('+')) return `+${digits}`;
  if (DATE.test(run)) return null;
  if (/^0[1-9]\d{9}$/.test(digits)) return `+91${digits.slice(1)}`;
  return digits.length === 10 && !LABEL.test(before) ? `+91${digits}` : null;
}

/** Five two-digit groups can be five marks, "92 88 91 76 85", but only when the message says so. */
const areMarks = (run: string, around: string) => /^\d\d(?:[\s.-]+\d\d){4}$/.test(run) && /marks?|score|percent|%|cgpa|grade|result|subject|अंक|मार्क/i.test(around);

export function findContacts(text: string): FoundContact[] {
  const plain = plainDigits(text);
  const found: FoundContact[] = [];
  for (const match of plain.matchAll(EMAIL)) {
    found.push({ kind: 'email', value: match[0].toLowerCase(), start: match.index, end: match.index + match[0].length });
  }
  for (const match of plain.matchAll(DIGIT_RUN)) {
    const end = match.index + match[0].length;
    const before = plain.slice(Math.max(0, match.index - 40), match.index);
    const value = dialled(match[0], before);
    if (value && !areMarks(match[0], before + plain.slice(match.index, end + 25))) found.push({ kind: 'phone', value, start: match.index, end });
  }
  return found.sort((a, b) => a.start - b.start);
}

/** Replaces each contact with whatever `swap` returns. */
export function swapContacts(text: string, swap: (contact: FoundContact) => string) {
  let out = '';
  let from = 0;
  for (const contact of findContacts(text)) {
    if (contact.start < from) continue;
    out += text.slice(from, contact.start) + swap(contact);
    from = contact.end;
  }
  return out + text.slice(from);
}

/** For names, cities and error messages. People do put their number in their WhatsApp name. */
export const withoutContacts = (text: string) => dropIdNumbers(swapContacts(text, () => '')).replace(/\s+/g, ' ').trim();

// ---------- What staff may not send ----------

const DIGIT_WORDS: Record<string, string> = {
  zero: '0', oh: '0', one: '1', two: '2', three: '3', four: '4', five: '5', six: '6', seven: '7', eight: '8', nine: '9',
  shunya: '0', ek: '1', do: '2', teen: '3', char: '4', chaar: '4', paanch: '5', panch: '5', chhe: '6', che: '6', saat: '7', sat: '7', aath: '8', nau: '9',
};
const MAIL_IN_WORDS = /\b(?:gmail|yahoo|outlook|hotmail|rediffmail|icloud|protonmail)\s*(?:\.|[([]?\bdot\b[)\]]?)\s*(?:com|in|co)\b/i;
const CHAT_LINK = /\b(?:wa\.me|t\.me|telegram\.me|chat\.whatsapp\.com)\//i;

/** "nine eight double seven six..." Only long runs count, so an ordinary "two or three days" is never caught. */
function spelledOut(text: string) {
  let digits = '';
  let words = 0;
  let times = 1;
  for (const word of text.toLowerCase().match(/[a-z]+|\d+/g) ?? []) {
    if (word === 'double' || word === 'triple') {
      times = word === 'double' ? 2 : 3;
      continue;
    }
    const value = /^\d/.test(word) ? word : DIGIT_WORDS[word];
    if (value === undefined) {
      digits = '';
      words = 0;
    } else {
      digits += value.repeat(times);
      if (value !== word) words += 1;
      if (digits.length >= 10 && words >= 4) return true;
    }
    times = 1;
  }
  return false;
}

/** Any contact, also one dressed up as words, single digits or a chat link. */
export function givesContact(text: string) {
  const plain = plainDigits(text);
  const spread = [...plain.matchAll(/(?<!\d)\d(?:[^\p{L}\p{N}]{1,4}\d(?!\d)){9,}/gu)].some(([run]) => dialled(run.replace(/\D/g, '')) !== null);
  const bare = plain.replace(/(?<=\d)[*_|~•·]+(?=\d)/g, '').replace(/[%]|marks?/gi, '');
  return findContacts(bare).length > 0 || spread || spelledOut(plain) || MAIL_IN_WORDS.test(text) || CHAT_LINK.test(text);
}

// ---------- Numbers we never want ----------

const CARD = /(?<!\d)\d{4}([\s-]?)\d{4}\1\d{4}\1\d{4}(?!\d)/g;
const AADHAAR = /(?<!\d)[2-9]\d{3}([\s-]?)\d{4}\1\d{4}(?!\d)/g;

const isCard = (digits: string) =>
  [...digits].reverse().reduce((sum, d, i) => sum + (i % 2 ? [0, 2, 4, 6, 8, 1, 3, 5, 7, 9][Number(d)]! : Number(d)), 0) % 10 === 0;

const TIMES = ['0123456789', '1234067895', '2340178956', '3401289567', '4012395678', '5987604321', '6598710432', '7659821043', '8765932104', '9876543210'];
const TURNS = ['0123456789', '1576283094', '5803796142', '8916043527', '9453126870', '4286573901', '2793806415', '7046913258'];
/** The Verhoeff checksum that every Aadhaar number carries. */
const isAadhaar = (digits: string) => [...digits].reverse().reduce((sum, d, i) => Number(TIMES[sum]![Number(TURNS[i % 8]![Number(d)])]), 0) === 0;

function drop(text: string, pattern: RegExp, passes: (digits: string) => boolean, note: string) {
  let out = '';
  let from = 0;
  for (const match of plainDigits(text).matchAll(pattern)) {
    // In groups of four it is one. As a single long number it must pass the checksum, because payment references look the same.
    if (!match[1] && !passes(match[0])) continue;
    out += text.slice(from, match.index) + note;
    from = match.index + match[0].length;
  }
  return out + text.slice(from);
}

/** Admissions never need an Aadhaar or card number in a chat, so both are dropped before anything is saved. */
export const dropIdNumbers = (text: string) => drop(drop(text, CARD, isCard, '[card number removed]'), AADHAAR, isAadhaar, '[ID number removed]');

// ---------- Masks ----------

export function maskPhone(phone: string) {
  return `+${phone.startsWith('+91') ? '91' : '••'} ••••• ••${phone.slice(-3)}`;
}

const COMMON_DOMAINS = ['gmail.com', 'outlook.com', 'hotmail.com', 'yahoo.com', 'yahoo.in', 'icloud.com', 'rediffmail.com', 'example.com'];

export function maskEmail(email: string) {
  const [user = '', domain = ''] = email.split('@');
  const shown = COMMON_DOMAINS.includes(domain) ? domain : `••••${domain.slice(domain.lastIndexOf('.'))}`;
  return `${user.slice(0, 1)}••••@${shown}`;
}

/** People with a WhatsApp username can keep their number from us. Then all we have is an id that means nothing outside WhatsApp. */
const maskWhatsApp = (id: string) => `WhatsApp ••••${id.slice(-3)}`;

export const maskContact = (kind: ContactKind, value: string) => ({ phone: maskPhone, email: maskEmail, whatsapp: maskWhatsApp })[kind](value);
