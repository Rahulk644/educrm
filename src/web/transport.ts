// How the screens reach the server. In the office it is the network; in the browser preview
// the same server runs inside the page and this is swapped for direct calls.

export type Transport = {
  office(path: string, init?: RequestInit): Promise<Response>;
  gateway(path: string, init?: RequestInit): Promise<Response>;
  /** Only the browser preview has these. */
  preview?: { setupCode: string; atHome: boolean; setHome(home: boolean): void };
};

let current: Transport = {
  office: (path, init) => fetch(path, init),
  gateway: (path, init) => fetch(`${(globalThis as { EDUCRM_PUBLIC_URL?: string }).EDUCRM_PUBLIC_URL ?? ''}${path}`, init),
};
export const transport = () => current;
export const setTransport = (next: Transport) => void (current = next);
