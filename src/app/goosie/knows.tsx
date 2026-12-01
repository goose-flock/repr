// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import { KnowsScreen } from '@/features/memory/KnowsScreen'

/** /goosie/knows: "What Goosie knows". No params. Reached from You (and from the chat's "See and edit all"). */
export default function GoosieKnowsRoute() {
  return <KnowsScreen />
}
