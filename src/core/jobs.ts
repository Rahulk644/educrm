import type { Core } from './core.ts';
import type { Guard } from './guard.ts';
import { assignUnassigned, reassignOverdue } from './allocation.ts';
import { eraseDue } from './gateway/receive.ts';
import { retryFailed } from './gateway/send.ts';
import { SYSTEM } from './access-log.ts';

/** The office's housekeeping. One timer, no queue server. */
export async function tick(core: Core, guard: Guard) {
  guard.sweep();
  const moved = reassignOverdue(core);
  assignUnassigned(core);
  await retryFailed(core);
  const erased = eraseDue(core);
  if (erased) core.log.write({ action: 'students.erased', actor: SYSTEM, detail: { count: erased } });
  if (moved) core.bus.publish({ type: 'queue' }, { everyone: true });
}
