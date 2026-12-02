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
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useCallback, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { useRequestProof } from '@/features/auth/secure-verification'
import { handleServerError } from '@/lib/handle-server-error'
import { createServerError } from '@/lib/server-error-message'

import {
  createAccessToken,
  getAccessTokenCatalog,
  listAccessTokens,
  revokeAccessToken,
  revokeLegacyAccessToken,
  updateAccessToken,
} from '../api'
import type {
  AccessTokenInput,
  AccessTokenList,
  AccessTokenUpdate,
} from '../types'

const listQueryKey = ['profile', 'access-tokens', 'list'] as const
const catalogQueryKey = ['profile', 'access-tokens', 'catalog'] as const

// ============================================================================
// Access Tokens Hook (multi-token management)
// ============================================================================

export function useAccessTokens() {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const requestProof = useRequestProof()
  const [pending, setPending] = useState(false)
  // The plaintext token returned by create; shown once, never cached.
  const [createdToken, setCreatedToken] = useState<string | null>(null)

  const listQuery = useQuery({
    queryKey: listQueryKey,
    queryFn: async (): Promise<AccessTokenList> => {
      const response = await listAccessTokens()
      if (!response.success) {
        throw createServerError(response, t('Failed to load access tokens'))
      }
      return response.data ?? { items: [], legacy: null }
    },
  })

  const catalogQuery = useQuery({
    queryKey: catalogQueryKey,
    queryFn: async () => {
      const response = await getAccessTokenCatalog()
      if (!response.success) {
        throw createServerError(response, t('Failed to load access tokens'))
      }
      return response.data
    },
  })

  const invalidateList = useCallback(
    () => queryClient.invalidateQueries({ queryKey: listQueryKey }),
    [queryClient]
  )

  const create = useCallback(
    async (input: AccessTokenInput): Promise<boolean> => {
      if (pending) return false
      setPending(true)
      try {
        const proof = await requestProof({
          scope: 'access_token.generate',
          context: {
            scopes: input.scopes,
            expires_at: input.expires_at,
          },
        })
        if (!proof) return false
        const response = await createAccessToken(input, proof.proof_token)
        if (!response.success || !response.data?.token) {
          throw createServerError(response, t('Failed to generate token'))
        }
        setCreatedToken(response.data.token)
        await invalidateList()
        return true
      } catch (error) {
        handleServerError(error, t('Failed to generate token'))
        return false
      } finally {
        setPending(false)
      }
    },
    [invalidateList, pending, requestProof, t]
  )

  // A name-only edit saves directly; changing the grant asks for security
  // verification bound to the token and the new scopes.
  const update = useCallback(
    async (id: number, input: AccessTokenUpdate): Promise<boolean> => {
      if (pending) return false
      setPending(true)
      try {
        let proofToken: string | undefined
        if (input.scopes) {
          const proof = await requestProof({
            scope: 'access_token.update',
            context: { token_id: id, scopes: input.scopes },
          })
          if (!proof) return false
          proofToken = proof.proof_token
        }
        const response = await updateAccessToken(id, input, proofToken)
        if (!response.success) {
          throw createServerError(response, t('Failed to update access token'))
        }
        await invalidateList()
        toast.success(t('Saved successfully'))
        return true
      } catch (error) {
        handleServerError(error, t('Failed to update access token'))
        return false
      } finally {
        setPending(false)
      }
    },
    [invalidateList, pending, requestProof, t]
  )

  const revoke = useCallback(
    async (id: number): Promise<boolean> => {
      if (pending) return false
      setPending(true)
      try {
        const proof = await requestProof({
          scope: 'access_token.revoke',
          context: { token_id: id },
        })
        if (!proof) return false
        const response = await revokeAccessToken(id, proof.proof_token)
        if (!response.success) {
          throw createServerError(response, t('Failed to revoke access token'))
        }
        await invalidateList()
        toast.success(t('Access token revoked'))
        return true
      } catch (error) {
        handleServerError(error, t('Failed to revoke access token'))
        return false
      } finally {
        setPending(false)
      }
    },
    [invalidateList, pending, requestProof, t]
  )

  const revokeLegacy = useCallback(async (): Promise<boolean> => {
    if (pending) return false
    setPending(true)
    try {
      const proof = await requestProof({
        scope: 'access_token.revoke',
        context: { legacy: true },
      })
      if (!proof) return false
      const response = await revokeLegacyAccessToken(proof.proof_token)
      if (!response.success) {
        throw createServerError(response, t('Failed to revoke access token'))
      }
      await invalidateList()
      toast.success(t('Access token revoked'))
      return true
    } catch (error) {
      handleServerError(error, t('Failed to revoke access token'))
      return false
    } finally {
      setPending(false)
    }
  }, [invalidateList, pending, requestProof, t])

  const clearCreatedToken = useCallback(() => {
    setCreatedToken(null)
  }, [])

  return {
    list: listQuery,
    catalog: catalogQuery,
    createdToken,
    clearCreatedToken,
    pending,
    create,
    update,
    revoke,
    revokeLegacy,
  }
}
