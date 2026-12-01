// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import type { RunrLink } from './link.types'

/** Web and tests: runr cannot be reached, so Today keeps "I ran it". (Android: link.native.ts.) */
export const runrLink: RunrLink = {
  installed: async () => false,
  open: async () => false,
}
