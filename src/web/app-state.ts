import { createContext, useContext, useEffect, useState } from 'react';
import type { Channel, Me } from '../core/types.ts';

export type AppState = {
  me: Me;
  open(studentId: string): void;
  close(): void;
  /** `studentId` lets people open the student from the notice. `about` only says whose it is. */
  toast(message: string, options?: { studentId?: string; about?: string; channel?: Channel; bad?: boolean }): void;
  startVideo(room: { room: string; name: string; iceServers?: RTCIceServer[] }): void;
  /** The student on screen, so the demo phone knows whose it is. */
  focus(studentId: string): void;
};

export const AppContext = createContext<AppState | null>(null);
export function useApp() {
  const state = useContext(AppContext);
  if (!state) throw new Error('useApp needs the signed-in app around it');
  return state;
}

/** The address bar is the router: #students, #student-ab12. */
export function useRoute(home: string) {
  const read = () => location.hash.slice(1) || home;
  const [route, setRoute] = useState(read);
  useEffect(() => {
    const update = () => setRoute(read());
    addEventListener('hashchange', update);
    return () => removeEventListener('hashchange', update);
  });
  return route;
}
export const go = (route: string) => void (location.hash = route);
