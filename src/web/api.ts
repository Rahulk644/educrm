import { useCallback, useEffect, useRef, useState } from 'react';
import type { ApiError, Signal } from '../core/types.ts';
import { signedHeaders } from './device.ts';
import { transport } from './transport.ts';

export class Failure extends Error {
  readonly status: number;
  readonly code: string;
  constructor(status: number, { error, code }: ApiError) {
    super(error);
    this.status = status;
    this.code = code;
  }
}

/** Codes that mean this PC or person is no longer let in, so the whole screen should go. */
const SHUT_OUT = ['network', 'device', 'device-pending', 'device-revoked', 'signin', 'session', 'locked', 'proof', 'clock'];
let onShutOut: (failure: Failure) => void = () => undefined;
export const whenShutOut = (listener: typeof onShutOut) => void (onShutOut = listener);

/** `quiet` is for the check that a refusal starts. If its own refusal started another, a PC with a wrong clock would ask for ever. */
export async function api<T = { ok: true }>(method: 'GET' | 'POST' | 'PATCH', path: string, body?: object, { quiet = false } = {}): Promise<T> {
  const text = body ? JSON.stringify(body) : '';
  let response: Response;
  try {
    response = await transport().office(path, { method, body: body ? text : undefined, headers: await signedHeaders(method, path, text) });
  } catch {
    throw new Failure(0, { error: 'The office server is not answering. Check the network cable or Wi-Fi.', code: 'offline' });
  }
  const answer = (await response.json().catch(() => ({ error: 'The server sent something unreadable.', code: 'server' }))) as T & ApiError;
  if (response.ok) return answer;
  const failure = new Failure(response.status, answer);
  if (!quiet && SHUT_OUT.includes(failure.code)) onShutOut(failure);
  throw failure;
}

// ---------- Live updates ----------

const listeners = new Set<(signal: Signal) => void>();
export function useSignal(listener: (signal: Signal) => void) {
  const latest = useRef(listener);
  latest.current = listener;
  useEffect(() => {
    const call = (signal: Signal) => latest.current(signal);
    listeners.add(call);
    return () => void listeners.delete(call);
  }, []);
}

/** Reads a stream of server-sent events from a fetch, so the request can carry the PC's signature. */
export async function readEvents(response: Response, onData: (data: string) => void) {
  const reader = response.body!.pipeThrough(new TextDecoderStream() as unknown as ReadableWritablePair<string, Uint8Array<ArrayBuffer>>).getReader();
  let buffer = '';
  for (;;) {
    const { value, done } = await reader.read();
    if (done) return;
    buffer += value;
    let end = buffer.indexOf('\n\n');
    while (end >= 0) {
      const data = buffer.slice(0, end).split('\n').filter((line) => line.startsWith('data:')).map((line) => line.slice(5).trimStart()).join('\n');
      if (data) onData(data);
      buffer = buffer.slice(end + 2);
      end = buffer.indexOf('\n\n');
    }
  }
}

export function useLive() {
  useEffect(() => {
    const stop = new AbortController();
    void (async () => {
      let wait = 500;
      while (!stop.signal.aborted) {
        try {
          const response = await transport().office('/api/stream', { headers: await signedHeaders('GET', '/api/stream', ''), signal: stop.signal });
          if (response.ok) {
            wait = 500;
            await readEvents(response, (data) => listeners.forEach((listener) => listener(JSON.parse(data) as Signal)));
          }
        } catch {
          // Dropped connection: try again below.
        }
        await new Promise((done) => setTimeout(done, wait));
        wait = Math.min(wait * 2, 15_000);
      }
    })();
    return () => stop.abort();
  }, []);
}

// ---------- Data ----------

const cache = new Map<string, unknown>();
export const clearCache = () => cache.clear();

/** Loads a path, shows the last known answer at once, and loads again whenever `refresh` says a signal matters. */
export function useData<T>(path: string | null, refresh?: (signal: Signal) => boolean) {
  const [state, setState] = useState<{ path: string | null; data?: T; error?: Failure }>({ path, data: path ? (cache.get(path) as T) : undefined });
  const wanted = useRef(path);
  wanted.current = path;

  const reload = useCallback(async () => {
    const asked = wanted.current;
    if (!asked) return;
    try {
      const data = await api<T>('GET', asked);
      cache.set(asked, data);
      if (wanted.current === asked) setState({ path: asked, data });
    } catch (error) {
      // A dropped connection keeps the last answer on screen. A 404 clears it: the record is no longer this person's to see.
      const gone = (error as Failure).status === 404;
      if (gone) cache.delete(asked);
      if (wanted.current === asked) setState((old) => ({ path: asked, data: !gone && old.path === asked ? old.data : undefined, error: error as Failure }));
    }
  }, []);

  useEffect(() => void reload(), [path, reload]);

  // Several signals often arrive together. One reload answers them all.
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useSignal((signal) => {
    if (!refresh?.(signal)) return;
    clearTimeout(timer.current);
    timer.current = setTimeout(() => void reload(), 120);
  });
  useEffect(() => () => clearTimeout(timer.current), []);

  const data = state.path === path ? state.data : path ? (cache.get(path) as T | undefined) : undefined;
  return { data, error: state.path === path ? state.error : undefined, reload };
}
