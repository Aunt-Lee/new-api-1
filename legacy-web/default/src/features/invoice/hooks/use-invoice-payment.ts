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
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { requestInvoicePay } from '../api'
import { INVOICE_QUERY_KEYS } from './use-invoice'

/**
 * The handling fee is paid in its own hosted checkout session. No wallet
 * balance is involved; the browser is redirected to the returned URL.
 */
export function useInvoicePayment() {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (appId: number) =>
      requestInvoicePay({ app_id: appId, provider: 'waffo_pancake' }),
    onSuccess: (result) => {
      // Business failures are already toasted with the backend message.
      if (!result) return
      if (!result.checkout_url) {
        toast.error(t('Failed to start the invoice payment'))
        return
      }
      void queryClient.invalidateQueries({ queryKey: INVOICE_QUERY_KEYS.myList })
      window.location.assign(result.checkout_url)
    },
  })
}
