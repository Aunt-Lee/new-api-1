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

export type InvoiceStatus =
  | 'pending_payment'
  | 'pending_invoice'
  | 'needs_correction'
  | 'invoiced'
  | 'cancelled'
  | 'refunded'

/** Badge scopes shared by the self-service and admin unread-count endpoints. */
export type InvoiceUnreadScope = 'self' | 'global'

/** Payload of `GET /api/user/invoice/unread-count` and its admin counterpart. */
export interface InvoiceUnreadCountData {
  count: number
  scope: InvoiceUnreadScope
}

/** Cached badge value. `failures` drives the 30 -> 60 -> 120s backoff. */
export interface InvoiceUnreadSnapshot {
  count: number
  failures: number
}

export type InvoiceType = 'normal' | 'special'
export type InvoiceItem = 'tech_service' | 'ai_subscription'

export const INVOICE_CATEGORY_FIXED = '生产生活服务'
export const MIN_INVOICE_AMOUNT_CNY = 100

export const INVOICE_TYPES: {
  value: InvoiceType
  labelKey: string
  feeRatePercent: number
}[] = [
  {
    value: 'normal',
    labelKey: 'Normal Invoice · Taxed · 5% fee',
    feeRatePercent: 5,
  },
  {
    value: 'special',
    labelKey: 'VAT Special Invoice · Taxed · 10% fee',
    feeRatePercent: 10,
  },
]

export const INVOICE_ITEMS: { value: InvoiceItem; labelKey: string }[] = [
  { value: 'tech_service', labelKey: 'Technical Service Fee' },
  { value: 'ai_subscription', labelKey: 'AI Subscription Service Fee' },
]

export interface ApiResponse<T> {
  success?: boolean
  message?: string
  data?: T
}

export interface PageInfo<T> {
  page: number
  page_size: number
  total: number
  items: T[]
}

export interface InvoiceApplication {
  id: number
  user_id: number
  buyer_name: string
  taxpayer_id: string
  amount_cents: number
  invoice_type: InvoiceType
  invoice_category: string
  invoice_item: InvoiceItem
  email: string
  details: string
  fee_rate_percent: number
  fee_cents: number
  status: InvoiceStatus
  correction_reason: string
  correction_at: number
  trade_no: string
  invoice_file_name: string
  invoice_file_path: string
  invoiced_at: number
  email_sent_at: number
  created_at: number
  updated_at: number
  orphan_paid?: boolean
  orphan_trade_no?: string
  orphan_fee_cents?: number
  orphan_paid_at?: number
}

export interface ResubmitInvoiceApplicationRequest {
  buyer_name: string
  taxpayer_id: string
  invoice_item: InvoiceItem
  email: string
  details?: string
}

export interface CreateInvoiceApplicationRequest {
  buyer_name: string
  taxpayer_id: string
  amount_cny: number
  invoice_type: InvoiceType
  invoice_item: InvoiceItem
  email: string
  details?: string
}

export interface CreateInvoiceApplicationData {
  id: number
  amount_cents: number
  fee_rate_percent: number
  fee_cents: number
  status: InvoiceStatus
  invoice_type?: InvoiceType
  trade_no?: string
}

export interface RequestInvoicePayRequest {
  app_id: number
  provider: '' | 'waffo_pancake'
}

export interface RequestInvoicePayData {
  checkout_url: string
  trade_no: string
  session_id?: string
  order_id?: string
}

export interface InvoiceFormValues {
  buyerName: string
  taxpayerId: string
  amountCny: string
  invoiceType: InvoiceType
  invoiceItem: InvoiceItem
  email: string
  details: string
}

export const EMPTY_INVOICE_FORM: InvoiceFormValues = {
  buyerName: '',
  taxpayerId: '',
  amountCny: '',
  invoiceType: 'normal',
  invoiceItem: 'tech_service',
  email: '',
  details: '',
}
