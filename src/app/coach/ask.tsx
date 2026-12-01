// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import { Redirect } from 'expo-router'
import { ASK_COACH_ENABLED } from '@/honk/consent'
import ChatScreen from '@/features/honk/ChatScreen'

export default function AskRoute() {
  return ASK_COACH_ENABLED ? <ChatScreen /> : <Redirect href="/" />
}
