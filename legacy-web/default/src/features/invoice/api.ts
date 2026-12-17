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
import { api } from '@/lib/api'

import type {
  ApiResponse,
  CreateInvoiceApplicationData,
  CreateInvoiceApplicationRequest,
  InvoiceApplication,
  InvoiceUnreadCountData,
  InvoiceUnreadScope,
  PageInfo,
  RequestInvoicePayData,
  RequestInvoicePayRequest,
  ResubmitInvoiceApplicationRequest,
} from './types'

// Read endpoints skip the global business-error toast because the list view
// renders its own error state. Mutations let the interceptor surface the
// backend's specific message, so callers must not show a duplicate fallback.
const SKIP_BUSINESS = { skipBusinessError: true } as Record<string, unknown>

export function isApiSuccess(response: ApiResponse<unknown>): boolean {
  return response.success === true || response.message === 'success'
}

function unwrap<T>(response: ApiResponse<T>, fallback: T): T {
  return isApiSuccess(response) && response.data !== undefined
    ? response.data
    : fallback
}

export async function getMyInvoices(
  page: number,
  pageSize: number
): Promise<PageInfo<InvoiceApplication>> {
  const res = await api.get('/api/user/invoice/self', {
    params: { p: page, page_size: pageSize },
    ...SKIP_BUSINESS,
  })
  const body = res.data as ApiResponse<PageInfo<InvoiceApplication>>
  return unwrap(body, {
    page,
    page_size: pageSize,
    total: 0,
    items: [],
  })
}

/**
 * Badge reads use SKIP_BUSINESS so a backend business failure never raises a
 * global toast. `unwrap` keeps envelope handling consistent with this module;
 * a -1 sentinel marks "no usable payload" and is rejected so the polling hook
 * keeps its last successful badge and backs off instead of flashing zero.
 */
async function fetchInvoiceUnreadCount(
  url: string,
  scope: InvoiceUnreadScope
): Promise<InvoiceUnreadCountData> {
  const res = await api.get(url, SKIP_BUSINESS)
  const data = unwrap(res.data as ApiResponse<InvoiceUnreadCountData>, {
    count: -1,
    scope,
  })
  if (!Number.isFinite(data.count) || data.count < 0) {
    throw new Error(`Invoice unread count unavailable (${scope})`)
  }
  return data
}

/** Self badge = number of the current user's `needs_correction` invoices. */
export async function getSelfInvoiceUnreadCount(): Promise<InvoiceUnreadCountData> {
  return fetchInvoiceUnreadCount('/api/user/invoice/unread-count', 'self')
}

/** Admin badge = number of all `pending_invoice` invoices. */
export async function getAdminInvoiceUnreadCount(): Promise<InvoiceUnreadCountData> {
  return fetchInvoiceUnreadCount('/api/user/invoice/admin/unread-count', 'global')
}

export async function getInvoice(id: number): Promise<InvoiceApplication | null> {
  const res = await api.get(`/api/user/invoice/${id}`, SKIP_BUSINESS)
  const body = res.data as ApiResponse<InvoiceApplication>
  return isApiSuccess(body) ? (body.data ?? null) : null
}

export async function createInvoiceApplication(
  request: CreateInvoiceApplicationRequest
): Promise<CreateInvoiceApplicationData | null> {
  const res = await api.post('/api/user/invoice/apply', request)
  const body = res.data as ApiResponse<CreateInvoiceApplicationData>
  return isApiSuccess(body) ? (body.data ?? null) : null
}

export async function resubmitInvoiceApplication(
  id: number,
  request: ResubmitInvoiceApplicationRequest
): Promise<boolean> {
  const res = await api.post(`/api/user/invoice/${id}/resubmit`, request)
  return isApiSuccess(res.data as ApiResponse<unknown>)
}

export async function requestInvoicePay(
  request: RequestInvoicePayRequest
): Promise<RequestInvoicePayData | null> {
  const res = await api.post('/api/user/invoice/pay', request)
  const body = res.data as ApiResponse<RequestInvoicePayData>
  return isApiSuccess(body) ? (body.data ?? null) : null
}

export async function cancelInvoiceApplication(id: number): Promise<boolean> {
  const res = await api.post(`/api/user/invoice/${id}/cancel`, {})
  return isApiSuccess(res.data as ApiResponse<unknown>)
}

export async function downloadInvoicePdf(id: number): Promise<Blob> {
  const res = await api.get(`/api/user/invoice/${id}/download`, {
    responseType: 'blob',
    ...SKIP_BUSINESS,
  })
  return res.data as Blob
}
