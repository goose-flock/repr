// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import { useLocalSearchParams } from 'expo-router'
import { BlockReviewScreen } from '@/features/today/BlockReviewScreen'

/** /coach/review?block=0: the end-of-block review, opened by the week card. */
export default function ReviewRoute() {
  const { block } = useLocalSearchParams<{ block?: string }>()
  const n = Number(block)
  return <BlockReviewScreen block={Number.isInteger(n) && n >= 0 ? n : 0} />
}
