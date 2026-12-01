// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import { flockLink } from '@goose/flock-link'
import { FLOCK_PACKAGES } from '@goose/flock-events'
import type { NibblLink } from './nibbl'

/** A local const so TypeScript keeps the null check inside the closures below. */
const link = flockLink

/** `@goose/flock-link` to the Nibbl app on the same phone. Without the native module (or without Nibbl) nothing is sent. */
export const nibblLink: NibblLink = {
  async installed() {
    try {
      return link ? link.isInstalled(FLOCK_PACKAGES.nibbl) : false
    } catch {
      return false
    }
  },
  async send(json) {
    try {
      return link ? await link.send(FLOCK_PACKAGES.nibbl, json) : 'not_installed'
    } catch {
      return 'rejected'
    }
  },
}
