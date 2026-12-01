// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

// The app's one AuthSession and native sign-in (docs/native-auth.md, "Wiring it up"). This is the only file in
// src/auth that imports Expo packages, so the tests do not load it.
import * as Crypto from 'expo-crypto'
import { fetch as expoFetch } from 'expo/fetch'
import * as Linking from 'expo-linking'
import * as SecureStore from 'expo-secure-store'
import * as WebBrowser from 'expo-web-browser'
import {
  AUTH_BASE_URL, AuthSession, REDIRECT_URI, SSO_CLIENT_ID, createAuthClient, createFetchWithAuth, createNativeAuth,
  createSecurePendingStore, createSecureTokenStore, webCryptoRandomBytes,
  type FetchLike, type RandomBytes,
} from '.'

// Background-safe storage is not needed while sync is not switched on, so the default accessibility applies.
const webRandom = webCryptoRandomBytes()
// Hermes may not have crypto.getRandomValues; expo-crypto always works. Never Math.random.
const random: RandomBytes = (length) =>
  typeof (globalThis as { crypto?: { getRandomValues?: unknown } }).crypto?.getRandomValues === 'function'
    ? webRandom(length)
    : Crypto.getRandomBytes(length)

export const session = new AuthSession({
  client: createAuthClient({ baseUrl: AUTH_BASE_URL, clientId: SSO_CLIENT_ID, redirectUri: REDIRECT_URI, fetch: (u, i) => fetch(u, i) }),
  store: createSecureTokenStore(SecureStore),
  pending: createSecurePendingStore(SecureStore),
  random,
})

export const nativeAuth = createNativeAuth({ session, webBrowser: WebBrowser })

/** The agents API: the access token goes there and nowhere else. expo/fetch streams the response body. */
export const AGENTS_ORIGIN = 'https://agents.gooseapps.eu'
export const agentsFetch: FetchLike = createFetchWithAuth(session, {
  fetch: (input, init) => expoFetch(input, init as never) as unknown as Promise<Response>,
  allowedOrigins: [AGENTS_ORIGIN],
})

let started = false

/** Once, at app start (root layout): load the stored session and route the sign-in callback to nativeAuth. */
export function startAuth(): () => void {
  if (started) return () => {}
  started = true
  void session.init()
  void Linking.getInitialURL().then((u) => u && void nativeAuth.handleDeepLink(u))
  const sub = Linking.addEventListener('url', (e) => void nativeAuth.handleDeepLink(e.url))
  return () => {
    sub.remove()
    started = false
  }
}
