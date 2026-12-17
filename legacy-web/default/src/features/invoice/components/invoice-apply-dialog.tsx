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
import { ChevronDown, Loader2 } from 'lucide-react'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { useStatus } from '@/hooks/use-status'
import { Dialog } from '@/components/dialog'
import { Button } from '@/components/ui/button'
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@/components/ui/collapsible'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Textarea } from '@/components/ui/textarea'

import { createInvoiceApplication, resubmitInvoiceApplication } from '../api'
import { formatCents, previewFeeUsdCents } from '../lib/fee'
import {
  EMPTY_INVOICE_FORM,
  INVOICE_CATEGORY_FIXED,
  INVOICE_ITEMS,
  INVOICE_TYPES,
  MIN_INVOICE_AMOUNT_CNY,
  type CreateInvoiceApplicationData,
  type CreateInvoiceApplicationRequest,
  type InvoiceApplication,
  type InvoiceFormValues,
  type InvoiceItem,
  type InvoiceType,
} from '../types'
import { InvoiceFeeSummary } from './invoice-fee-summary'

interface InvoiceApplyDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  onSubmitted?: (
    application: CreateInvoiceApplicationData,
    request: CreateInvoiceApplicationRequest
  ) => void
  editing?: InvoiceApplication | null
  onResubmitted?: () => void
}

type FieldKey = 'buyerName' | 'taxpayerId' | 'amountCny' | 'email'

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

function formValuesFromApplication(app: InvoiceApplication): InvoiceFormValues {
  return {
    buyerName: app.buyer_name,
    taxpayerId: app.taxpayer_id,
    amountCny: formatCents(app.amount_cents),
    invoiceType: app.invoice_type,
    invoiceItem: app.invoice_item,
    email: app.email,
    details: app.details ?? '',
  }
}

