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
import { RefreshCw, Search } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import {
  INVOICE_STATUS_BADGE_VARIANTS,
  INVOICE_STATUS_LABEL_KEYS,
} from '@/features/invoice/lib/status'
import { formatCents } from '@/features/invoice/lib/fee'
import type {
  InvoiceApplication,
  InvoiceStatus,
} from '@/features/invoice/types'

import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import {
  Pagination,
  PaginationContent,
  PaginationItem,
  PaginationNext,
  PaginationPrevious,
} from '@/components/ui/pagination'
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'

interface InvoiceAdminListProps {
  items: InvoiceApplication[]
  isPending: boolean
  isError: boolean
  page: number
  pageSize: number
  total: number
  status: string
  keyword: string
  selectedId: number | null
  onStatusChange: (status: string) => void
  onKeywordChange: (keyword: string) => void
  onSearch: () => void
  onRefresh: () => void
  onPageChange: (page: number) => void
  onSelect: (id: number) => void
}

const STATUS_VALUES: string[] = [
  'pending_payment',
  'pending_invoice',
  'needs_correction',
  'invoiced',
  'cancelled',
  'refunded',
  'orphan_paid',
]

export function InvoiceAdminList(props: InvoiceAdminListProps) {
  const { t } = useTranslation()
  const pageCount = Math.max(1, Math.ceil(props.total / props.pageSize))
  let emptyText = t('No invoices yet')
  if (props.isPending) {
    emptyText = t('Loading invoices')
  } else if (props.isError) {
    emptyText = t('Failed to load invoices')
  }
  const statusOptions = [
    { value: 'all', label: t('All Statuses') },
    ...STATUS_VALUES.map((status) => ({
      value: status,
      label:
        status === 'orphan_paid'
          ? t('Orphan Paid (Manual Refund)')
          : t(INVOICE_STATUS_LABEL_KEYS[status as InvoiceStatus]),
    })),
  ]

  return (
    <div className='flex h-full min-h-0 flex-col gap-3'>
      <div className='flex flex-wrap items-center gap-2'>
        <Select
          items={statusOptions}
          value={props.status}
          onValueChange={(next) => {
            if (next !== null) props.onStatusChange(String(next))
          }}
        >
          <SelectTrigger className='w-40' aria-label={t('Status')}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent alignItemWithTrigger={false}>
            <SelectGroup>
              {statusOptions.map((option) => (
                <SelectItem key={option.value} value={option.value}>
                  {option.label}
                </SelectItem>
              ))}
            </SelectGroup>
          </SelectContent>
        </Select>
        <Input
          className='w-44'
          value={props.keyword}
          onChange={(event) => props.onKeywordChange(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter') props.onSearch()
          }}
          placeholder={t('Search invoices')}
        />
        <Button variant='outline' size='sm' onClick={props.onSearch}>
          <Search className='mr-2 h-4 w-4' />
          {t('Search')}
        </Button>
        <Button variant='ghost' size='sm' onClick={props.onRefresh}>
          <RefreshCw className='mr-2 h-4 w-4' />
          {t('Refresh')}
        </Button>
      </div>

      <div className='min-h-0 flex-1 overflow-auto rounded-lg border'>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t('Application ID')}</TableHead>
              <TableHead>{t('Buyer Name')}</TableHead>
              <TableHead>{t('Amount')}</TableHead>
              <TableHead>{t('Status')}</TableHead>
              <TableHead>{t('Created At')}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {props.items.map((item) => (
              <TableRow
                key={item.id}
                className={props.selectedId === item.id ? 'bg-muted/50 cursor-pointer' : 'cursor-pointer'}
                onClick={() => props.onSelect(item.id)}
              >
                <TableCell className='font-medium'>{item.id}</TableCell>
                <TableCell>{item.buyer_name}</TableCell>
                <TableCell>¥{formatCents(item.amount_cents)}</TableCell>
                <TableCell>
                  <div className='flex flex-wrap items-center gap-1'>
                    {item.orphan_paid ? (
                      <Badge variant='destructive'>
                        {t('Orphan Paid (Manual Refund)')}
                      </Badge>
                    ) : null}
                    <Badge variant={INVOICE_STATUS_BADGE_VARIANTS[item.status]}>
                      {t(INVOICE_STATUS_LABEL_KEYS[item.status])}
                    </Badge>
                  </div>
                </TableCell>
                <TableCell className='text-muted-foreground text-xs'>
                  {new Date(item.created_at * 1000).toLocaleString()}
                </TableCell>
              </TableRow>
            ))}
            {props.items.length === 0 ? (
              <TableRow>
                <TableCell colSpan={5} className='text-muted-foreground py-10 text-center'>
                  {emptyText}
                </TableCell>
              </TableRow>
            ) : null}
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
