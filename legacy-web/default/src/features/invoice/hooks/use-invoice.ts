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
  cancelInvoiceApplication,
  downloadInvoicePdf,
  getInvoice,
  getMyInvoices,
} from '../api'
import type { InvoiceApplication } from '../types'

import { useRefreshInvoiceUnread } from './use-invoice-unread'

export const INVOICE_QUERY_KEYS = {
  myList: ['invoice', 'my-list'] as const,
  detail: (id: number) => ['invoice', 'detail', id] as const,
}

export function useMyInvoices(page: number, pageSize: number) {
  return useQuery({
    queryKey: [...INVOICE_QUERY_KEYS.myList, page, pageSize] as const,
    queryFn: () => getMyInvoices(page, pageSize),
    retry: false,
    placeholderData: (previous) => previous,
  })
}

export function useInvoiceDetail(id: number | null) {
  return useQuery<InvoiceApplication | null>({
    queryKey: INVOICE_QUERY_KEYS.detail(id ?? 0),
    queryFn: () => getInvoice(id as number),
    enabled: id !== null && id > 0,
    retry: false,
  })
}

export function useDownloadInvoice() {
  return useMutation({
    mutationFn: async (id: number) => {
      const blob = await downloadInvoicePdf(id)
      const url = URL.createObjectURL(blob)
      const anchor = document.createElement('a')
      anchor.href = url
      anchor.download = `invoice-${id}.pdf`
      document.body.appendChild(anchor)
      anchor.click()
      anchor.remove()
      URL.revokeObjectURL(url)
    },
  })
}

export function useCancelInvoice() {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const refreshInvoiceUnread = useRefreshInvoiceUnread()
  return useMutation({
    mutationFn: (id: number) => cancelInvoiceApplication(id),
    onSuccess: (ok) => {
      if (ok) {
        toast.success(t('Invoice application cancelled'))
        void queryClient.invalidateQueries({ queryKey: INVOICE_QUERY_KEYS.myList })
        // Defensive reconciliation: cancelling may affect either badge scope.
        refreshInvoiceUnread('self')
        refreshInvoiceUnread('global')
      }
    },
  })
}
