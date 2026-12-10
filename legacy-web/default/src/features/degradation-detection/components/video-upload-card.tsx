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
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Trash2, Upload, VideoOff } from 'lucide-react'
import { useRef, useState, type ChangeEvent } from 'react'
import { useTranslation } from 'react-i18next'

import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import {
  DEGRADATION_VIDEO_META_KEY,
  getDegradationVideoMeta,
} from '@/features/pricing/api'

import { extractVideoPoster } from '../poster'
import { deleteClaudeMaxVideo, uploadClaudeMaxVideo } from '../api'

const MAX_VIDEO_BYTES = 200 * 1024 * 1024
const MAX_VIDEOS = 4

export function VideoUploadCard() {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const inputRef = useRef<HTMLInputElement>(null)
  const [selected, setSelected] = useState<File | null>(null)
  const [poster, setPoster] = useState<Blob | null>(null)
  const [makingPoster, setMakingPoster] = useState(false)
  const [message, setMessage] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  const metaQuery = useQuery({
    queryKey: DEGRADATION_VIDEO_META_KEY,
    queryFn: getDegradationVideoMeta,
    staleTime: 0,
    retry: false,
  })
  const videos = metaQuery.data?.videos ?? []

  const refreshMeta = () => {
    void queryClient.invalidateQueries({ queryKey: DEGRADATION_VIDEO_META_KEY })
  }

  const uploadMutation = useMutation({
    mutationFn: ({ file, poster }: { file: File; poster: Blob | null }) =>
      uploadClaudeMaxVideo(file, poster),
    onSuccess: (res) => {
      if (res.success) {
        setSelected(null)
        setPoster(null)
        if (inputRef.current) inputRef.current.value = ''
        setError(null)
        setMessage(t('Video uploaded successfully'))
        refreshMeta()
      } else {
        setMessage(null)
        setError(res.message || t('Could not upload video'))
      }
    },
    onError: (err: unknown) => {
      setMessage(null)
      setError(err instanceof Error ? err.message : t('Could not upload video'))
    },
  })

  const deleteMutation = useMutation({
    mutationFn: (target: { id: number } | { all: true }) => deleteClaudeMaxVideo(target),
    onSuccess: (res) => {
      if (res.success) {
        setMessage(t('Video deleted'))
        setError(null)
        refreshMeta()
      } else {
        setMessage(null)
        setError(res.message || t('Could not delete video'))
      }
    },
    onError: (err: unknown) => {
      setMessage(null)
      setError(err instanceof Error ? err.message : t('Could not delete video'))
    },
  })

  const onFileChange = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0] ?? null
    setMessage(null)
    setError(null)
    setPoster(null)
    if (!file) {
      setSelected(null)
      return
    }
    const nameOk = /\.(mp4|webm|mov|m4v)$/i.test(file.name)
    if (!file.type.startsWith('video/') && !nameOk) {
      setSelected(null)
      setError(t('Only video files are allowed'))
      return
    }
    if (file.size > MAX_VIDEO_BYTES) {
      setSelected(null)
      setError(t('Video must be 200 MB or smaller'))
      return
    }
    setSelected(file)
    // Generate the cover in the background. Failure is non-fatal: the video
    // still uploads, just without a poster.
    setMakingPoster(true)
    void extractVideoPoster(file).then((blob) => {
      setPoster(blob)
      setMakingPoster(false)
    })
  }

  const onUpload = () => {
    if (!selected || makingPoster) return
    setMessage(null)
    setError(null)
    uploadMutation.mutate({ file: selected, poster })
  }

  const busy = uploadMutation.isPending || deleteMutation.isPending || makingPoster

  return (
    <section className='bg-card overflow-hidden rounded-lg border shadow-xs'>
      <div className='border-b px-4 py-4 sm:px-5'>
        <h3 className='text-sm font-semibold'>{t('Claude Max video')}</h3>
        <p className='text-muted-foreground mt-0.5 text-xs'>
          {t('Upload videos to display on the public pricing page. Up to 4 are shown; uploading a 5th replaces the oldest.')}
        </p>
      </div>

      <div className='space-y-4 px-4 py-4 sm:px-5'>
        <div className='flex flex-wrap items-end gap-3'>
          <div className='min-w-56 flex-1 space-y-2'>
            <Label htmlFor='claude-max-video-file'>{t('Select video')}</Label>
            <input
              id='claude-max-video-file'
              ref={inputRef}
              type='file'
              accept='video/mp4,video/webm,video/quicktime,video/x-m4v,.mp4,.webm,.mov,.m4v'
              onChange={onFileChange}
              className='text-muted-foreground block w-full text-xs'
            />
          </div>
          <Button
            type='button'
            size='sm'
            onClick={onUpload}
            disabled={!selected || busy}
          >
            <Upload className='size-3.5' aria-hidden='true' />
            {makingPoster
              ? t('Preparing cover...')
              : uploadMutation.isPending
                ? t('Uploading...')
                : t('Upload video')}
          </Button>
          {videos.length > 0 && (
            <Button
              type='button'
              size='sm'
              variant='outline'
              onClick={() => deleteMutation.mutate({ all: true })}
              disabled={busy}
            >
              <Trash2 className='size-3.5' aria-hidden='true' />
              {t('Delete all videos')}
            </Button>
          )}
        </div>

        <div className='space-y-2'>
          <div className='flex items-center justify-between gap-2'>
            <span className='text-muted-foreground text-xs font-medium'>
              {t('Current videos')} ({videos.length}/{MAX_VIDEOS})
            </span>
          </div>
          {videos.length === 0 ? (
            <div className='text-muted-foreground flex aspect-video w-full items-center justify-center gap-1.5 rounded-md border border-dashed text-xs'>
              <VideoOff className='size-4' aria-hidden='true' />
              {t('No video uploaded yet')}
            </div>
          ) : (
            <div className='grid grid-cols-2 gap-3 sm:grid-cols-4'>
              {videos.map((video) => {
                const src = `/api/degradation-video?id=${video.id}&v=${encodeURIComponent(video.version)}`
                const poster = video.has_poster
                  ? `/api/degradation-video/poster?id=${video.id}&v=${encodeURIComponent(video.poster_version)}`
                  : undefined
                return (
                  <div key={video.id} className='space-y-1.5'>
                    <video
                      controls
                      preload={poster ? 'none' : 'metadata'}
                      playsInline
                      poster={poster}
                      src={src}
                      aria-label={t('Video preview')}
                      className='bg-muted/30 aspect-video w-full rounded-md border'
                    />
                    <Button
                      type='button'
                      size='sm'
                      variant='outline'
                      className='w-full'
                      onClick={() => deleteMutation.mutate({ id: video.id })}
                      disabled={busy}
                    >
                      <Trash2 className='size-3.5' aria-hidden='true' />
                      {t('Delete video')}
                    </Button>
                  </div>
                )
              })}
            </div>
          )}
        </div>
      </div>

      {message && <div className='text-muted-foreground border-t px-4 py-2.5 text-xs sm:px-5'>{message}</div>}
      {error && <div className='text-destructive border-t px-4 py-2.5 text-xs sm:px-5'>{error}</div>}
    </section>
  )
}
