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

import type { PricingData } from './types'

// ----------------------------------------------------------------------------
// Pricing APIs
// ----------------------------------------------------------------------------

// Get model pricing data
export async function getPricing(): Promise<PricingData> {
  const res = await api.get('/api/pricing')
  return res.data
}

// ----------------------------------------------------------------------------
// Model degradation probe APIs (internally named "pelican probe": the table,
// endpoint and symbols keep their historical names; the subject is now an
// animated little crocodile riding a bicycle).
// ----------------------------------------------------------------------------

export interface PelicanTestResult {
  group: string
  model_name: string
  content?: string
  status: string
  created_at: number
}

// Recent animated "little crocodile on a bicycle" probe results for each group, newest first.
export async function getPelicanTests(): Promise<PelicanTestResult[]> {
  const res = await api.get<{
    success: boolean
    data: PelicanTestResult[]
  }>('/api/pelican-test')
  return res.data?.data ?? []
}

// ----------------------------------------------------------------------------
// Claude Max demo video (independent from the probe groups above)
// ----------------------------------------------------------------------------

// Shared query key so an admin upload can invalidate the public card's cache.
export const DEGRADATION_VIDEO_META_KEY = ['degradation-video-meta']

// One entry in the rotating Claude Max video gallery. `id` is monotonic
// (larger = uploaded later); the public card renders them oldest-first.
// When `has_poster` is true the card uses the cover image with preload='none'
// so no video bytes are downloaded until the user clicks play.
export interface DegradationVideoItem {
  id: number
  version: string
  // Unix seconds when the video was uploaded; use the same timestamp format
  // as the degradation-probe cells on the pricing page.
  created_at: number
  has_poster: boolean
  poster_version: string
}

export interface DegradationVideoMeta {
  // `videos` is the source of truth for the multi-video gallery.
  videos: DegradationVideoItem[]
  // Flat fields are kept for backward compatibility with an older cached
  // frontend during a rolling deploy; new code reads `videos` only.
  exists: boolean
  version: string
}

export async function getDegradationVideoMeta(): Promise<DegradationVideoMeta> {
  const res = await api.get<{
    success: boolean
    data: DegradationVideoMeta
  }>('/api/degradation-video/meta')
  return (
    res.data?.data ?? { videos: [], exists: false, version: '' }
  )
}
