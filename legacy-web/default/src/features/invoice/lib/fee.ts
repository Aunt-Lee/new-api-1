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
import type { InvoiceType } from '../types'

/**
 * Display-only USD fee preview: 5% normal / 10% special, rounded down to a
 * whole dollar with a $1 minimum. The server recomputes fee_cents with decimal
 * arithmetic using the live exchange rate and its value is authoritative.
 */
export function previewFeeUsdCents(
  amountCny: number,
  invoiceType: InvoiceType,
  exchangeRate: number
): number {
  if (
    !Number.isFinite(amountCny) ||
    amountCny <= 0 ||
    !Number.isFinite(exchangeRate) ||
    exchangeRate <= 0
  ) {
    return 0
  }
  const rate = invoiceType === 'special' ? 10 : 5
  const amountCents = Math.round(amountCny * 100)
  const wholeUsd = Math.floor((amountCents * rate) / (10000 * exchangeRate))
  return Math.max(1, wholeUsd) * 100
}

export function formatCents(cents: number): string {
  return (cents / 100).toFixed(2)
}
