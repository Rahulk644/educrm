import { createRoot } from 'react-dom/client';
import '../web/styles.css';
import { createCore } from '../core/core.ts';
import { addTestLogins } from '../core/demo/logins.ts';
import { seed } from '../core/demo/seed.ts';
import { createSimulator, demoProviders } from '../core/demo/simulator.ts';
import { start } from '../core/start.ts';
import { randomToken } from '../core/vault.ts';
import { App } from '../web/App.tsx';
import { Crash } from '../web/Crash.tsx';
import { api } from '../web/api.ts';
import { createKey, forgetDevice, rememberDevice } from '../web/device.ts';
import { setTransport } from '../web/transport.ts';
import { openMemoryDb } from './sqlite.ts';

// The whole of EduCRM in one browser tab: the same server code, the same checks, a database in memory.
// Nothing is saved and nothing leaves the page. Loading it again starts a fresh office.

const OFFICE = '192.168.1.50';
const HOME = '49.36.112.8';
const publicUrl = 'https://students.demo';

/** Lets a page stop listening to a stream, which a real network fetch does by itself. */
function stoppable(response: Response, signal?: AbortSignal | null) {
  if (!signal || !response.body) return response;
  const pipe = new TransformStream();
  response.body.pipeTo(pipe.writable, { signal }).catch(() => undefined);
  return new Response(pipe.readable, { status: response.status, headers: response.headers });
}

async function boot() {
  const db = await openMemoryDb();
  let simulator: ReturnType<typeof createSimulator> | undefined;
  const core = createCore({
    db, publicUrl, demo: true, masterKey: crypto.getRandomValues(new Uint8Array(32)), providers: demoProviders(() => randomToken(16)),
    http: (input, init) => simulator!.http(input, init),
  });
  await seed(core, { students: 240 });
  await addTestLogins(core);
  const { office, gateway } = start(core, { setupCode: 'PREVIEW' });
  simulator = createSimulator(core, async (request) => gateway.app.fetch(request, { ip: HOME }));
  const { sim } = simulator;

  const preview = { setupCode: 'PREVIEW', atHome: false, setHome: (home: boolean) => void (preview.atHome = home) };
  setTransport({
    preview,
    office: async (path, init) => {
      const request = new Request(`https://office.demo${path}`, { method: init?.method, headers: init?.headers, body: init?.body });
      const facts = { ip: preview.atHome ? HOME : OFFICE };
      return stoppable(await (path.startsWith('/sim/') ? sim : office.app).fetch(request, facts), init?.signal);
    },
    gateway: async (path, init) => stoppable(await gateway.app.fetch(new Request(publicUrl + path, { method: init?.method, headers: init?.headers, body: init?.body }), { ip: HOME }), init?.signal),
  });

  await forgetDevice();
  const { key, publicKey } = await createKey();
  const { id } = await api<{ id: string }>('POST', '/api/devices/request', { label: 'Desk 16', publicKey, setupCode: 'PREVIEW' });
  await rememberDevice(id, 'Desk 16', key);
}

const root = document.getElementById('root')!;
boot().then(
  () => createRoot(root).render(<Crash><App /></Crash>),
  (error: unknown) => {
    console.error(error);
    root.textContent = 'This browser could not start the demo. Please try a current version of Chrome, Edge or Safari.';
  },
);
