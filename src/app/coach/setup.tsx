// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import { SetupScreen } from '../../features/coach-setup/SetupScreen'

/** /coach/setup: the first-run coach setup. /coach/setup?only=goal|equipment|time|limits|level changes one answer. */
export default function CoachSetupRoute() {
  return <SetupScreen />
}
