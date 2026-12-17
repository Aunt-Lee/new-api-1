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
import { useTranslation } from 'react-i18next'

import { cn } from '@/lib/utils'

import { formatCents } from '../lib/fee'

interface InvoiceFeeSummaryProps {
  feeCents: number
  label?: string
  className?: string
}

/**
 * The handling fee is charged by a separate checkout and is never deducted
 * from the wallet. Balance information is intentionally absent here.
 */
export function InvoiceFeeSummary(props: InvoiceFeeSummaryProps) {
  const { t } = useTranslation()
  return (
    <div
      className={cn(
        'bg-muted/40 border-border rounded-lg border p-3 text-sm',
        props.className
      )}
    >
      <div className='flex items-center justify-between gap-2'>
        <span className='text-muted-foreground'>
          {props.label ?? t('Handling fee (USD)')}
        </span>
        <span className='text-primary text-base font-semibold'>
          ${formatCents(props.feeCents)}
        </span>
      </div>
    </div>
  )
}
