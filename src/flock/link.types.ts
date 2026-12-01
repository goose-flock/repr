// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import type { RunPlannedEvent } from '@goose/flock-events'

/** How Repr talks to the runr app on the same phone. Android has a real one (link.native.ts); the web and tests have a stub (link.ts). */
export interface RunrLink {
  /** Is runr installed on this phone? */
  installed(): Promise<boolean>
  /** Open runr's home with the plan (`runr://start?e=`). Only ever from the person's tap: switching apps behind their back is not allowed. */
  open(plan: RunPlannedEvent): Promise<boolean>
  /**
   * Hand the plan to runr's inbox without opening it (the `@goose/flock-link` transport, a wave-1 package). Absent until that
   * package is on the phone; without it Repr sends the plan only when the person taps "Start in runr".
   */
  send?(plan: RunPlannedEvent): Promise<'delivered' | 'not_installed' | 'rejected'>
}
