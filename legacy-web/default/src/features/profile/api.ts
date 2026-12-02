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
import type { LoginSession } from '@/stores/auth-store'

import type {
  ApiResponse,
  UserProfile,
  UpdateUserRequest,
  UpdateUserSettingsRequest,
  DeleteAccountRequest,
  CheckinStatusResponse,
  CheckinResponse,
} from './types'

// ============================================================================
// User Profile APIs
// ============================================================================

/**
 * Get current user profile
 */
export async function getUserProfile(): Promise<ApiResponse<UserProfile>> {
  const res = await api.get('/api/user/self')
  return res.data
}

/**
 * Update user profile
 */
export async function updateUserProfile(
  data: UpdateUserRequest
): Promise<ApiResponse> {
  const res = await api.put('/api/user/self', data)
  return res.data
}

/**
 * Update user settings
 */
export async function updateUserSettings(
  data: UpdateUserSettingsRequest
): Promise<ApiResponse> {
  const res = await api.put('/api/user/setting', data)
  return res.data
}

/**
 * Update interface language preference
 */
export async function updateUserLanguage(
  language: string
): Promise<ApiResponse> {
  const res = await api.put('/api/user/self', { language })
  return res.data
}

/**
 * Delete user account
 */
export async function deleteUserAccount(
  proofToken?: string,
  data?: DeleteAccountRequest
): Promise<ApiResponse> {
  const res = await api.delete('/api/user/self', withProofHeader(proofToken, { data }))
  return res.data
}

/**
 * Generate/regenerate system access token.
 * The proof context MUST match ACCESS_TOKEN_GENERATE_CONTEXT in
 * features/auth/secure-verification/types.ts and the backend compatibility
 * controller (legacy_compat.go). Shared literal:
 *   {"scopes":["usage","token.read"],"expires_at":0}
 */
export async function generateAccessToken(
  proofToken?: string
): Promise<ApiResponse<string>> {
  const res = await api.get('/api/user/token', withProofHeader(proofToken))
  return res.data
}

// ============================================================================
// Account Binding APIs
// ============================================================================

/**
 * Send email verification code
 */
export async function sendEmailVerification(
  email: string,
  turnstileToken?: string
): Promise<ApiResponse> {
  const params = new URLSearchParams({ email })
  if (turnstileToken) {
    params.append('turnstile', turnstileToken)
  }
  const res = await api.get(`/api/verification?${params}`)
  return res.data
}

/**
 * Change the account password. rc51 requires a one-time security proof for
 * every password change (scope account.password.change / account.password.set).
 */
export async function changeAccountPassword(
  data: { original_password?: string; password: string },
  proofToken: string
): Promise<ApiResponse> {
  const res = await api.put(
    '/api/user/self',
    data,
    withProofHeader(proofToken)
  )
  return res.data
}

/**
 * Step 1 of email binding: the only step that needs a security proof.
 * The proof context must be exactly { provider: 'email', email }.
 */
export async function startEmailBinding(
  email: string,
  proofToken: string
): Promise<ApiResponse> {
  const res = await api.post(
    '/api/oauth/email/bind/start',
    { email },
    withProofHeader(proofToken)
  )
  return res.data
}

/** Step 2: resend a code using the flow token from step 1. */
export async function resendEmailBinding(
  flowToken: string
): Promise<ApiResponse> {
  const res = await api.post('/api/oauth/email/bind/resend', {
    flow_token: flowToken,
  })
  return res.data
}

/**
 * Step 3: finish binding. The flow token carries the original authorization,
 * so no proof header is needed here.
 */
export async function bindEmail(
  flowToken: string,
  newCode: string,
  oldCode: string
): Promise<ApiResponse> {
  const res = await api.post('/api/oauth/email/bind', {
    flow_token: flowToken,
    new_code: newCode,
    old_code: oldCode,
  })
  return res.data
}

/**
 * Bind WeChat account
 */
export async function bindWeChat(
  code: string,
  proofToken?: string
): Promise<ApiResponse> {
  const res = await api.get(
    `/api/oauth/wechat/bind?code=${code}`,
    withProofHeader(proofToken)
  )
  return res.data
}

// ============================================================================
// Custom OAuth Binding APIs
// ============================================================================

export interface CustomOAuthBinding {
  provider_id: string
  provider_name: string
  external_id?: string
}

/**
 * Get current user's custom OAuth bindings
 */
export async function getSelfOAuthBindings(): Promise<
  ApiResponse<CustomOAuthBinding[]>
> {
  const res = await api.get('/api/user/oauth/bindings')
  return res.data
}

/**
 * Unbind a custom OAuth provider for current user
 */
export async function unbindCustomOAuth(
  providerId: string,
  proofToken?: string
): Promise<ApiResponse> {
  const res = await api.delete(
    `/api/user/oauth/bindings/${providerId}`,
    withProofHeader(proofToken)
  )
  return res.data
}

// ============================================================================
// Login Session APIs
// ============================================================================

/** List devices currently signed in to this account. */
export async function getLoginSessions(): Promise<ApiResponse<LoginSession[]>> {
  const res = await api.get('/api/user/sessions')
  return res.data
}

/** Sign out one device. `sid` is the session id shown in the list. */
export async function revokeLoginSession(sid: string): Promise<ApiResponse> {
  const res = await api.delete(`/api/user/sessions/${encodeURIComponent(sid)}`)
  return res.data
}

/** Sign out every device except the one making this request. */
export async function revokeOtherLoginSessions(): Promise<ApiResponse> {
  const res = await api.post('/api/user/sessions/revoke-others')
  return res.data
}

// ============================================================================
// Checkin APIs
// ============================================================================

/**
 * Get checkin status for a specific month
 */
export async function getCheckinStatus(
  month: string
): Promise<ApiResponse<CheckinStatusResponse>> {
  const res = await api.get(`/api/user/checkin?month=${month}`)
  return res.data
}

/**
 * Perform daily checkin
 */
export async function performCheckin(
  turnstileToken?: string
): Promise<ApiResponse<CheckinResponse>> {
  const url = turnstileToken
    ? `/api/user/checkin?turnstile=${encodeURIComponent(turnstileToken)}`
    : '/api/user/checkin'
  const res = await api.post(url)
  return res.data
}
