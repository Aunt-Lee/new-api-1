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

// Generate a small JPEG first-frame cover from a video File entirely in the
// browser, so the server needs no ffmpeg. The cover lets the public pricing
// card show a poster with preload='none' (no video bytes on page load).
//
// Returns null on any failure (unsupported codec, timeout, tainted canvas):
// the video still uploads fine, it just has no cover and falls back to the
// previous metadata-preload behaviour.
const POSTER_MAX_WIDTH = 480
const POSTER_QUALITY = 0.8
const POSTER_TIMEOUT_MS = 8000

export function extractVideoPoster(file: File): Promise<Blob | null> {
  return new Promise((resolve) => {
    const video = document.createElement('video')
    let objectUrl = ''
    let settled = false
    let timer: ReturnType<typeof setTimeout> | undefined

    const finish = (result: Blob | null) => {
      if (settled) return
      settled = true
      if (timer) clearTimeout(timer)
      video.removeAttribute('src')
      video.load()
      if (objectUrl) URL.revokeObjectURL(objectUrl)
      resolve(result)
    }

    timer = setTimeout(() => finish(null), POSTER_TIMEOUT_MS)

    video.preload = 'auto'
    video.muted = true
    video.playsInline = true
    video.crossOrigin = 'anonymous'

    video.onerror = () => finish(null)

    video.onloadeddata = () => {
      try {
        const width = video.videoWidth
        const height = video.videoHeight
        if (!width || !height) {
          finish(null)
          return
        }
        const scale = Math.min(1, POSTER_MAX_WIDTH / width)
        const canvas = document.createElement('canvas')
        canvas.width = Math.max(1, Math.round(width * scale))
        canvas.height = Math.max(1, Math.round(height * scale))
        const ctx = canvas.getContext('2d')
        if (!ctx) {
          finish(null)
          return
        }
        ctx.drawImage(video, 0, 0, canvas.width, canvas.height)
        canvas.toBlob(
          (blob) => finish(blob ?? null),
          'image/jpeg',
          POSTER_QUALITY
        )
      } catch {
        finish(null)
      }
    }

    try {
      objectUrl = URL.createObjectURL(file)
      video.src = objectUrl
      video.load()
    } catch {
      finish(null)
    }
  })
}
