// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import { Platform } from 'react-native'
import { nativeRestCard } from '../../../modules/repr-rest-card'
import { setRestCard } from './restCard'

/**
 * Wire the live rest card (a chronometer notification, see modules/repr-rest-card) in place of the
 * no-op stub. Called once at start-up; where the native module is missing it leaves the stub alone.
 */
export function installNativeRestCard(): boolean {
  const native = nativeRestCard
  if (Platform.OS !== 'android' || !native) return false
  setRestCard({
    show(s) {
      try {
        native.show(s.endsAt, 'Rest', `${s.nextLabel} · ${s.nextResult}`, s.sessionId ?? null)
      } catch {
        /* a card that fails to show never blocks logging */
      }
    },
    hide() {
      try {
        native.hide()
      } catch {
        /* nothing to hide */
      }
    },
  })
  return true
}
