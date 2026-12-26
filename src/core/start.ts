import type { Core } from './core.ts';
import { MINUTE } from './core.ts';
import { Guard } from './guard.ts';
import { createPublicGateway } from './gateway/public.ts';
import { tick } from './jobs.ts';
import { createOffice } from './office.ts';

/** Puts the two sides together: the office app that can read records, and the public gateway that cannot. */
export function start(core: Core, options: { setupCode?: string | null } = {}) {
  const guard = new Guard(core);
  const gateway = createPublicGateway(core, guard);
  const office = createOffice(core, guard, { setupCode: options.setupCode, replay: gateway.replay });
  const timer = setInterval(() => void tick(core, guard).catch((error) => console.error(error)), MINUTE / 2);
  return { core, guard, gateway, office, stop: () => clearInterval(timer) };
}
export type Running = ReturnType<typeof start>;
