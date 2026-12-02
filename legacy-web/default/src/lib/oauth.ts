/*
Copyright (C) 2023-2026 QuantumNous

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU Affero General Public License as
published by the Free Software Foundation, either version 3 of the
License, or (at your option) any later version.

This program is distributed in the hope that it will be useful,
but WITHOUT ANY WARRANTY; without even the implied warranty of
MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
GNU Affero General Public License for more details.

You should have received a copy of the GNU Affero General Public License
along with this program. If not, see <https://www.gnu.org/licenses/>.

For commercial licensing, please contact support@quantumnous.com
*/
import { api, withProofHeader } from './api'

// ============================================================================
// OAuth URL Builders
// ============================================================================

/**
 * Build GitHub OAuth URL
 */
export function buildGitHubOAuthUrl(clientId: string, state: string): string {
  const url = new URL('https://github.com/login/oauth/authorize')
  url.searchParams.set('client_id', clientId)
  url.searchParams.set('state', state)
  url.searchParams.set('scope', 'user:email')
  return url.toString()
}

/**
 * Build Discord OAuth URL
 */
export function buildDiscordOAuthUrl(clientId: string, state: string): string {
  const url = new URL('https://discord.com/oauth2/authorize')
  url.searchParams.set('client_id', clientId)
  url.searchParams.set(
    'redirect_uri',
    `${window.location.origin}/oauth/discord`
  )
  url.searchParams.set('response_type', 'code')
  url.searchParams.set('scope', 'identify+openid')
  url.searchParams.set('state', state)
  return url.toString()
}

/**
 * Build OIDC OAuth URL
 */
export function buildOIDCOAuthUrl(
  authUrl: string,
  clientId: string,
  state: string
): string {
  const url = new URL(authUrl)
  url.searchParams.set('client_id', clientId)
  url.searchParams.set('redirect_uri', `${window.location.origin}/oauth/oidc`)
  url.searchParams.set('response_type', 'code')
  url.searchParams.set('scope', 'openid profile email')
  url.searchParams.set('state', state)
  return url.toString()
}

/**
 * Build LinuxDO OAuth URL
 */
export function buildLinuxDOOAuthUrl(clientId: string, state: string): string {
  const url = new URL('https://connect.linux.do/oauth2/authorize')
  url.searchParams.set('response_type', 'code')
  url.searchParams.set('client_id', clientId)
  url.searchParams.set('state', state)
  return url.toString()
}

// ============================================================================
// OAuth Helper Functions
// ============================================================================

export interface OAuthAuthorization {
  state: string
  /** Only Telegram gets a ready-made URL from the backend. */
  authorizationUrl?: string
}

/**
 * Get the one-time OAuth state from rc51. The backend accepts only POST with
 * the provider in the body; binding also needs `intent: 'bind'` and a proof.
 */
export async function getOAuthState(
  provider: string,
  intent: 'login' | 'bind' | 'verify' = 'login',
  proofToken?: string
): Promise<OAuthAuthorization | null> {
  try {
    const aff =
      intent === 'login' ? (localStorage.getItem('aff') ?? '') : ''
    const res = await api.post(
      '/api/oauth/state',
      {
        provider,
        intent,
        aff: aff || undefined,
      },
      {
        skipAuthRefresh: intent === 'login',
        ...withProofHeader(proofToken),
      }
    )
    if (!res.data?.success) return null
    if (typeof res.data.data === 'string') {
      return { state: res.data.data }
    }
    const flowToken = res.data.data?.flow_token
    if (typeof flowToken !== 'string') return null
    return {
      state: flowToken,
      authorizationUrl: res.data.data?.authorization_url,
    }
  } catch (error) {
    // eslint-disable-next-line no-console
    console.error('Failed to get OAuth state:', error)
    return null
  }
}

type OAuthIntent = 'login' | 'bind'

/**
 * Handle GitHub OAuth binding/login
 */
export async function handleGitHubOAuth(
  clientId: string,
  intent: OAuthIntent = 'login',
  proofToken?: string
): Promise<void> {
  const auth = await getOAuthState('github', intent, proofToken)
  if (!auth) return

  const url = auth.authorizationUrl ?? buildGitHubOAuthUrl(clientId, auth.state)
  window.open(url, '_blank')
}

/**
 * Handle Discord OAuth binding/login
 */
export async function handleDiscordOAuth(
  clientId: string,
  intent: OAuthIntent = 'login',
  proofToken?: string
): Promise<void> {
  const auth = await getOAuthState('discord', intent, proofToken)
  if (!auth) return

  const url = auth.authorizationUrl ?? buildDiscordOAuthUrl(clientId, auth.state)
  window.open(url, '_blank')
}

/**
 * Handle OIDC OAuth binding/login
 */
export async function handleOIDCOAuth(
  authUrl: string,
  clientId: string,
  intent: OAuthIntent = 'login',
  proofToken?: string
): Promise<void> {
  const auth = await getOAuthState('oidc', intent, proofToken)
  if (!auth) return

  const url =
    auth.authorizationUrl ?? buildOIDCOAuthUrl(authUrl, clientId, auth.state)
  window.open(url, '_blank')
}

/**
 * Handle LinuxDO OAuth binding/login
 */
export async function handleLinuxDOOAuth(
  clientId: string,
  intent: OAuthIntent = 'login',
  proofToken?: string
): Promise<void> {
  const auth = await getOAuthState('linuxdo', intent, proofToken)
  if (!auth) return

  const url =
    auth.authorizationUrl ?? buildLinuxDOOAuthUrl(clientId, auth.state)
  window.open(url, '_blank')
}
