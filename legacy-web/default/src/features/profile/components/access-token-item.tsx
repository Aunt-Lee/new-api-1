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
import { MoreHorizontal, Pencil, Trash2 } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'

import type { AccessTokenItem } from '../types'

const VISIBLE_RESOURCE_BADGES = 3

interface AccessTokenItemProps {
  token: AccessTokenItem
  /** Catalog label keys, keyed by resource. */
  resourceLabels: ReadonlyMap<string, string>
  formatTime: (seconds: number) => string
  now: number
  disabled: boolean
  /** False while the permission catalog needed for editing is unavailable. */
  canEdit: boolean
  onEdit: (token: AccessTokenItem) => void
  onRevoke: (token: AccessTokenItem) => void
}

export function AccessTokenItemRow(props: AccessTokenItemProps) {
  const { t } = useTranslation()
  const token = props.token
  const resources = [
    ...new Set(token.scopes.map((scope) => scope.split(':', 1)[0])),
  ]
  // Resources the catalog no longer offers are only counted, never shown by key.
  const labels = resources.flatMap((resource) => {
    const label = props.resourceLabels.get(resource)
    return label ? [t(label)] : []
  })
  const hiddenCount =
    resources.length - Math.min(labels.length, VISIBLE_RESOURCE_BADGES)

  const expiry =
    token.expires_at === 0 ? (
      <span className='text-warning'>{t('Never expires')}</span>
    ) : token.expires_at * 1000 <= props.now ? (
      <span className='text-destructive'>{t('Expired')}</span>
    ) : (
      <span>{t('Expires {{time}}', { time: props.formatTime(token.expires_at) })}</span>
    )

  let lastUsed = t('Never used')
  if (token.last_used_at) {
    lastUsed = t('Last used {{time}}', {
      time: props.formatTime(token.last_used_at),
    })
    if (token.last_used_ip) lastUsed += ` · ${token.last_used_ip}`
  }

  return (
    <div className='flex items-start gap-3 py-3'>
      <div className='min-w-0 flex-1 space-y-1.5'>
        <div className='flex flex-wrap items-center gap-x-2 gap-y-1'>
          <p className='font-medium break-all'>{token.name}</p>
          <code className='text-muted-foreground text-xs'>
            …{token.token_hint}
          </code>
        </div>
        <div className='flex flex-wrap gap-1'>
          {labels.slice(0, VISIBLE_RESOURCE_BADGES).map((label) => (
            <Badge key={label} variant='secondary'>
              {label}
            </Badge>
          ))}
          {hiddenCount > 0 && <Badge variant='outline'>+{hiddenCount}</Badge>}
        </div>
        <p className='text-muted-foreground flex flex-wrap gap-x-3 gap-y-1 text-xs'>
          <span>{t('Created {{time}}', { time: props.formatTime(token.created_at) })}</span>
          {expiry}
          <span className='break-all'>{lastUsed}</span>
        </p>
      </div>
      <DropdownMenu>
        <DropdownMenuTrigger
          render={
            <Button
              variant='ghost'
              size='icon-sm'
              disabled={props.disabled}
              aria-label={t('Open menu')}
            />
          }
        >
          <MoreHorizontal className='size-4' />
        </DropdownMenuTrigger>
        <DropdownMenuContent align='end'>
          <DropdownMenuItem
            disabled={props.disabled || !props.canEdit}
            onClick={() => props.onEdit(token)}
          >
            <Pencil className='mr-2 size-4' />
            {t('Edit')}
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem
            variant='destructive'
            disabled={props.disabled}
            onClick={() => props.onRevoke(token)}
          >
            <Trash2 className='mr-2 size-4' />
            {t('Revoke')}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  )
}