export function InvoiceApplyDialog(props: InvoiceApplyDialogProps) {
  const { t } = useTranslation()
  const { status } = useStatus()
  const exchangeRate = Math.max(Number(status?.usd_exchange_rate) || 7.3, 0.001)
  const isEdit = Boolean(props.editing)
  const [values, setValues] = useState<InvoiceFormValues>(EMPTY_INVOICE_FORM)
  const [detailsOpen, setDetailsOpen] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [touched, setTouched] = useState<Partial<Record<FieldKey, boolean>>>({})

  useEffect(() => {
    if (!props.open) return
    setValues(
      props.editing
        ? formValuesFromApplication(props.editing)
        : { ...EMPTY_INVOICE_FORM }
    )
    setDetailsOpen(Boolean(props.editing?.details))
    setTouched({})
  }, [props.open, props.editing])

  function update<K extends keyof InvoiceFormValues>(
    key: K,
    value: InvoiceFormValues[K]
  ) {
    setValues((previous) => ({ ...previous, [key]: value }))
  }

  function markTouched(key: FieldKey) {
    setTouched((previous) => ({ ...previous, [key]: true }))
  }

  const trimmedBuyerName = values.buyerName.trim()
  const trimmedTaxpayerId = values.taxpayerId.trim()
  const trimmedEmail = values.email.trim()
  const amountTrimmed = values.amountCny.trim()
  const amountCny = Number(amountTrimmed)

  const buyerNameError = !trimmedBuyerName ? t('Buyer name is required') : ''
  const taxpayerIdError = !trimmedTaxpayerId ? t('Taxpayer ID is required') : ''
  const feeCents = props.editing
    ? props.editing.fee_cents
    : previewFeeUsdCents(amountCny, values.invoiceType, exchangeRate)
  let amountError = ''
  if (!amountTrimmed) {
    amountError = t('Invoice amount is required')
  } else if (!Number.isFinite(amountCny) || amountCny <= 0) {
    amountError = t('Invoice amount must be a valid number')
  } else if (amountCny < MIN_INVOICE_AMOUNT_CNY) {
    amountError = t('Invoice amount must be at least ¥100.00')
  } else if (!props.editing && feeCents <= 0) {
    amountError = t('Invoice amount is too small for the handling fee')
  }
  let emailError = ''
  if (!trimmedEmail) {
    emailError = t('Invoice email is required')
  } else if (!EMAIL_PATTERN.test(trimmedEmail)) {
    emailError = t('Enter a valid email address')
  }

  const canSubmit =
    !buyerNameError && !taxpayerIdError && !amountError && !emailError

  async function handleSubmit() {
    if (!canSubmit || submitting) return
    setSubmitting(true)
    const editable = {
      buyer_name: trimmedBuyerName,
      taxpayer_id: trimmedTaxpayerId,
      invoice_item: values.invoiceItem,
      email: trimmedEmail,
      details: values.details.trim(),
    }
    try {
      if (props.editing) {
        const ok = await resubmitInvoiceApplication(props.editing.id, editable)
        if (!ok) return
        toast.success(t('Invoice information has been resubmitted'))
        props.onOpenChange(false)
        props.onResubmitted?.()
        return
      }
      const request: CreateInvoiceApplicationRequest = {
        ...editable,
        amount_cny: amountCny,
        invoice_type: values.invoiceType,
      }
      const created = await createInvoiceApplication(request)
      if (!created) return
      props.onOpenChange(false)
      props.onSubmitted?.(created, request)
    } catch {
      // HTTP failures are surfaced by the global API interceptor.
    } finally {
      setSubmitting(false)
    }
  }

  function handleOpenChange(next: boolean) {
    if (submitting && !next) return
    props.onOpenChange(next)
  }

  const typeOptions = INVOICE_TYPES.map((item) => ({
    value: item.value,
    label: t(item.labelKey),
  }))
  const itemOptions = INVOICE_ITEMS.map((item) => ({
    value: item.value,
    label: t(item.labelKey),
  }))
  const lockedTypeLabel = t(
    INVOICE_TYPES.find((item) => item.value === values.invoiceType)?.labelKey ??
      'Invoice Type'
  )

  return (
    <Dialog
      open={props.open}
      onOpenChange={handleOpenChange}
      title={isEdit ? t('Update Invoice Application') : t('Apply for Invoice')}
      description={
        isEdit
          ? t(
              'Update the information below and resubmit. You do not need to pay the handling fee again.'
            )
          : t('Fill in the invoice information below')
      }
      contentClassName='max-sm:w-[calc(100vw-1.5rem)] sm:max-w-xl'
      contentHeight='auto'
      bodyClassName='space-y-4'
      footerClassName='grid grid-cols-2 gap-2 sm:flex sm:justify-end'
      footer={
        <>
          <Button
            variant='outline'
            onClick={() => handleOpenChange(false)}
            disabled={submitting}
          >
            {t('Cancel')}
          </Button>
          <Button onClick={handleSubmit} disabled={!canSubmit || submitting}>
            {submitting ? (
              <Loader2 className='mr-2 h-4 w-4 animate-spin' />
            ) : null}
            {isEdit ? t('Resubmit Application') : t('Review Application')}
          </Button>
        </>
      }
    >
      <div className='space-y-4'>
        <div className='space-y-2'>
          <Label htmlFor='invoice-buyer-name'>
            {t('Buyer Name')} <span className='text-destructive'>*</span>
          </Label>
          <Input
            id='invoice-buyer-name'
            value={values.buyerName}
            onChange={(event) => update('buyerName', event.target.value)}
            onBlur={() => markTouched('buyerName')}
            aria-invalid={Boolean(touched.buyerName && buyerNameError)}
            placeholder={t('Enterprise, individual or overseas company name')}
            maxLength={255}
          />
          {touched.buyerName && buyerNameError ? (
            <p className='text-destructive text-xs'>{buyerNameError}</p>
          ) : null}
        </div>

        <div className='space-y-2'>
          <Label htmlFor='invoice-taxpayer-id'>
            {t('Taxpayer ID')} <span className='text-destructive'>*</span>
          </Label>
          <Input
            id='invoice-taxpayer-id'
            value={values.taxpayerId}
            onChange={(event) => update('taxpayerId', event.target.value)}
            onBlur={() => markTouched('taxpayerId')}
            aria-invalid={Boolean(touched.taxpayerId && taxpayerIdError)}
            placeholder={t('Enter the enterprise taxpayer ID')}
            maxLength={64}
          />
          {touched.taxpayerId && taxpayerIdError ? (
            <p className='text-destructive text-xs'>{taxpayerIdError}</p>
          ) : null}
        </div>

        <div className='space-y-2'>
          <Label htmlFor='invoice-amount'>
            {t('Invoice Amount (CNY)')} <span className='text-destructive'>*</span>
          </Label>
          <Input
            id='invoice-amount'
            type='number'
            min={MIN_INVOICE_AMOUNT_CNY}
            step='0.01'
            value={values.amountCny}
            onChange={(event) => update('amountCny', event.target.value)}
            onBlur={() => markTouched('amountCny')}
            disabled={isEdit}
            aria-invalid={Boolean(touched.amountCny && amountError)}
            placeholder={t('e.g. 1000.00')}
          />
          {touched.amountCny && amountError ? (
            <p className='text-destructive text-xs'>{amountError}</p>
          ) : (
            <p className='text-muted-foreground text-xs'>
              {t('Minimum invoice amount ¥100.00')}
            </p>
          )}
        </div>

        <div className='space-y-2'>
          <Label>
            {t('Invoice Type')} <span className='text-destructive'>*</span>
          </Label>
          {isEdit ? (
            <Input value={lockedTypeLabel} readOnly aria-readonly='true' />
          ) : (
            <Select
              items={typeOptions}
              value={values.invoiceType}
              onValueChange={(next) => {
                if (next !== null) update('invoiceType', next as InvoiceType)
              }}
            >
              <SelectTrigger aria-label={t('Invoice Type')}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent alignItemWithTrigger={false}>
                <SelectGroup>
                  {typeOptions.map((option) => (
                    <SelectItem key={option.value} value={option.value}>
                      {option.label}
                    </SelectItem>
                  ))}
                </SelectGroup>
              </SelectContent>
            </Select>
          )}
          {isEdit ? (
            <p className='text-muted-foreground text-xs'>
              {t('Amount and invoice type cannot be changed after payment')}
            </p>
          ) : null}
        </div>

        <div className='space-y-2'>
          <Label>{t('Invoice Category')}</Label>
          <Input value={INVOICE_CATEGORY_FIXED} readOnly aria-readonly='true' />
        </div>

        <div className='space-y-2'>
          <Label>
            {t('Invoice Item')} <span className='text-destructive'>*</span>
          </Label>
          <Select
            items={itemOptions}
            value={values.invoiceItem}
            onValueChange={(next) => {
              if (next !== null) update('invoiceItem', next as InvoiceItem)
            }}
          >
            <SelectTrigger aria-label={t('Invoice Item')}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent alignItemWithTrigger={false}>
              <SelectGroup>
                {itemOptions.map((option) => (
                  <SelectItem key={option.value} value={option.value}>
                    {option.label}
                  </SelectItem>
                ))}
              </SelectGroup>
            </SelectContent>
          </Select>
        </div>

        <div className='space-y-2'>
          <Label htmlFor='invoice-email'>
            {t('Invoice Email')} <span className='text-destructive'>*</span>
          </Label>
          <Input
            id='invoice-email'
            type='email'
            value={values.email}
            onChange={(event) => update('email', event.target.value)}
            onBlur={() => markTouched('email')}
            aria-invalid={Boolean(touched.email && emailError)}
            placeholder='name@example.com'
            maxLength={128}
          />
          {touched.email && emailError ? (
            <p className='text-destructive text-xs'>{emailError}</p>
          ) : (
            <p className='text-muted-foreground text-xs'>
              {t(
                'The invoice will be sent to this email after issuance, and can also be downloaded here'
              )}
            </p>
          )}
        </div>

        <Collapsible open={detailsOpen} onOpenChange={setDetailsOpen}>
          <CollapsibleTrigger className='text-foreground inline-flex cursor-pointer items-center gap-1 text-sm font-medium'>
            {t('Invoice Details (Optional)')}
            <ChevronDown
              className={`h-4 w-4 transition-transform ${detailsOpen ? 'rotate-180' : ''}`}
            />
          </CollapsibleTrigger>
          <CollapsibleContent className='pt-2'>
            <Textarea
              value={values.details}
              onChange={(event) => update('details', event.target.value)}
              placeholder={t('Additional invoice details')}
              maxLength={2000}
              rows={3}
            />
          </CollapsibleContent>
        </Collapsible>

        <InvoiceFeeSummary
          feeCents={feeCents}
          label={isEdit ? t('Handling fee already paid') : undefined}
        />
      </div>
    </Dialog>
  )
}
