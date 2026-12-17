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
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import {
  useApplyInvoiceUnread,
  useRefreshInvoiceUnread,
} from '@/features/invoice/hooks/use-invoice-unread'

import {
  cancelInvoiceAsAdmin,
  getAdminInvoice,
  getAdminInvoices,
  refundInvoice,
  requestInvoiceCorrection,
  resendInvoiceEmail,
  uploadAdminInvoice,
} from '../api'
import type { InvoiceApplication, PageInfo } from '../types'

export const ADMIN_INVOICE_QUERY_KEYS = {
  list: ['invoice-admin', 'list'] as const,
  detail: (id: number) => ['invoice-admin', 'detail', id] as const,
}

export function useAdminInvoices(
  page: number,
  pageSize: number,
  status: string,
  keyword: string
) {
  // Defensive guard: the list UI may hand over its 'all' sentinel value, which
  // must never be forwarded to the backend as a real status filter.
  const normalizedStatus = status === 'all' ? '' : status
  return useQuery<PageInfo<InvoiceApplication> | null>({
    queryKey: [
      ...ADMIN_INVOICE_QUERY_KEYS.list,
      page,
      pageSize,
      normalizedStatus,
      keyword,
    ] as const,
    queryFn: () =>
      getAdminInvoices({
        p: page,
        page_size: pageSize,
        ...(normalizedStatus ? { status: normalizedStatus } : {}),
        ...(keyword.trim() ? { keyword: keyword.trim() } : {}),
      }),
    retry: false,
    placeholderData: (previous) => previous,
  })
}

export function useAdminInvoiceDetail(id: number | null) {
  return useQuery<InvoiceApplication | null>({
    queryKey: ADMIN_INVOICE_QUERY_KEYS.detail(id ?? 0),
    queryFn: () => getAdminInvoice(id as number),
    enabled: id !== null && id > 0,
    retry: false,
  })
}

function useAdminAction(
  action: (id: number) => Promise<boolean>,
  successKey: string
) {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const refreshInvoiceUnread = useRefreshInvoiceUnread()
  return useMutation({
    mutationFn: action,
    onSuccess: (ok, id) => {
      // Business failures already toast the backend message; HTTP errors are
      // handled by the global interceptor.
      if (!ok) return
      toast.success(t(successKey))
      void queryClient.invalidateQueries({ queryKey: ADMIN_INVOICE_QUERY_KEYS.list })
      void queryClient.invalidateQueries({
        queryKey: ADMIN_INVOICE_QUERY_KEYS.detail(id),
      })
      refreshInvoiceUnread('global')
    },
  })
}

export function useAdminResendEmail() {
  return useAdminAction(resendInvoiceEmail, 'Invoice email resent')
}

export function useAdminCancelInvoice() {
  return useAdminAction(cancelInvoiceAsAdmin, 'Invoice application cancelled')
}

export function useAdminRefundInvoice() {
  return useAdminAction(refundInvoice, 'Invoice marked as refunded')
}

export function useAdminUploadInvoice() {
  const queryClient = useQueryClient()
  const applyInvoiceUnread = useApplyInvoiceUnread()
  const refreshInvoiceUnread = useRefreshInvoiceUnread()
  return useMutation({
    mutationFn: ({ id, file }: { id: number; file: File }) =>
      uploadAdminInvoice(id, file),
    onSuccess: (result, variables) => {
      if (!result) return
      void queryClient.invalidateQueries({ queryKey: ADMIN_INVOICE_QUERY_KEYS.list })
      void queryClient.invalidateQueries({
        queryKey: ADMIN_INVOICE_QUERY_KEYS.detail(variables.id),
      })
      // Uploading resolves one pending_invoice: drop the badge immediately,
      // then let the server be the source of truth.
      applyInvoiceUnread('global', (current) => current - 1)
      refreshInvoiceUnread('global')
    },
  })
}

export function useAdminRequestCorrection() {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const applyInvoiceUnread = useApplyInvoiceUnread()
  const refreshInvoiceUnread = useRefreshInvoiceUnread()
  return useMutation({
    mutationFn: ({ id, reason }: { id: number; reason: string }) =>
      requestInvoiceCorrection(id, reason),
    onSuccess: (result, variables) => {
      if (!result) return
      if (result.email_sent) {
        toast.success(t('Invoice application returned for correction'))
      } else {
        toast.warning(
          t(
            'Returned for correction, but the notification email failed to send'
          )
        )
      }
      void queryClient.invalidateQueries({ queryKey: ADMIN_INVOICE_QUERY_KEYS.list })
      void queryClient.invalidateQueries({
        queryKey: ADMIN_INVOICE_QUERY_KEYS.detail(variables.id),
      })
      // Correction resolves one pending_invoice for the admin badge.
      applyInvoiceUnread('global', (current) => current - 1)
      refreshInvoiceUnread('global')
    },
  })
}
