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
import { api, withProofHeader } from '@/lib/api'

import {
  clearPasswordEncryptionCache,
  encryptPassword,
} from './lib/password-encryption'

import type {
  LoginPayload,
  LoginResponse,
  Login2FAResponse,
  TwoFAPayload,
  RegisterPayload,
  ApiResponse,
} from './types'

// ============================================================================
// Authentication APIs
// ============================================================================

// ----------------------------------------------------------------------------
// Login & Logout
// ----------------------------------------------------------------------------

// User login with username and password
export async function login(payload: LoginPayload) {
  const turnstile = payload.turnstile ?? ''
  try {
    const passwordFields = payload.passwordEncryptionEnabled
      ? await encryptPassword(payload.password)
      : { password: payload.password }
    const res = await api.post<LoginResponse>(
      `/api/user/login?turnstile=${turnstile}`,
      {
        username: payload.username,
        ...passwordFields,
      },
      { skipAuthRefresh: true }
    )
    if (payload.passwordEncryptionEnabled && !res.data?.success) {
      clearPasswordEncryptionCache()
    }
    return res.data
  } catch (error) {
    if (payload.passwordEncryptionEnabled) {
      clearPasswordEncryptionCache()
    }
    throw error
  }
}

// Two-factor authentication login — the backend requires the flow token
// returned by the login challenge.
export async function login2fa(payload: TwoFAPayload) {
  const res = await api.post<Login2FAResponse>('/api/user/login/2fa', payload, {
    skipAuthRefresh: true,
  })
  return res.data
}

// User logout
export async function logout(): Promise<ApiResponse> {
  const res = await api.get('/api/user/logout')
  return res.data
}

// ----------------------------------------------------------------------------
// Password Management
// ----------------------------------------------------------------------------

// Send password reset email
export async function sendPasswordResetEmail(
  email: string,
  turnstile?: string
): Promise<ApiResponse> {
  const res = await api.get('/api/reset_password', {
    params: { email, turnstile },
  })
  return res.data
}

// ----------------------------------------------------------------------------
// OAuth
// ----------------------------------------------------------------------------

// Start GitHub OAuth flow
export async function githubOAuthStart(clientId: string, state: string) {
  const url = `https://github.com/login/oauth/authorize?client_id=${clientId}&state=${state}&scope=user:email`
  window.open(url)
}

export interface OAuthAuthorization {
  state: string
  /** Only Telegram gets a ready-made URL from the backend. */
  authorizationUrl?: string
}

/**
 * Start an OAuth flow. rc51 accepts only POST /api/oauth/state with the
 * provider in the body, and returns a one-time flow token as the state.
 * Binding an account additionally needs `intent: 'bind'` and a security proof.
 */
export async function getOAuthState(
  provider: string,
  intent: 'login' | 'bind' | 'verify' = 'login',
  proofToken?: string
): Promise<OAuthAuthorization | null> {
  const aff =
    intent === 'login' && typeof window !== 'undefined'
      ? (localStorage.getItem('aff') ?? '')
      : ''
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
}

// WeChat login by authorization code
export async function wechatLoginByCode(code: string): Promise<ApiResponse> {
  const res = await api.get('/api/oauth/wechat', { params: { code } })
  return res.data
}

// ----------------------------------------------------------------------------
// Registration
// ----------------------------------------------------------------------------

// User registration
export async function register(payload: RegisterPayload): Promise<ApiResponse> {
  const res = await api.post(`/api/user/register`, payload, {
    params: { turnstile: payload.turnstile ?? '' },
  })
  return res.data
}

// Send email verification code
export async function sendEmailVerification(
  email: string,
  turnstile?: string
): Promise<ApiResponse> {
  const res = await api.get('/api/verification', {
    params: { email, turnstile },
  })
  return res.data
}

// Bind email to OAuth account
export async function bindEmail(
  email: string,
  code: string,
  proofToken?: string
): Promise<ApiResponse> {
  const res = await api.post(
    '/api/oauth/email/bind',
    { email, code },
    withProofHeader(proofToken)
  )
  return res.data
}
