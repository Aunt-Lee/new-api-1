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

import type { ApiResponse, PasskeyOptionsPayload, PasskeyStatus } from './types'

export async function getPasskeyStatus(): Promise<ApiResponse<PasskeyStatus>> {
  const res = await api.get<ApiResponse<PasskeyStatus>>('/api/user/passkey')
  return res.data
}

export async function beginPasskeyRegistration(
  proofToken?: string
): Promise<ApiResponse<PasskeyOptionsPayload>> {
  const res = await api.post<ApiResponse<PasskeyOptionsPayload>>(
    '/api/user/passkey/register/begin',
    undefined,
    withProofHeader(proofToken)
  )
  return res.data
}

export async function finishPasskeyRegistration(
  flowToken: string,
  payload: Record<string, unknown>,
  proofToken?: string
): Promise<ApiResponse> {
  const res = await api.post<ApiResponse>(
    '/api/user/passkey/register/finish',
    { flow_token: flowToken, credential: payload },
    withProofHeader(proofToken)
  )
  return res.data
}

export async function deletePasskey(proofToken?: string): Promise<ApiResponse> {
  const res = await api.delete<ApiResponse>(
    '/api/user/passkey',
    withProofHeader(proofToken)
  )
  return res.data
}

export async function beginPasskeyLogin(): Promise<
  ApiResponse<PasskeyOptionsPayload>
> {
  const res = await api.post<ApiResponse<PasskeyOptionsPayload>>(
    '/api/user/passkey/login/begin'
  )
  return res.data
}

export async function finishPasskeyLogin(
  flowToken: string,
  payload: Record<string, unknown>
): Promise<ApiResponse> {
  const res = await api.post<ApiResponse>(
    '/api/user/passkey/login/finish',
    { flow_token: flowToken, credential: payload },
    { skipAuthRefresh: true }
  )
  return res.data
}

/**
 * Second factor during login: start a Passkey assertion bound to the login
 * challenge. This is a different endpoint from the passwordless login flow.
 */
export async function beginLoginVerification(
  loginFlowToken: string
): Promise<ApiResponse<PasskeyOptionsPayload>> {
  const res = await api.post<ApiResponse<PasskeyOptionsPayload>>(
    '/api/user/login/passkey/begin',
    { flow_token: loginFlowToken },
    { skipAuthRefresh: true }
  )
  return res.data
}

export async function finishLoginVerification(
  loginFlowToken: string,
  passkeyFlowToken: string,
  payload: Record<string, unknown>
): Promise<ApiResponse> {
  const res = await api.post<ApiResponse>(
    '/api/user/login/passkey/finish',
    {
      flow_token: loginFlowToken,
      passkey_flow_token: passkeyFlowToken,
      credential: payload,
    },
    { skipAuthRefresh: true }
  )
  return res.data
}
