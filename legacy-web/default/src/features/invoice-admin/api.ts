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

import type { InvoiceApplication } from '@/features/invoice/types'

import type {
  AdminRequestCorrectionData,
  AdminUploadData,
  ApiResponse,
  PageInfo,
} from './types'

type AdminListData = PageInfo<InvoiceApplication>

interface ListParams {
  p: number
  page_size: number
  status?: string
  keyword?: string
}

const skipBusiness = { skipBusinessError: true } as Record<string, unknown>

export function isApiSuccess(response: {
  success?: boolean
  message?: string
}): boolean {
  return response.success === true || response.message === 'success'
}

export async function getAdminInvoices(
  params: ListParams
): Promise<AdminListData | null> {
  const res = await api.get('/api/user/invoice/admin/list', {
    params,
    ...skipBusiness,
  })
  const body = res.data as ApiResponse<AdminListData>
  return isApiSuccess(body) ? (body.data ?? null) : null
}

export async function getAdminInvoice(id: number): Promise<InvoiceApplication | null> {
  const res = await api.get(`/api/user/invoice/admin/${id}`, skipBusiness)
  const body = res.data as ApiResponse<InvoiceApplication>
  return isApiSuccess(body) ? (body.data ?? null) : null
}

export async function uploadAdminInvoice(
  id: number,
  file: File
): Promise<AdminUploadData | null> {
  const formData = new FormData()
  formData.append('file', file)
  const res = await api.post(`/api/user/invoice/admin/${id}/upload`, formData, {
    headers: { 'Content-Type': 'multipart/form-data' },
  })
  const body = res.data as ApiResponse<AdminUploadData>
  return isApiSuccess(body) ? (body.data ?? null) : null
}

export async function resendInvoiceEmail(id: number): Promise<boolean> {
  const res = await api.post(
    `/api/user/invoice/admin/${id}/resend-email`,
    {}
  )
  return isApiSuccess(res.data as ApiResponse<unknown>)
}

export async function cancelInvoiceAsAdmin(id: number): Promise<boolean> {
  const res = await api.post(`/api/user/invoice/admin/${id}/cancel`, {})
  return isApiSuccess(res.data as ApiResponse<unknown>)
}

export async function refundInvoice(id: number): Promise<boolean> {
  const res = await api.post(`/api/user/invoice/admin/${id}/refund`, {})
  return isApiSuccess(res.data as ApiResponse<unknown>)
}

export async function requestInvoiceCorrection(
  id: number,
  reason: string
): Promise<AdminRequestCorrectionData | null> {
  const res = await api.post(
    `/api/user/invoice/admin/${id}/request-correction`,
    { reason }
  )
  const body = res.data as ApiResponse<AdminRequestCorrectionData>
  return isApiSuccess(body) ? (body.data ?? null) : null
}
