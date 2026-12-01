// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import { Redirect } from 'expo-router'
import { ASK_COACH_ENABLED } from '@/honk/consent'
import ConsentScreen from '@/features/honk/ConsentScreen'

export default function ConsentRoute() {
  return ASK_COACH_ENABLED ? <ConsentScreen /> : <Redirect href="/" />
}
