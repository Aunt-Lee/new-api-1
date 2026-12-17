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
import { AlertTriangle, Download, Loader2 } from 'lucide-react'
import { Fragment } from 'react'
import { useTranslation } from 'react-i18next'

import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Pagination,
  PaginationContent,
  PaginationItem,
  PaginationNext,
  PaginationPrevious,
} from '@/components/ui/pagination'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'

import { formatCents } from '../lib/fee'
import {
  INVOICE_STATUS_BADGE_VARIANTS,
  INVOICE_STATUS_LABEL_KEYS,
} from '../lib/status'
import type { InvoiceApplication } from '../types'

interface InvoiceListProps {
  items: InvoiceApplication[]
  isPending: boolean
  isError: boolean
  page: number
  pageSize: number
  total: number
  onPageChange: (page: number) => void
  onDownload: (id: number) => void
  downloadingId: number | null
  onPay: (id: number) => void
  onCancel: (id: number) => void
  onEdit: (application: InvoiceApplication) => void
  busyId: number | null
}

export function InvoiceList(props: InvoiceListProps) {
  const { t } = useTranslation()
  const pageCount = Math.max(1, Math.ceil(props.total / props.pageSize))

  if (props.isPending && props.items.length === 0) {
    return (
      <div className='text-muted-foreground flex items-center justify-center gap-2 py-12 text-sm'>
        <Loader2 className='h-4 w-4 animate-spin' />
        {t('Loading invoices')}
      </div>
    )
  }

  if (props.items.length === 0) {
    return (
      <div className='text-muted-foreground py-12 text-center text-sm'>
        {props.isError ? t('Failed to load invoices') : t('No invoices yet')}
      </div>
    )
  }

  return (
    <div className='space-y-3'>
      <div className='rounded-lg border'>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t('Buyer Name')}</TableHead>
              <TableHead>{t('Invoice Amount (CNY)')}</TableHead>
              <TableHead>{t('Handling fee (USD)')}</TableHead>
              <TableHead>{t('Invoice Type')}</TableHead>
              <TableHead>{t('Status')}</TableHead>
              <TableHead className='text-right'>{t('Actions')}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {props.items.map((item) => (
              <Fragment key={item.id}>
                <TableRow>
                  <TableCell className='font-medium'>{item.buyer_name}</TableCell>
                  <TableCell>¥{formatCents(item.amount_cents)}</TableCell>
                  <TableCell>${formatCents(item.fee_cents)}</TableCell>
                  <TableCell>
                    {t(
                      item.invoice_type === 'special'
? 'VAT Special Invoice · Taxed · 10% fee'
                      : 'Normal Invoice · Taxed · 5% fee'
                    )}
                  </TableCell>
                  <TableCell>
                    <Badge variant={INVOICE_STATUS_BADGE_VARIANTS[item.status]}>
                      {t(INVOICE_STATUS_LABEL_KEYS[item.status])}
                    </Badge>
                  </TableCell>
                  <TableCell className='text-right'>
                    {item.status === 'invoiced' ? (
                      <Button
                        variant='ghost'
                        size='sm'
                        disabled={props.downloadingId === item.id}
                        onClick={() => props.onDownload(item.id)}
                      >
                        {props.downloadingId === item.id ? (
                          <Loader2 className='mr-2 h-4 w-4 animate-spin' />
                        ) : (
                          <Download className='mr-2 h-4 w-4' />
                        )}
                        {t('Download')}
                      </Button>
                    ) : null}
                    {item.status === 'needs_correction' ? (
                      <Button
                        variant='outline'
                        size='sm'
                        onClick={() => props.onEdit(item)}
                      >
                        {t('Update and Resubmit')}
                      </Button>
                    ) : null}
                    {item.status === 'pending_payment' ? (
                      <div className='flex justify-end gap-1'>
                        <Button
                          variant='ghost'
                          size='sm'
                          disabled={props.busyId === item.id}
                          onClick={() => props.onPay(item.id)}
                        >
                          {t('Pay Now')}
                        </Button>
                        <Button
                          variant='ghost'
                          size='sm'
                          disabled={props.busyId === item.id}
                          onClick={() => props.onCancel(item.id)}
                        >
                          {t('Cancel')}
                        </Button>
                      </div>
                    ) : null}
                    {item.status !== 'invoiced' &&
                    item.status !== 'pending_payment' &&
                    item.status !== 'needs_correction' ? (
                      <span className='text-muted-foreground text-xs'>—</span>
                    ) : null}
                  </TableCell>
                </TableRow>
                {item.status === 'needs_correction' ? (
                  <TableRow className='bg-warning/5 hover:bg-warning/10'>
                    <TableCell colSpan={6} className='whitespace-normal'>
                      <div className='flex items-start gap-2 text-sm'>
                        <AlertTriangle className='text-warning mt-0.5 h-4 w-4 shrink-0' />
                        <div className='space-y-1'>
                          <p className='break-words'>
                            <span className='font-medium'>
                              {t('Correction Reason')}:
                            </span>{' '}
                            {item.correction_reason || '—'}
                          </p>
                          <p className='text-muted-foreground text-xs'>
                            {t(
                              'Please update the information below and resubmit. You do not need to pay the handling fee again.'
                            )}
                          </p>
                        </div>
                      </div>
                    </TableCell>
                  </TableRow>
                ) : null}
              </Fragment>
            ))}
          </TableBody>
        </Table>
      </div>
      {props.total > props.pageSize ? (
        <Pagination>
          <PaginationContent>
            <PaginationItem>
              <PaginationPrevious
                onClick={() => props.onPageChange(Math.max(1, props.page - 1))}
                aria-disabled={props.page <= 1}
              />
            </PaginationItem>
            <PaginationItem>
              <span className='text-muted-foreground px-2 text-sm'>
                {props.page} / {pageCount}
              </span>
            </PaginationItem>
            <PaginationItem>
              <PaginationNext
                onClick={() => props.onPageChange(Math.min(pageCount, props.page + 1))}
                aria-disabled={props.page >= pageCount}
              />
            </PaginationItem>
          </PaginationContent>
        </Pagination>
      ) : null}
    </div>
  )
}
