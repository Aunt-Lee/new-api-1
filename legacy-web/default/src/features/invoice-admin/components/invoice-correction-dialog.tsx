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
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { Dialog } from '@/components/dialog'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'

import { useAdminRequestCorrection } from '../hooks/use-invoice-admin'

const MAX_REASON_LENGTH = 500

const PRESET_REASON_KEYS = [
  'Buyer name is incorrect',
  'Taxpayer ID is incorrect',
  'Email address is incorrect',
  'Invoice item or details are incorrect',
]

interface InvoiceCorrectionDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  applicationId: number
}

export function InvoiceCorrectionDialog(props: InvoiceCorrectionDialogProps) {
  const { t } = useTranslation()
  const [reason, setReason] = useState('')
  const requestCorrection = useAdminRequestCorrection()

  useEffect(() => {
    if (!props.open) setReason('')
  }, [props.open])

  const trimmedReason = reason.trim()
  const canSubmit =
    trimmedReason.length > 0 &&
    trimmedReason.length <= MAX_REASON_LENGTH &&
    !requestCorrection.isPending

  async function handleSubmit() {
    if (!canSubmit || props.applicationId <= 0) return
    try {
      const result = await requestCorrection.mutateAsync({
        id: props.applicationId,
        reason: trimmedReason,
      })
      if (!result) return
      props.onOpenChange(false)
    } catch {
      // HTTP failures are surfaced by the global API interceptor.
    }
  }

  return (
    <Dialog
      open={props.open}
      onOpenChange={props.onOpenChange}
      title={t('Return for Correction')}
      description={t(
        'Tell the user what needs to be corrected. They can edit and resubmit without paying the handling fee again.'
      )}
      contentClassName='max-sm:w-[calc(100vw-1.5rem)] sm:max-w-lg'
      contentHeight='auto'
      bodyClassName='space-y-4'
      footerClassName='grid grid-cols-2 gap-2 sm:flex sm:justify-end'
      footer={
        <>
          <Button
            variant='outline'
            onClick={() => props.onOpenChange(false)}
            disabled={requestCorrection.isPending}
          >
            {t('Cancel')}
          </Button>
          <Button onClick={handleSubmit} disabled={!canSubmit}>
            {requestCorrection.isPending ? (
              <Loader2 className='mr-2 h-4 w-4 animate-spin' />
            ) : null}
            {t('Request Correction')}
          </Button>
        </>
      }
    >
      <div className='space-y-2'>
        <Label htmlFor='invoice-correction-reason'>
          {t('Correction Reason')} <span className='text-destructive'>*</span>
        </Label>
        <div className='flex flex-wrap gap-1.5'>
          {PRESET_REASON_KEYS.map((key) => (
            <Button
              key={key}
              type='button'
              variant='outline'
              size='sm'
              onClick={() => setReason(t(key))}
            >
              {t(key)}
            </Button>
          ))}
        </div>
        <Textarea
          id='invoice-correction-reason'
          value={reason}
          onChange={(event) => setReason(event.target.value)}
          placeholder={t('Describe what needs to be corrected')}
          maxLength={MAX_REASON_LENGTH}
          rows={4}
        />
        <div className='flex items-center justify-between gap-2'>
          <p className='text-muted-foreground text-xs'>
            {t(
              'The user will see the reason in My Invoices and receive an email notification.'
            )}
          </p>
          <span className='text-muted-foreground text-xs'>
            {reason.length}/{MAX_REASON_LENGTH}
          </span>
        </div>
      </div>
    </Dialog>
  )
}
