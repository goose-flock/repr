// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import { useLocalSearchParams, useRouter } from 'expo-router'
import { FinishScreen } from '@/features/finish/FinishScreen'

export default function Finish() {
  const { id } = useLocalSearchParams<{ id: string }>()
  const router = useRouter()
  return <FinishScreen sessionId={String(id)} onDone={() => router.replace('/')} />
}
