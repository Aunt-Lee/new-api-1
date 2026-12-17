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
import { AlertTriangle, Loader2 } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'

import {
  INVOICE_STATUS_BADGE_VARIANTS,
  INVOICE_STATUS_LABEL_KEYS,
} from '@/features/invoice/lib/status'
import { formatCents } from '@/features/invoice/lib/fee'
import {
  INVOICE_ITEMS,
  INVOICE_TYPES,
  type InvoiceApplication,
} from '@/features/invoice/types'

import {
  useAdminCancelInvoice,
  useAdminRefundInvoice,
  useAdminResendEmail,
} from '../hooks/use-invoice-admin'
import { InvoiceCorrectionDialog } from './invoice-correction-dialog'
import { InvoiceUploadDialog } from './invoice-upload-dialog'

interface InvoiceAdminDetailProps {
  application: InvoiceApplication | null
  isPending: boolean
}

type ConfirmAction = 'cancel' | 'refund'

export function InvoiceAdminDetail(props: InvoiceAdminDetailProps) {
  const { t } = useTranslation()
  const [uploadOpen, setUploadOpen] = useState(false)
  const [correctionOpen, setCorrectionOpen] = useState(false)
  const [confirmAction, setConfirmAction] = useState<ConfirmAction | null>(null)
  const resend = useAdminResendEmail()
  const cancel = useAdminCancelInvoice()
  const refund = useAdminRefundInvoice()

  if (props.isPending) {
    return (
      <div className='text-muted-foreground flex h-full items-center justify-center gap-2 text-sm'>
        <Loader2 className='h-4 w-4 animate-spin' />
        {t('Loading invoice details')}
      </div>
    )
  }

  if (!props.application) {
    return (
      <div className='text-muted-foreground flex h-full items-center justify-center text-sm'>
        {t('Select an invoice application to view details')}
      </div>
    )
  }

  const app = props.application
  const typeLabel = t(
    INVOICE_TYPES.find((item) => item.value === app.invoice_type)?.labelKey ??
      'Invoice Type'
  )
  const itemLabel = t(
    INVOICE_ITEMS.find((item) => item.value === app.invoice_item)?.labelKey ??
      'Invoice Item'
  )
  const formatTime = (seconds: number) =>
    seconds > 0 ? new Date(seconds * 1000).toLocaleString() : '—'

  const rows: { label: string; value: string }[] = [
    { label: t('Application ID'), value: String(app.id) },
    { label: t('User ID'), value: String(app.user_id) },
    { label: t('Buyer Name'), value: app.buyer_name },
    { label: t('Taxpayer ID'), value: app.taxpayer_id },
    { label: t('Invoice Amount (CNY)'), value: `¥${formatCents(app.amount_cents)}` },
    { label: t('Handling fee (USD)'), value: `$${formatCents(app.fee_cents)}` },
    { label: t('Invoice Type'), value: typeLabel },
    { label: t('Invoice Category'), value: app.invoice_category },
    { label: t('Invoice Item'), value: itemLabel },
    { label: t('Invoice Email'), value: app.email },
    { label: t('Trade No'), value: app.trade_no || '—' },
    { label: t('Invoice File'), value: app.invoice_file_name || '—' },
    { label: t('Created At'), value: formatTime(app.created_at) },
    { label: t('Invoiced At'), value: formatTime(app.invoiced_at) },
    {
      label: t('Email Sent At'),
      value: app.email_sent_at > 0 ? formatTime(app.email_sent_at) : t('Not sent'),
    },
  ]
  if (app.correction_reason) {
    rows.push({
      label: t('Correction Reason'),
      value: app.correction_reason,
    })
  }
  if (app.details) {
    rows.push({ label: t('Invoice Details (Optional)'), value: app.details })
  }

  return (
    <Card className='h-full overflow-auto'>
      <CardHeader>
        <CardTitle className='flex flex-wrap items-center justify-between gap-2'>
          {t('Invoice Application')}
          <span className='flex flex-wrap items-center gap-1.5'>
            {app.orphan_paid ? (
              <Badge variant='destructive'>
                {t('Orphan Paid (Manual Refund)')}
              </Badge>
            ) : null}
            <Badge variant={INVOICE_STATUS_BADGE_VARIANTS[app.status]}>
              {t(INVOICE_STATUS_LABEL_KEYS[app.status])}
            </Badge>
          </span>
        </CardTitle>
        <CardDescription>
          {t('Application ID')}: {app.id}
        </CardDescription>
      </CardHeader>
      <CardContent className='space-y-4'>
        {app.orphan_paid ? (
          <div className='border-destructive/40 bg-destructive/5 text-destructive space-y-1 rounded-lg border p-3 text-sm'>
            <p className='flex items-center gap-2 font-medium'>
              <AlertTriangle className='h-4 w-4 shrink-0' />
              {t('Orphan Paid (Manual Refund)')}
            </p>
            <p className='text-xs'>
              {t(
                'This application has an abnormal payment that is not linked to a valid invoice. Refund it manually.'
              )}
            </p>
            <dl className='grid gap-1 text-xs sm:grid-cols-2'>
              <div>
                <dt className='opacity-80'>{t('Orphan Payment Order')}</dt>
                <dd className='break-all font-medium'>
                  {app.orphan_trade_no || '—'}
                </dd>
              </div>
              <div>
                <dt className='opacity-80'>{t('Paid Fee')}</dt>
                <dd className='font-medium'>
                  ${formatCents(app.orphan_fee_cents ?? 0)}
                </dd>
              </div>
              <div>
                <dt className='opacity-80'>{t('Payment Time')}</dt>
                <dd className='font-medium'>{formatTime(app.orphan_paid_at ?? 0)}</dd>
              </div>
            </dl>
          </div>
        ) : null}
        <dl className='divide-border divide-y'>
          {rows.map((row) => (
            <div key={row.label} className='flex flex-col gap-1 py-2 sm:flex-row sm:gap-4'>
              <dt className='text-muted-foreground w-32 shrink-0 text-sm'>
                {row.label}
              </dt>
              <dd className='text-sm break-words'>{row.value}</dd>
            </div>
          ))}
        </dl>
        <div className='flex flex-wrap gap-2'>
          <Button
            variant='outline'
            size='sm'
            disabled={app.status !== 'pending_invoice'}
            onClick={() => setCorrectionOpen(true)}
          >
            {t('Request Correction')}
          </Button>
          <Button
            variant='outline'
            size='sm'
            disabled={app.status !== 'pending_invoice'}
            onClick={() => setUploadOpen(true)}
          >
            {t('Upload Invoice')}
          </Button>
          <Button
            variant='outline'
            size='sm'
            disabled={app.status !== 'invoiced' || resend.isPending}
            onClick={() => resend.mutate(app.id)}
          >
            {t('Resend Email')}
          </Button>
          <Button
            variant='outline'
            size='sm'
            disabled={app.status !== 'pending_payment' || cancel.isPending}
            onClick={() => setConfirmAction('cancel')}
          >
            {t('Cancel')}
          </Button>
          <Button
            variant='destructive'
            size='sm'
            disabled={
              (app.status !== 'invoiced' &&
                app.status !== 'pending_invoice' &&
                app.status !== 'needs_correction') ||
              refund.isPending
            }
            onClick={() => setConfirmAction('refund')}
          >
            {t('Mark Refunded')}
          </Button>
        </div>
        <p className='text-muted-foreground text-xs'>
          {t('Refund is a status-only action; the handling fee never entered a wallet balance')}
        </p>
      </CardContent>
      <InvoiceUploadDialog
        open={uploadOpen}
        onOpenChange={setUploadOpen}
        applicationId={app.id}
      />
      <InvoiceCorrectionDialog
        open={correctionOpen}
        onOpenChange={setCorrectionOpen}
        applicationId={app.id}
      />
      <AlertDialog
        open={confirmAction !== null}
        onOpenChange={(open) => {
          if (!open) setConfirmAction(null)
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {confirmAction === 'cancel'
                ? t('Cancel Application')
                : t('Mark Refunded')}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {confirmAction === 'cancel'
                ? t(
                    'This will cancel the invoice application. A cancelled application cannot be restored.'
                  )
                : t('Mark this invoice as refunded?')}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={cancel.isPending || refund.isPending}>
              {t('Back')}
            </AlertDialogCancel>
            <AlertDialogAction
              variant='destructive'
              disabled={cancel.isPending || refund.isPending}
              onClick={() => {
                const action = confirmAction
                setConfirmAction(null)
                if (action === 'cancel') cancel.mutate(app.id)
                if (action === 'refund') refund.mutate(app.id)
              }}
            >
              {confirmAction === 'cancel'
                ? t('Confirm Cancel')
                : t('Confirm Refund')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Card>
  )
}
