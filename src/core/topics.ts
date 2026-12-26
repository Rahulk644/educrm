import type { Topic } from './types.ts';

// What a message is about, from plain keyword matching in English, Hinglish and Hindi.
// It runs on the office server, costs nothing and sends no text anywhere.

const WORDS: [Topic, RegExp][] = [
  ['scholarship', /scholar|merit|concession|discount|waiver|छात्रवृत्ति|स्कॉलरशिप/i],
  ['hostel', /hostel|room|mess|\bpg\b|accommodation|girls? (?:campus|safe)|हॉस्टल|छात्रावास/i],
  ['fees', /\bfees?\b|\bemi\b|instal?ment|cost|kitni|kitna|paisa|payment|loan|फीस|शुल्क|किस्त/i],
  ['placements', /placement|package|\blpa\b|\bjobs?\b|recruit|intern|नौकरी|प्लेसमेंट/i],
  ['documents', /document|mark\s?sheet|certificate|\btc\b|migration|upload|दस्तावेज|मार्कशीट/i],
  ['deadline', /last date|deadline|kab tak|closing|extend|अंतिम तिथि|आखिरी/i],
  ['visit', /visit|campus tour|come (?:to|and)|address|location|milna|aana|कैंपस|मिलने/i],
  ['courses', /course|syllabus|eligib|branch|speciali[sz]|cutoff|cut-off|admission|कोर्स|एडमिशन|पात्रता/i],
];

export const topicOf = (text: string): Topic | undefined => WORDS.find(([, words]) => words.test(text))?.[0];

/** The replies people already expect to work on SMS and WhatsApp. */
export const isStop = (text: string) => /^\s*(stop|unsubscribe|opt\s?out|band karo|बंद करो|रोकें)\s*[.!]?\s*$/i.test(text);

/** Finds a programme we offer in what someone wrote: "btech cse", "B.Com", "MBA admission". */
export function programmeIn(text: string, programmes: string[]) {
  const plain = (value: string) => value.toLowerCase().replace(/\(.*?\)/g, '').replace(/[^a-z0-9]+/g, '');
  const words = ` ${text.toLowerCase().replace(/\./g, '').replace(/[^a-z0-9]+/g, ' ')} `;
  return programmes.find((name) => {
    const key = plain(name);
    return words.includes(` ${key} `) || words.replace(/ /g, '').includes(key) && key.length > 4;
  });
}

const SCRIPTS: [string, RegExp][] = [
  ['Hindi', /[\u0900-\u097f]/], ['Bengali', /[\u0980-\u09ff]/], ['Punjabi', /[\u0a00-\u0a7f]/], ['Gujarati', /[\u0a80-\u0aff]/], ['Tamil', /[\u0b80-\u0bff]/],
  ['Telugu', /[\u0c00-\u0c7f]/], ['Kannada', /[\u0c80-\u0cff]/], ['Malayalam', /[\u0d00-\u0d7f]/],
];
/** The language someone is comfortable in, from their script or from everyday Hindi words typed in English letters. */
export function languageOf(text: string) {
  return SCRIPTS.find(([, script]) => script.test(text))?.[0] ?? (/\b(hai|hain|kya|kitn[ai]|mujhe|chahiye|kab|kaise|milega|milegi|karna|batao|nahi)\b/i.test(text) ? 'Hindi' : undefined);
}
