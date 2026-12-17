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
import { Plus } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { SectionPageLayout } from '@/components/layout'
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
import { Button } from '@/components/ui/button'

import { InvoiceApplyDialog } from './components/invoice-apply-dialog'
import { InvoiceConfirm } from './components/invoice-confirm'
import { InvoiceList } from './components/invoice-list'
import {
  useApplyInvoiceUnread,
  useCancelInvoice,
  useDownloadInvoice,
  useInvoicePayment,
  useMyInvoices,
  useRefreshInvoiceUnread,
} from './hooks'
import type {
  CreateInvoiceApplicationData,
  CreateInvoiceApplicationRequest,
  InvoiceApplication,
} from './types'

const PAGE_SIZE = 20

export function InvoicePage() {
  const { t } = useTranslation()
  const [page, setPage] = useState(1)
  const [applyOpen, setApplyOpen] = useState(false)
  const [editing, setEditing] = useState<InvoiceApplication | null>(null)
  const [cancelTargetId, setCancelTargetId] = useState<number | null>(null)
  const [confirm, setConfirm] = useState<{
    request: CreateInvoiceApplicationRequest
    created: CreateInvoiceApplicationData
  } | null>(null)

  const listQuery = useMyInvoices(page, PAGE_SIZE)
  const download = useDownloadInvoice()
  const cancel = useCancelInvoice()
  const pay = useInvoicePayment()
  const applyInvoiceUnread = useApplyInvoiceUnread()
  const refreshInvoiceUnread = useRefreshInvoiceUnread()

  function handleSubmitted(
    created: CreateInvoiceApplicationData,
    request: CreateInvoiceApplicationRequest
  ) {
    setConfirm({ request, created })
    void listQuery.refetch()
  }

  function currentBusyId(): number | null {
    if (pay.isPending) return pay.variables ?? null
    if (cancel.isPending) return cancel.variables ?? null
    return null
  }

  return (
    <SectionPageLayout>
      <SectionPageLayout.Title>{t('My Invoices')}</SectionPageLayout.Title>
      <SectionPageLayout.Actions>
        <Button
          onClick={() => {
            setEditing(null)
            setApplyOpen(true)
          }}
        >
          <Plus className='mr-2 h-4 w-4' />
          {t('Apply for Invoice')}
        </Button>
      </SectionPageLayout.Actions>
      <SectionPageLayout.Content>
        {confirm ? (
          <InvoiceConfirm
            request={confirm.request}
            created={confirm.created}
            paying={pay.isPending}
            onBack={() => setConfirm(null)}
            onPay={() => pay.mutate(confirm.created.id)}
          />
        ) : (
          <InvoiceList
            items={listQuery.data?.items ?? []}
            isPending={listQuery.isPending}
            isError={listQuery.isError}
            page={page}
            pageSize={PAGE_SIZE}
            total={listQuery.data?.total ?? 0}
            onPageChange={setPage}
            downloadingId={
              download.isPending && download.variables !== undefined
                ? download.variables
                : null
            }
            onDownload={(id) => {
              download.mutate(id, {
                onError: () => toast.error(t('Failed to download the invoice')),
              })
            }}
            onPay={(id) => pay.mutate(id)}
            onCancel={(id) => setCancelTargetId(id)}
            onEdit={(application) => {
              setEditing(application)
              setApplyOpen(true)
            }}
            busyId={currentBusyId()}
          />
        )}
        <InvoiceApplyDialog
          open={applyOpen}
          onOpenChange={(open) => {
            setApplyOpen(open)
            if (!open) setEditing(null)
          }}
          editing={editing}
          onSubmitted={handleSubmitted}
          onResubmitted={() => {
            // A resubmit clears this user's needs_correction and may change the
            // global pending_invoice count: update optimistically, then reconcile.
            applyInvoiceUnread('self', (current) => current - 1)
            refreshInvoiceUnread('global')
            void listQuery.refetch()
          }}
        />
        <AlertDialog
          open={cancelTargetId !== null}
          onOpenChange={(open) => {
            if (!open) setCancelTargetId(null)
          }}
        >
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>{t('Cancel Application')}</AlertDialogTitle>
              <AlertDialogDescription>
                {t(
                  'This will cancel the invoice application. A cancelled application cannot be restored.'
                )}
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel disabled={cancel.isPending}>
                {t('Back')}
              </AlertDialogCancel>
              <AlertDialogAction
                variant='destructive'
                disabled={cancel.isPending}
                onClick={() => {
                  const id = cancelTargetId
                  setCancelTargetId(null)
                  if (id !== null) cancel.mutate(id)
                }}
              >
                {t('Confirm Cancel')}
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </SectionPageLayout.Content>
    </SectionPageLayout>
  )
}
