// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import type { NibblLink } from './nibbl'

/** Web and tests: Nibbl cannot be reached, so nothing is sent. (Android: nibblLink.native.ts.) */
export const nibblLink: NibblLink = {
  installed: async () => false,
  send: async () => 'not_installed',
}
