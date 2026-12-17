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
import { useCallback } from 'react'

import {
  getAdminInvoiceUnreadCount,
  getSelfInvoiceUnreadCount,
} from '../api'
import type {
  InvoiceUnreadCountData,
  InvoiceUnreadScope,
  InvoiceUnreadSnapshot,
} from '../types'

/** Build-time polling interval for the badge query (no runtime env var). */
export const INVOICE_UNREAD_POLL_MS = 30_000

/** Backoff ladder on consecutive failures: 30s -> 60s -> 120s (capped). */
export const INVOICE_UNREAD_BACKOFF_STEPS_MS = [
  INVOICE_UNREAD_POLL_MS,
  INVOICE_UNREAD_POLL_MS * 2,
  INVOICE_UNREAD_POLL_MS * 4,
] as const

/** Stable query-key root shared by the sidebar, pages and detail panels. */
export const INVOICE_UNREAD_QUERY_KEYS = {
  unread: ['invoice', 'unread'] as const,
} as const

export function invoiceUnreadQueryKey(scope: InvoiceUnreadScope) {
  return [...INVOICE_UNREAD_QUERY_KEYS.unread, scope] as const
}

/**
 * Last successfully observed badge per scope, kept outside React so it
 * survives remounts (sidebar / command menu / pages share one query key).
 * On failure the badge is never cleared and never flickers.
 */
const lastSuccessfulCount: Record<InvoiceUnreadScope, number> = {
  self: 0,
  global: 0,
}

function normalizeCount(
  data: InvoiceUnreadCountData | undefined,
  scope: InvoiceUnreadScope
) {
  if (data && typeof data.count === 'number' && Number.isFinite(data.count)) {
    return Math.max(0, Math.trunc(data.count))
  }
  return lastSuccessfulCount[scope]
}

/**
 * Single unread-badge polling query for the whole application, mirroring the
 * ticket badge hook. The global QueryClient disables focus refetch and installs
 * an `onError` handler that navigates to `/500` on HTTP 500, so this hook:
 *   - explicitly overrides every polling / visibility / staleness option,
 *   - NEVER lets an error escape `queryFn` (it returns the last good badge),
 *   - pauses the interval while the page is hidden,
 *   - refetches immediately when the page becomes visible again,
 *   - backs off 30 -> 60 -> 120s (capped) on consecutive failures.
 */
export function useInvoiceUnread(
  scope: InvoiceUnreadScope,
  enabled = true
): number {
  const queryClient = useQueryClient()
  const queryKey = invoiceUnreadQueryKey(scope)

  const query = useQuery<InvoiceUnreadSnapshot>({
    queryKey,
    enabled,
    queryFn: async () => {
      const previous = queryClient.getQueryData<InvoiceUnreadSnapshot>(queryKey)
      try {
        const data =
          scope === 'self'
            ? await getSelfInvoiceUnreadCount()
            : await getAdminInvoiceUnreadCount()
        const count = normalizeCount(data, scope)
        lastSuccessfulCount[scope] = count
        return { count, failures: 0 }
      } catch {
        // Swallow everything (including AxiosError). A backend 5xx must never
        // reach the global queryCache.onError and redirect the whole site.
        const failures = Math.min(
          (previous?.failures ?? 0) + 1,
          INVOICE_UNREAD_BACKOFF_STEPS_MS.length
        )
        return { count: lastSuccessfulCount[scope], failures }
      }
    },
    refetchInterval: (q) => {
      const failures = q.state.data?.failures ?? 0
      const index = Math.min(failures, INVOICE_UNREAD_BACKOFF_STEPS_MS.length - 1)
      return INVOICE_UNREAD_BACKOFF_STEPS_MS[index]
    },
    // Explicit overrides of the global QueryClient defaults.
    refetchIntervalInBackground: false,
    refetchOnWindowFocus: 'always',
    staleTime: 0,
    retry: false,
    gcTime: Infinity,
  })

  return query.data?.count ?? 0
}

/**
 * Write a badge value returned by a successful mutation into the shared cache
 * (no extra request). Accepts a number or an updater receiving the current
 * value; the result is always clamped to a non-negative integer.
 */
export function useApplyInvoiceUnread() {
  const queryClient = useQueryClient()
  return useCallback(
    (
      scope: InvoiceUnreadScope,
      next: number | ((current: number) => number)
    ) => {
      const queryKey = invoiceUnreadQueryKey(scope)
      const cached = queryClient.getQueryData<InvoiceUnreadSnapshot>(queryKey)?.count
      const current =
        typeof cached === 'number' && Number.isFinite(cached)
          ? cached
          : lastSuccessfulCount[scope]
      const raw = typeof next === 'function' ? next(current) : next
      const safe = Number.isFinite(raw) ? Math.max(0, Math.trunc(raw)) : 0
      lastSuccessfulCount[scope] = safe
      queryClient.setQueryData<InvoiceUnreadSnapshot>(queryKey, {
        count: safe,
        failures: 0,
      })
    },
    [queryClient]
  )
}

/**
 * Force a fresh count from the backend. With a scope, only that badge is
 * invalidated; with no scope the shared root invalidates both badges.
 */
export function useRefreshInvoiceUnread() {
  const queryClient = useQueryClient()
  return useCallback(
    (scope?: InvoiceUnreadScope) => {
      void queryClient.invalidateQueries({
        queryKey: scope
          ? invoiceUnreadQueryKey(scope)
          : INVOICE_UNREAD_QUERY_KEYS.unread,
      })
    },
    [queryClient]
  )
}
