// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import { randomBytes } from 'node:crypto'
import { createAuthClient } from '../client'
import { AUTH_BASE_URL, REDIRECT_URI } from '../config'
import { createNativeAuth } from '../native'
import type { WebBrowserLike } from '../native'
import { AuthSession } from '../session'
import type { AuthEvent } from '../session'
import { createMemoryPendingStore, createMemoryTokenStore } from '../storage'
import { createClock, createFakeGooseAuth } from './fake-goose-auth'

export const rnd = (n: number) => new Uint8Array(randomBytes(n))

export function setup(opts: { signedInBrowser?: boolean } = {}) {
  const clock = createClock()
  const fake = createFakeGooseAuth({ clock })
  const store = createMemoryTokenStore()
  const pending = createMemoryPendingStore()
  const client = createAuthClient({ baseUrl: AUTH_BASE_URL, clientId: fake.clientId, redirectUri: REDIRECT_URI, fetch: fake.fetch })
  const session = new AuthSession({ client, store, pending, random: rnd, now: clock.now })
  const events: AuthEvent[] = []
  session.subscribe(e => events.push(e))

  /** A system browser that follows the authorize URL straight back to the app. */
  const browser: WebBrowserLike & { opened: string[] } = {
    opened: [],
    async openAuthSessionAsync(url) {
      browser.opened.push(url)
      const cb = fake.authorize(url)
      return cb ? { type: 'success', url: cb } : { type: 'cancel' }
    },
  }
  if (opts.signedInBrowser !== false) fake.browserSignIn('usr_1')
  const native = createNativeAuth({ session, webBrowser: browser })
  return { clock, fake, store, pending, client, session, events, browser, native }
}

export type Harness = ReturnType<typeof setup>

export async function signedIn(opts: { signedInBrowser?: boolean } = {}) {
  const h = setup(opts)
  const outcome = await h.native.signIn()
  if (outcome.status !== 'signed-in') throw new Error(`sign-in failed: ${JSON.stringify(outcome)}`)
  return h
}

export const MIN = 60_000
export const DAY = 24 * 60 * MIN
