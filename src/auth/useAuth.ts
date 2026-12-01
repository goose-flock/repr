// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import { useCallback, useSyncExternalStore } from 'react'
import { nativeAuth, session } from './instance'
import type { AuthSnapshot, SignInOutcome } from '.'

function subscribe(cb: () => void): () => void {
  return session.subscribe(() => cb())
}

/** The sign-in state for screens. `status` is 'loading' until the stored session has been read. */
export function useAuth(): AuthSnapshot & {
  signIn: () => Promise<SignInOutcome>
  signOut: () => Promise<void>
} {
  const snap = useSyncExternalStore(subscribe, () => session.getSnapshot())
  const signIn = useCallback(() => nativeAuth.signIn(), [])
  const signOut = useCallback(async () => {
    await session.signOut()
  }, [])
  return { ...snap, signIn, signOut }
}
