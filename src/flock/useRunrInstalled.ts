// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import { useCallback, useState } from 'react'
import { useFocusEffect } from 'expo-router'
import { runrLink } from './link'

/** Is runr on this phone? Asked again each time the screen comes into focus, so installing it shows at once. False until known and on web. */
export function useRunrInstalled(): boolean {
  const [installed, setInstalled] = useState(false)
  useFocusEffect(
    useCallback(() => {
      let live = true
      void runrLink.installed().then((v) => { if (live) setInstalled(v) }, () => {})
      return () => { live = false }
    }, []),
  )
  return installed
}
