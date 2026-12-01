// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

/**
 * Who may hand Repr a run. The check itself (`checkSender`, `acceptKey`, the debug certificate rule) lives in
 * `@goose/flock-link/inbox`, shared by every flock app that receives. This file keeps what is Repr's own: the table of
 * packages it accepts from.
 *
 * `KNOWN_CERTS` is Play-only: empty until the first Play release names runr's certificate, so until then every runr build is
 * "accept once". Adding a certificate here needs no other change (it also goes into the `knownCerts` of the
 * "@goose/flock-link" plugin in app.json). Never the debug certificate: a test fails if it is here, and `checkSender` ignores it
 * even if someone lists it.
 */
import { FLOCK_PACKAGES } from '@goose/flock-events'
import type { KnownCerts } from '@goose/flock-link/inbox'

export { acceptKey, checkSender, PUBLIC_DEBUG_CERT_SHA256 } from '@goose/flock-link/inbox'
export type { Sender, Trust } from '@goose/flock-link/inbox'

export const KNOWN_CERTS: KnownCerts = { [FLOCK_PACKAGES.runr]: [] }
