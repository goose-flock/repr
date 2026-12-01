// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import { Linking } from 'react-native'
import { flockLink } from '@goose/flock-link'
import { encodePayload, type RunPlannedEvent } from '@goose/flock-events'
import { RUNR_PACKAGE } from './runPlanned'
import type { RunrLink } from './link.types'

/**
 * `@goose/flock-link`: `send(package, event)` calls runr's provider and answers delivered, not_installed or rejected. Runr has no
 * receiver yet, so for now the quiet plan send finds no provider and answers `not_installed` without side effects; "Start in runr"
 * stays the way the plan reaches runr. `flockLink` is null in a build without the module.
 */
/** A local const so TypeScript keeps the null check inside the closures below. */
const link = flockLink

export const runrLink: RunrLink = {
  async installed() {
    try {
      // The module reads the package list (manifest <queries>); without it, ask Android whether runr:// resolves.
      return link ? link.isInstalled(RUNR_PACKAGE) : await Linking.canOpenURL('runr://start')
    } catch {
      return false
    }
  },
  async open(plan: RunPlannedEvent) {
    const enc = encodePayload(plan)
    try {
      await Linking.openURL(enc.ok ? `runr://start?e=${enc.payload}` : 'runr://start')
      return true
    } catch {
      return false
    }
  },
  ...(link
    ? { send: async (plan: RunPlannedEvent) => { try { return await link.send(RUNR_PACKAGE, JSON.stringify(plan)) } catch { return 'rejected' as const } } }
    : {}),
}
