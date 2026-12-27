import { createContext, useContext, useEffect, useState } from 'react';
import type { Channel, Me, QueueItem } from '../core/types.ts';
import type { Failure } from './api.ts';

export type AppState = {
  me: Me;
  open(studentId: string): void;
  /** Opens "Find a student". */
  find(): void;
  /** `studentId` lets people open the student from the notice. `about` only says whose it is. */
  toast(message: string, options?: { studentId?: string; about?: string; channel?: Channel; bad?: boolean }): void;
  startVideo(room: { room: string; name: string; iceServers?: RTCIceServer[] }): void;
  /** The student on screen, so the demo phone knows whose it is. */
  focus(studentId: string): void;
  /** A manager has looked at the security alerts. */
  alertsSeen(): void;
  /** Who is waiting. The menu and the page read the same list, so their counts always agree. */
  queue: { data?: QueueItem[]; error?: Failure };
};

export const AppContext = createContext<AppState | null>(null);
export function useApp() {
  const state = useContext(AppContext);
  if (!state) throw new Error('useApp needs the signed-in app around it');
  return state;
}

/** The address bar is the router: #students, #students?stage=new, #student-ab12. */
const readRoute = () => location.hash.slice(1).split('?')[0]!;
export function useRoute(home: string) {
  const [route, setRoute] = useState(() => readRoute() || home);
  useEffect(() => {
    const update = () => setRoute(readRoute() || home);
    update();
    addEventListener('hashchange', update);
    return () => removeEventListener('hashchange', update);
  }, [home]);
  return route;
}
export const go = (route: string) => void (location.hash = route);
/** Clears the address without showing the start page yet. Used when one person hands the PC to another, so no page loads in between under the wrong name. */
export function clearRoute() {
  try {
    history.replaceState(null, '', '#');
  } catch {
    go('');
  }
}

/**
 * Filters live in the address, so Back and a reload keep them. What someone types to find a student
 * never goes there: it can be a name or a phone number, and browsers remember addresses.
 */
export function useFilters<K extends string>(keys: readonly K[]) {
  const read = () => {
    const query = new URLSearchParams(location.hash.split('?')[1]);
    return Object.fromEntries(keys.map((key) => [key, query.get(key) ?? ''])) as Record<K, string>;
  };
  const [filters, setFilters] = useState(read);
  useEffect(() => {
    const update = () => setFilters(read());
    addEventListener('hashchange', update);
    return () => removeEventListener('hashchange', update);
  }, []);
  const set = (change: Partial<Record<K, string>>) => {
    const next = { ...filters, ...change };
    setFilters(next);
    const query = new URLSearchParams(Object.entries<string>(next).filter(([, value]) => value)).toString();
    try {
      history.replaceState(null, '', `#${readRoute()}${query && `?${query}`}`);
    } catch {
      // A page inside a locked-down frame may not change its address. The filters still work.
    }
  };
  return [filters, set] as const;
}
