// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

/**
 * Who may hand Repr a run: the sender's package must be runr's and
 * its signing certificate must be one of the flock's Play certificates, or one the user accepted once ("Accept runs from this
 * runr build?", for a build made from source). Pure. `@goose/flock-link`'s provider reads the caller (calling uid, its one
 * package, the SHA-256 of its signing certificate) and stores the event; it decides nothing. This decides.
 *
 * The public React Native debug certificate (the same key signs every flock app built from source, and any stranger's debug
 * build) is never trusted here: `KNOWN_CERTS` is Play-only and `checkSender` ignores that certificate even if someone lists
 * it, so a debug-signed runr is always "accept once". It matches the plugin's refusal to list it in `knownCerts`.
 */
import { RUNR_PACKAGE } from './runPlanned'

export interface Sender {
  /** The calling package as the system reports it (the provider's Binder uid, one package). Null when unknown; a caller never names itself. */
  packageName: string | null
  /** SHA-256 of the sender's signing certificate, lowercase hex. Null when the sender has several signers or none can be read. */
  certSha256: string | null
}

/** SHA-256 of the public React Native debug keystore's certificate (android/app/debug.keystore, in all five flock apps). Never trusted. */
export const PUBLIC_DEBUG_CERT_SHA256 = 'fac61745dc0903786fb9ede62a962b399f7348f0bb6f899b8332667591033b9c'

/**
 * The flock's Play signing certificates per package, SHA-256 lowercase hex. Empty until the first Play release names runr's:
 * until then every runr build is "accept once". Adding a certificate here needs no other change (and also goes into the
 * `knownCerts` of the "@goose/flock-link" plugin in app.json). Never the debug certificate: a test fails if it is here.
 */
export const KNOWN_CERTS: Readonly<Record<string, readonly string[]>> = { [RUNR_PACKAGE]: [] }

export type Trust =
  | { ok: true; how: 'known' | 'accepted' }
  | { ok: false; reason: 'unknown-sender' | 'no-certificate' }
  | { ok: false; reason: 'needs-accept'; packageName: string; certSha256: string }

const HEX64 = /^[0-9a-f]{64}$/

export function checkSender(sender: Sender, accepted: readonly string[], known: Readonly<Record<string, readonly string[]>> = KNOWN_CERTS): Trust {
  const pkg = sender.packageName
  if (!pkg || !(pkg in known)) return { ok: false, reason: 'unknown-sender' }
  const cert = sender.certSha256?.toLowerCase() ?? null
  if (!cert || !HEX64.test(cert)) return { ok: false, reason: 'no-certificate' }
  if (cert !== PUBLIC_DEBUG_CERT_SHA256 && known[pkg]!.includes(cert)) return { ok: true, how: 'known' }
  if (accepted.includes(acceptKey(pkg, cert))) return { ok: true, how: 'accepted' }
  return { ok: false, reason: 'needs-accept', packageName: pkg, certSha256: cert }
}

/** What "accepted once" stores: the package and the exact certificate, so a rebuilt (re-signed) app asks again. */
export const acceptKey = (packageName: string, certSha256: string): string => `${packageName}:${certSha256.toLowerCase()}`
