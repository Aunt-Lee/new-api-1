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
import { useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { SectionPageLayout } from '@/components/layout'
import { ROLE } from '@/lib/roles'
import { useAuthStore } from '@/stores/auth-store'

import {
  ADMIN_INVOICE_QUERY_KEYS,
  useAdminInvoiceDetail,
  useAdminInvoices,
} from './hooks/use-invoice-admin'
import { InvoiceAdminDetail } from './components/invoice-admin-detail'
import { InvoiceAdminList } from './components/invoice-admin-list'

const PAGE_SIZE = 20

export function InvoiceAdminPage() {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const role = useAuthStore((state) => state.auth.user?.role ?? ROLE.GUEST)
  const [page, setPage] = useState(1)
  const [status, setStatus] = useState('all')
  const [keyword, setKeyword] = useState('')
  const [appliedKeyword, setAppliedKeyword] = useState('')
  const [selectedId, setSelectedId] = useState<number | null>(null)

  // The Select control uses 'all' as its sentinel option value; the API expects
  // an empty status filter to mean "no status filtering".
  const statusFilter = status === 'all' ? '' : status
  const listQuery = useAdminInvoices(page, PAGE_SIZE, statusFilter, appliedKeyword)
  const detailQuery = useAdminInvoiceDetail(selectedId)

  function refresh() {
    void queryClient.invalidateQueries({ queryKey: ADMIN_INVOICE_QUERY_KEYS.list })
    void listQuery.refetch()
  }

  if (role < ROLE.ADMIN) {
    return (
      <SectionPageLayout>
        <SectionPageLayout.Title>{t('Invoice Management')}</SectionPageLayout.Title>
        <SectionPageLayout.Content>
          <div className='text-destructive py-12 text-center text-sm'>
            {t('You do not have permission to view this page')}
          </div>
        </SectionPageLayout.Content>
      </SectionPageLayout>
    )
  }

  return (
    <SectionPageLayout fixedContent>
      <SectionPageLayout.Title>{t('Invoice Management')}</SectionPageLayout.Title>
      <SectionPageLayout.Content>
        <div className='grid h-full min-h-0 gap-3 md:grid-cols-[minmax(0,22rem)_minmax(0,1fr)]'>
          <div className='border-border/60 bg-background/40 min-h-0 rounded-xl border p-2'>
            <InvoiceAdminList
              items={listQuery.data?.items ?? []}
              isPending={listQuery.isPending}
              isError={listQuery.isError}
              page={page}
              pageSize={PAGE_SIZE}
              total={listQuery.data?.total ?? 0}
              status={status}
              keyword={keyword}
              selectedId={selectedId}
              onStatusChange={(next) => {
                setStatus(next)
                setPage(1)
                setSelectedId(null)
              }}
              onKeywordChange={setKeyword}
              onSearch={() => {
                setAppliedKeyword(keyword)
                setPage(1)
                setSelectedId(null)
              }}
              onRefresh={refresh}
              onPageChange={(next) => {
                setPage(next)
                setSelectedId(null)
              }}
              onSelect={setSelectedId}
            />
          </div>
          <div className='border-border/60 min-h-0 overflow-hidden rounded-xl border'>
            <InvoiceAdminDetail
              application={detailQuery.data ?? null}
              isPending={selectedId !== null && detailQuery.isPending}
            />
          </div>
        </div>
      </SectionPageLayout.Content>
    </SectionPageLayout>
  )
}
