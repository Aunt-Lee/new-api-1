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

import { deleteClaudeMaxVideo, uploadClaudeMaxVideo } from '../api'

const MAX_VIDEO_BYTES = 200 * 1024 * 1024

export function VideoUploadCard() {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const inputRef = useRef<HTMLInputElement>(null)
  const [selected, setSelected] = useState<File | null>(null)
  const [message, setMessage] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  const metaQuery = useQuery({
    queryKey: DEGRADATION_VIDEO_META_KEY,
    queryFn: getDegradationVideoMeta,
    staleTime: 0,
    retry: false,
  })
  const meta = metaQuery.data
  const src = meta?.exists
    ? `/api/degradation-video?v=${encodeURIComponent(meta.version)}`
    : ''

  const refreshMeta = () => {
    void queryClient.invalidateQueries({ queryKey: DEGRADATION_VIDEO_META_KEY })
  }

  const uploadMutation = useMutation({
    mutationFn: (file: File) => uploadClaudeMaxVideo(file),
    onSuccess: (res) => {
      if (res.success) {
        setSelected(null)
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
    mutationFn: () => deleteClaudeMaxVideo(),
    onSuccess: (res) => {
      if (res.success) {
        setSelected(null)
        if (inputRef.current) inputRef.current.value = ''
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
    if (!file) {
      setSelected(null)
      return
    }
    if (!file.type.startsWith('video/')) {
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
  }

  const onUpload = () => {
    if (!selected) return
    setMessage(null)
    setError(null)
    uploadMutation.mutate(selected)
  }

  return (
    <section className='bg-card overflow-hidden rounded-lg border shadow-xs'>
      <div className='border-b px-4 py-4 sm:px-5'>
        <h3 className='text-sm font-semibold'>{t('Claude Max video')}</h3>
        <p className='text-muted-foreground mt-0.5 text-xs'>
          {t('Upload a video to display on the public pricing page. Uploading replaces the current video.')}
        </p>
      </div>

      <div className='grid gap-4 px-4 py-4 sm:grid-cols-2 sm:px-5'>
        <div className='space-y-2'>
          <Label htmlFor='claude-max-video-file'>{t('Select video')}</Label>
          <input
            id='claude-max-video-file'
            ref={inputRef}
            type='file'
            accept='video/mp4,video/webm,video/quicktime,video/x-m4v,.mp4,.webm,.mov,.m4v'
            onChange={onFileChange}
            className='text-muted-foreground block w-full text-xs'
          />
          <Button
            type='button'
            size='sm'
            onClick={onUpload}
            disabled={!selected || uploadMutation.isPending}
          >
            <Upload className='size-3.5' aria-hidden='true' />
            {uploadMutation.isPending ? t('Uploading...') : t('Upload video')}
          </Button>
        </div>

        <div className='space-y-2'>
          <span className='text-muted-foreground text-xs font-medium'>
            {t('Current video')}
          </span>
          <div className='bg-muted/30 flex aspect-video w-full items-center justify-center overflow-hidden rounded-md border'>
            {src ? (
              <video
                controls
                preload='metadata'
                playsInline
                src={src}
                aria-label={t('Video preview')}
                className='h-full w-full'
              />
            ) : (
              <span className='text-muted-foreground flex items-center gap-1.5 text-xs'>
                <VideoOff className='size-4' aria-hidden='true' />
                {t('No video uploaded yet')}
              </span>
            )}
          </div>
          {src && (
            <Button
              type='button'
              size='sm'
              variant='outline'
              onClick={() => deleteMutation.mutate()}
              disabled={deleteMutation.isPending}
            >
              <Trash2 className='size-3.5' aria-hidden='true' />
              {t('Delete video')}
            </Button>
          )}
        </div>
      </div>

      {message && <div className='text-muted-foreground border-t px-4 py-2.5 text-xs sm:px-5'>{message}</div>}
      {error && <div className='text-destructive border-t px-4 py-2.5 text-xs sm:px-5'>{error}</div>}
    </section>
  )
}
