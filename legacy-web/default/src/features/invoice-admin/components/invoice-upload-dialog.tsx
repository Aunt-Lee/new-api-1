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
import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { Dialog } from '@/components/dialog'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'

import { useAdminUploadInvoice } from '../hooks/use-invoice-admin'

const MAX_PDF_BYTES = 10 * 1024 * 1024

interface InvoiceUploadDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  applicationId: number
}

export function InvoiceUploadDialog(props: InvoiceUploadDialogProps) {
  const { t } = useTranslation()
  const fileInput = useRef<HTMLInputElement>(null)
  const [file, setFile] = useState<File | null>(null)
  const upload = useAdminUploadInvoice()

  function handleFileChange(next: File | null) {
    if (!next) {
      setFile(null)
      return
    }
    if (next.size > MAX_PDF_BYTES) {
      toast.error(t('Invoice PDF must be 10MB or less'))
      setFile(null)
      return
    }
    if (!next.name.toLowerCase().endsWith('.pdf')) {
      toast.error(t('Only PDF files are accepted'))
      setFile(null)
      return
    }
    setFile(next)
  }

  function resetFile() {
    setFile(null)
    if (fileInput.current) fileInput.current.value = ''
  }

  function handleOpenChange(next: boolean) {
    if (!next) resetFile()
    props.onOpenChange(next)
  }

  async function handleUpload() {
    if (!file || props.applicationId <= 0) return
    try {
      const result = await upload.mutateAsync({
        id: props.applicationId,
        file,
      })
      if (!result) return
      if (result.email_sent) {
        toast.success(t('Invoice uploaded and email sent'))
      } else {
        toast.warning(
          t('Invoice uploaded, but the email failed to send. Use Resend Email to retry.')
        )
      }
      resetFile()
      props.onOpenChange(false)
    } catch {
      // HTTP failures are surfaced by the global API interceptor.
    }
  }

  return (
    <Dialog
      open={props.open}
      onOpenChange={handleOpenChange}
      title={t('Upload Invoice')}
      description={t('Upload a PDF invoice no larger than 10MB')}
      contentClassName='max-sm:w-[calc(100vw-1.5rem)] sm:max-w-md'
      contentHeight='auto'
      bodyClassName='space-y-4'
      footerClassName='grid grid-cols-2 gap-2 sm:flex sm:justify-end'
      footer={
        <>
          <Button
            variant='outline'
            onClick={() => handleOpenChange(false)}
            disabled={upload.isPending}
          >
            {t('Cancel')}
          </Button>
          <Button onClick={handleUpload} disabled={!file || upload.isPending}>
            {upload.isPending ? <Loader2 className='mr-2 h-4 w-4 animate-spin' /> : null}
            {t('Upload PDF')}
          </Button>
        </>
      }
    >
      <div className='space-y-2'>
        <Label htmlFor='invoice-pdf'>{t('Invoice PDF (≤10MB)')}</Label>
        <Input
          id='invoice-pdf'
          ref={fileInput}
          type='file'
          accept='application/pdf,.pdf'
          onChange={(event) => handleFileChange(event.target.files?.[0] ?? null)}
        />
        <p className='text-muted-foreground text-xs'>
          {t('Uploading marks the application as invoiced and sends the email')}
        </p>
      </div>
    </Dialog>
  )
}
