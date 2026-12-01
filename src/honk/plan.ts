// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

// Which Honk plan the signed-in account has, read from the (unverified) access token claims, for one status line in
// You. The server decides who may ask the coach (goose-agents chat-access); this only says what to expect.
import { base64UrlDecode } from '../auth/pkce'

export type HonkPlan = { plan: 'founder' | 'pro' | 'none' }

export function planFromToken(token: string | null, now: number = Date.now()): HonkPlan['plan'] | null {
  if (!token) return null
  const part = token.split('.')[1]
  const bytes = part ? base64UrlDecode(part) : null
  if (!bytes) return null
  try {
    let json = ''
    for (let i = 0; i < bytes.length; i++) json += String.fromCharCode(bytes[i])
    const c = JSON.parse(json) as { plan?: unknown; plan_expires?: unknown }
    if (c.plan === 'founder') return 'founder'
    if (c.plan === 'pro') {
      const exp = typeof c.plan_expires === 'number' ? c.plan_expires : null
      return exp !== null && now > exp ? 'none' : 'pro'
    }
    return 'none'
  } catch {
    return null
  }
}
