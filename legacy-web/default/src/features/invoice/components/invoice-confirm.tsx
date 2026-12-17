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
import { Loader2 } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { Button } from '@/components/ui/button'
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'

import { formatCents } from '../lib/fee'
import {
  INVOICE_CATEGORY_FIXED,
  INVOICE_ITEMS,
  INVOICE_TYPES,
  type CreateInvoiceApplicationData,
  type CreateInvoiceApplicationRequest,
} from '../types'
import { InvoiceFeeSummary } from './invoice-fee-summary'

interface InvoiceConfirmProps {
  request: CreateInvoiceApplicationRequest
  created: CreateInvoiceApplicationData
  paying: boolean
  onBack: () => void
  onPay: () => void
}

export function InvoiceConfirm(props: InvoiceConfirmProps) {
  const { t } = useTranslation()
  const { request, created } = props
  const typeLabel = t(
    INVOICE_TYPES.find((item) => item.value === request.invoice_type)?.labelKey ??
      'Invoice Type'
  )
  const itemLabel = t(
    INVOICE_ITEMS.find((item) => item.value === request.invoice_item)?.labelKey ??
      'Invoice Item'
  )

  const rows: { label: string; value: string }[] = [
    { label: t('Buyer Name'), value: request.buyer_name },
    { label: t('Taxpayer ID'), value: request.taxpayer_id },
    { label: t('Invoice Amount (CNY)'), value: `¥${formatCents(created.amount_cents)}` },
    { label: t('Invoice Type'), value: typeLabel },
    { label: t('Invoice Category'), value: INVOICE_CATEGORY_FIXED },
    { label: t('Invoice Item'), value: itemLabel },
    { label: t('Invoice Email'), value: request.email },
  ]
  if (request.details) {
    rows.push({ label: t('Invoice Details (Optional)'), value: request.details })
  }

  return (
    <Card className='mx-auto w-full max-w-2xl'>
      <CardHeader>
        <CardTitle>{t('Review Application')}</CardTitle>
        <CardDescription>{t('Confirm the invoice information before payment')}</CardDescription>
      </CardHeader>
      <CardContent className='space-y-4'>
        <dl className='divide-border divide-y'>
          {rows.map((row) => (
            <div key={row.label} className='flex flex-col gap-1 py-2 sm:flex-row sm:gap-4'>
              <dt className='text-muted-foreground w-40 shrink-0 text-sm'>
                {row.label}
              </dt>
              <dd className='text-sm break-words'>{row.value}</dd>
            </div>
          ))}
        </dl>
        <InvoiceFeeSummary feeCents={created.fee_cents} />
        <div className='flex flex-col gap-2 sm:flex-row sm:justify-end'>
          <Button variant='outline' onClick={props.onBack} disabled={props.paying}>
            {t('Back')}
          </Button>
          <Button onClick={props.onPay} disabled={props.paying}>
            {props.paying ? <Loader2 className='mr-2 h-4 w-4 animate-spin' /> : null}
            {t('Confirm and Pay')}
          </Button>
        </div>
        <p className='text-muted-foreground text-xs'>
          {t('The handling fee is paid separately and does not use your wallet balance')}
        </p>
      </CardContent>
    </Card>
  )
}
