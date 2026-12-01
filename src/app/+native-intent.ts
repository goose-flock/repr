// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import { isAuthCallbackUrl } from '../auth/native'

/**
 * The goose-auth sign-in returns on the App Link
 * https://repr.gooseapps.eu/auth/callback?code=...
 * That URL is handled by src/auth (createNativeAuth), not by a screen, so
 * keep the router where it is instead of showing "unmatched route".
 */
export function redirectSystemPath({ path }: { path: string; initial: boolean }): string | null {
  try {
    return isAuthCallbackUrl(path) ? null : path
  } catch {
    return path
  }
}
