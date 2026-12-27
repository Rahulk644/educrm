import type { Core } from '../core.ts';
import { hashPassword } from '../guard.ts';

/** The test login for everyone in the made-up office. It is meant to be shared. A real office never has it. */
export const DEMO_PASSWORD = 'tamarind-demo-2026';

export async function addTestLogins(core: Core) {
  core.db.run(`UPDATE users SET password = ?`, await hashPassword(DEMO_PASSWORD));
}
