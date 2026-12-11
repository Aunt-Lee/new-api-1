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
import { useQuery } from '@tanstack/react-query'
import dayjs from 'dayjs'
import { Film, ImageOff, ShieldCheck } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { Badge } from '@/components/ui/badge'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'

import {
  DEGRADATION_VIDEO_META_KEY,
  getDegradationVideoMeta,
  getPelicanTests,
  type PelicanTestResult,
} from '../api'

const PROBE_GROUPS = ['Gpt Cheap', 'Gpt Plus&Team', 'Gpt Pro']
const PROBE_HISTORY_SIZE = 4

// Groups whose promotional pricing is time-limited get a static badge in the
// probe card header and the pricing group tabs. Kept here so the probe section
// and the pricing page stay in sync without a backend schema change.
export const LIMITED_TIME_GROUPS = ['Gpt Cheap']

// Loading an SVG through <img> keeps it in an inert image context: scripts
// inside the SVG never execute, unlike injecting it into the page DOM.
// Declarative SMIL animations (<animate> / <animateTransform>) DO still play
// in this context (verified in Chrome 156 with three distinct frames), which
// is what the little-crocodile-riding-a-bicycle probe relies on.
// The backend also rejects SVGs containing <script>/<foreignObject> and SVGs
// without any SMIL animation element.
function toSvgDataUrl(svg: string): string {
  const normalized = /<svg[^>]*\sxmlns=/i.test(svg)
    ? svg
    : svg.replace(/<svg/i, '<svg xmlns="http://www.w3.org/2000/svg"')
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(normalized)}`
}

function hasValidImage(result?: PelicanTestResult): boolean {
  return Boolean(result?.content && result?.status === 'success')
}

function ProbeCard({
  group,
  results,
  isLoading,
}: {
  group: string
  results: PelicanTestResult[]
  isLoading: boolean
}) {
  const { t } = useTranslation()
  const latest = results[0]
  const anyImage = results.some(hasValidImage)

  return (
    <div className='bg-card rounded-xl border p-3'>
      <div className='flex flex-wrap items-center justify-between gap-1.5'>
        <span className='flex items-center gap-1.5'>
          <span className='text-sm font-semibold'>{group}</span>
          {LIMITED_TIME_GROUPS.includes(group) && (
            <Badge
              variant='outline'
              className='h-4 shrink-0 border-amber-500/40 bg-amber-500/10 px-1.5 text-[10px] leading-none font-semibold text-amber-600 dark:text-amber-400'
            >
              {t('Limited time')}
            </Badge>
          )}
        </span>
        <span className='text-muted-foreground font-mono text-[11px]'>
          {latest?.model_name ?? 'gpt-6.1-sol'}
        </span>
      </div>

      <div className='my-3 grid grid-cols-4 gap-1.5'>
        {Array.from({ length: PROBE_HISTORY_SIZE }, (_, index) => {
          const item = results[index]
          const exactTime = item
            ? dayjs(item.created_at * 1000).format('YYYY-MM-DD HH:mm:ss')
            : ''
          const svg =
            item && item.status === 'success' && item.content
              ? toSvgDataUrl(item.content)
              : ''

          return (
            <div
              key={index}
              title={exactTime || undefined}
              className={`flex min-w-0 flex-col gap-1 rounded-lg border p-1 ${
                item ? '' : 'border-border/60 border-dashed'
              }`}
            >
              <div className='flex aspect-square w-full items-center justify-center overflow-hidden rounded-md bg-white'>
                {isLoading ? (
                  <span className='bg-muted h-full w-full animate-pulse' />
                ) : svg ? (
                  <img
                    src={svg}
                    alt={t('A little crocodile riding a bicycle')}
                    referrerPolicy='no-referrer'
                    className='h-full w-full object-contain'
                  />
                ) : (
                  <ImageOff className='text-muted-foreground h-4 w-4 opacity-40' />
                )}
              </div>
              <span className='text-muted-foreground w-full truncate text-center font-mono text-[10px] tabular-nums'>
                {item
                  ? dayjs(item.created_at * 1000).format('MM-DD HH:mm')
                  : '—'}
              </span>
            </div>
          )
        })}
      </div>

      <div className='text-muted-foreground flex flex-wrap items-center gap-1.5 text-[11px]'>
        <span className='inline-flex items-center gap-1'>
          <ShieldCheck className='h-3 w-3 text-emerald-500' />
          {results.length === 0
            ? t('No test result yet')
            : anyImage
              ? t('Raw model output, unedited')
              : t('The last test did not produce a valid image')}
        </span>
      </div>
    </div>
  )
}

// Claude Max is independent from the probe groups in content (admin-uploaded
// videos instead of SVG history), but uses the same 4-cell grid. The most
// recent four videos fill the cells left-to-right (oldest first); remaining
// cells stay as empty placeholders. When a video has a browser-generated
// cover, the card shows it with preload="none" so NO video bytes are fetched
// on page load — playback starts only on click. Older videos without a cover
// fall back to preload="metadata".
function ClaudeMaxVideoCard() {
  const { t } = useTranslation()
  const metaQuery = useQuery({
    queryKey: DEGRADATION_VIDEO_META_KEY,
    queryFn: getDegradationVideoMeta,
    staleTime: 60 * 1000,
    retry: false,
  })
  const videos = metaQuery.data?.videos ?? []

  return (
    <div className='bg-card rounded-xl border p-3'>
      <div className='flex flex-wrap items-center justify-between gap-1.5'>
        <span className='text-sm font-semibold'>Claude Max</span>
        <span className='text-muted-foreground font-mono text-[11px]'>claude-max</span>
      </div>

      <div className='my-3 grid grid-cols-4 gap-1.5'>
        {Array.from({ length: PROBE_HISTORY_SIZE }, (_, index) => {
          const video = videos[index]
          const src = video
            ? `/api/degradation-video?id=${video.id}&v=${encodeURIComponent(video.version)}`
            : ''
          const poster = video?.has_poster
            ? `/api/degradation-video/poster?id=${video.id}&v=${encodeURIComponent(video.poster_version)}`
            : undefined
          const exactTime = video
            ? dayjs(video.created_at * 1000).format('YYYY-MM-DD HH:mm:ss')
            : ''
          return (
            <div
              key={index}
              title={exactTime || undefined}
              className={`flex min-w-0 flex-col gap-1 rounded-lg border p-1 ${
                video ? '' : 'border-border/60 border-dashed'
              }`}
            >
              <div className='flex aspect-square w-full items-center justify-center overflow-hidden rounded-md bg-black'>
                {video ? (
                  <video
                    controls
                    preload={poster ? 'none' : 'metadata'}
                    playsInline
                    poster={poster}
                    src={src}
                    aria-label={t('Claude Max demo video')}
                    className='h-full w-full object-contain'
                  />
                ) : (
                  <div className='text-muted-foreground flex flex-col items-center gap-1 text-[10px]'>
                    <Film className='h-4 w-4 opacity-40' aria-hidden='true' />
                    {t('Video coming soon')}
                  </div>
                )}
              </div>
              <span className='text-muted-foreground w-full truncate text-center font-mono text-[10px] tabular-nums'>
                {video
                  ? dayjs(video.created_at * 1000).format('MM-DD HH:mm')
                  : '—'}
              </span>
            </div>
          )
        })}
      </div>

      <div className='text-muted-foreground flex flex-wrap items-center gap-1.5 text-[11px]'>
        <span className='inline-flex items-center gap-1'>
          <ShieldCheck className='h-3 w-3 text-emerald-500' />
          {t('A real demo recording, unedited')}
        </span>
      </div>
    </div>
  )
}

export function PelicanTestSection() {
  const { t } = useTranslation()
  const query = useQuery({
    queryKey: ['pelican-tests'],
    queryFn: getPelicanTests,
    staleTime: 5 * 60 * 1000,
    refetchInterval: 5 * 60 * 1000,
    retry: false,
  })
  const results = query.data ?? []

  return (
    <Card size='sm' className='mt-5'>
      <CardHeader>
        <div className='min-w-0'>
          <CardTitle className='flex items-center gap-2'>
            <ShieldCheck className='h-4 w-4 text-emerald-500' />
            {t('Model Degradation Test')}
          </CardTitle>
          <p className='text-muted-foreground mt-1.5 text-xs leading-relaxed'>
            {t(
              'At a random time, we ask each group to draw an animated SVG of a little crocodile riding a bicycle. The untouched model output is shown here.'
            )}
          </p>
        </div>
      </CardHeader>
      <CardContent>
        <div className='grid gap-3 sm:grid-cols-2'>
          {PROBE_GROUPS.map((group) => (
            <ProbeCard
              key={group}
              group={group}
              results={results.filter((item) => item.group === group)}
              isLoading={query.isLoading}
            />
          ))}
          <ClaudeMaxVideoCard />
        </div>
      </CardContent>
    </Card>
  )
}
