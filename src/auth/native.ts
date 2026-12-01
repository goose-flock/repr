// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

/**
 * The native sign-in flow: open goose-auth in the system browser (Android
 * Custom Tab), get the one-time code back on the https App Link (REDIRECT_URI), redeem it.
 *
 * expo-web-browser is reached through WebBrowserLike, so this file imports no
 * Expo package. Wiring in the app (docs/native-auth.md):
 *
 *   import * as WebBrowser from 'expo-web-browser'
 *   const native = createNativeAuth({ session, webBrowser: WebBrowser })
 *
 * The system browser, not an in-app WebView, is deliberate: goose-auth's
 * goose_sso cookie lives in the browser's cookie jar, which is what makes
 * "signed in once, signed in to every Flock app" work, and passkeys / Google /
 * Apple refuse embedded WebViews.
 */
import { REDIRECT_URI } from './config'
import type { SsoPrompt } from './client'
import type { AuthSession, SignInOutcome } from './session'

export type BrowserResult = { type: string; url?: string }

/** The slice of expo-web-browser used here. */
export interface WebBrowserLike {
  openAuthSessionAsync(
    url: string,
    redirectUrl?: string | null,
    options?: { showInRecents?: boolean; preferEphemeralSession?: boolean },
  ): Promise<BrowserResult>
}

export interface NativeAuthOptions {
  session: AuthSession
  webBrowser: WebBrowserLike
  redirectUri?: string
}

export interface NativeAuth {
  /**
   * Open the browser and finish the sign-in. `prompt: 'none'` only succeeds
   * when the browser already has a goose-auth session (otherwise
   * login_required); `prompt: 'login'` forces the login screen even then, for
   * switching accounts. A second call while one is open returns the first.
   */
  signIn(args?: { prompt?: SsoPrompt }): Promise<SignInOutcome>
  /**
   * Feed deep links here (Linking.addEventListener('url') and getInitialURL):
   * the callback also arrives this way when Android killed the app while the
   * browser was open. Unrelated URLs are ignored; the same callback delivered
   * twice is redeemed once.
   */
  handleDeepLink(url: string): Promise<SignInOutcome>
  isAuthCallback(url: string): boolean
}

export function isAuthCallbackUrl(url: string, redirectUri: string = REDIRECT_URI): boolean {
  const norm = (u: string) => u.split(/[?#]/)[0].toLowerCase()
  return norm(url) === norm(redirectUri)
}

export function createNativeAuth(opts: NativeAuthOptions): NativeAuth {
  const redirectUri = opts.redirectUri ?? REDIRECT_URI
  let inFlight: Promise<SignInOutcome> | null = null

  async function run(prompt: SsoPrompt | undefined): Promise<SignInOutcome> {
    try {
      const { url } = await opts.session.beginSignIn({ prompt })
      const result = await opts.webBrowser.openAuthSessionAsync(url, redirectUri, {
        showInRecents: false,
        preferEphemeralSession: false, // must share the browser's cookies
      })
      if (result.type === 'success' && result.url) return await opts.session.completeSignIn(result.url)
      if (result.type === 'locked') return { status: 'error', error: new Error('Another browser sign-in is already open.') }
      // cancel / dismiss: keep the pending sign-in; a late deep link can still finish it.
      return { status: 'cancelled' }
    } catch (e) {
      return { status: 'error', error: e instanceof Error ? e : new Error(String(e)) }
    }
  }

  return {
    signIn(args = {}) {
      if (!inFlight) {
        inFlight = run(args.prompt).finally(() => {
          inFlight = null
        })
      }
      return inFlight
    },
    handleDeepLink(url) {
      if (!isAuthCallbackUrl(url, redirectUri)) return Promise.resolve({ status: 'ignored', reason: 'not-callback' })
      return opts.session.completeSignIn(url)
    },
    isAuthCallback: url => isAuthCallbackUrl(url, redirectUri),
  }
}
