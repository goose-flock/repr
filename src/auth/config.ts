// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

/**
 * Where Repr signs in. See docs/native-auth.md for why these values.
 *
 * REDIRECT_URI is an Android App Link: an https URL that Android hands to Repr
 * only after verifying https://repr.gooseapps.eu/.well-known/assetlinks.json.
 * It must be registered with goose-auth for `repr-app` and match
 * byte for byte: goose-auth compares redirect URIs by exact string equality.
 * The intent filter that receives it is the `autoVerify` entry under
 * `android.intentFilters` in app.json; its host and path must equal
 * REDIRECT_HOST and REDIRECT_PATH (guarded by a test).
 */
export const AUTH_BASE_URL = 'https://auth.gooseapps.eu'
export const SSO_CLIENT_ID = 'repr-app'
export const REDIRECT_HOST = 'repr.gooseapps.eu'
export const REDIRECT_PATH = '/auth/callback'
export const REDIRECT_URI = `https://${REDIRECT_HOST}${REDIRECT_PATH}`
/** The custom scheme expo-router uses for ordinary deep links. It is not an auth redirect. */
export const LINK_SCHEME = 'repr'

/** goose-auth token lifetimes (src/jwt.ts), informational; the client reads real expiry from the JWT. */
export const ACCESS_TOKEN_TTL_MS = 15 * 60 * 1000
export const REFRESH_TOKEN_TTL_MS = 30 * 24 * 60 * 60 * 1000

/**
 * How long a started sign-in stays redeemable. goose-auth resumes an
 * interactive login for 10 minutes, then (restartUrl) still returns the app's
 * original state and challenge, so the pending record must outlive that.
 */
export const PENDING_SIGN_IN_TTL_MS = 60 * 60 * 1000
