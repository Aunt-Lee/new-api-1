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
import { KeyRound, MonitorSmartphone, Plus } from 'lucide-react'
import { useMemo, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import { ConfirmDialog } from '@/components/confirm-dialog'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'
import { Empty, EmptyHeader, EmptyMedia, EmptyTitle } from '@/components/ui/empty'
import { Separator } from '@/components/ui/separator'
import { Skeleton } from '@/components/ui/skeleton'
import dayjs from '@/lib/dayjs'

import type { AccessTokenItem } from '../types'
import { useAccessTokens } from '../hooks'
import { resourceLabelMap } from '../lib/access-token'
import { AccessTokenItemRow } from './access-token-item'
import { AccessTokenCreateDialog } from './dialogs/access-token-create-dialog'
import { AccessTokenCreatedDialog } from './dialogs/access-token-created-dialog'
import { AccessTokenEditDialog } from './dialogs/access-token-edit-dialog'

// ============================================================================
// Access Tokens Card — manage multiple API access tokens
// ============================================================================

type RevokeTarget = AccessTokenItem | 'legacy' | null

const formatTime = (seconds: number) =>
  dayjs.unix(seconds).format('YYYY-MM-DD HH:mm')

export function AccessTokensCard() {
  const { t } = useTranslation()
  const access = useAccessTokens()
  const [createOpen, setCreateOpen] = useState(false)
  const [revokeTarget, setRevokeTarget] = useState<RevokeTarget>(null)
  const [editTarget, setEditTarget] = useState<AccessTokenItem | null>(null)

  const catalog = access.catalog.data
  const list = access.list.data
  const resourceLabels = useMemo(
    () => resourceLabelMap(catalog),
    [catalog]
  )
  const atLimit =
    !!list && !!catalog && list.items.length >= catalog.max_tokens

  const confirmRevoke = async () => {
    const target = revokeTarget
    if (access.pending || !target) return
    setRevokeTarget(null)
    if (target === 'legacy') await access.revokeLegacy()
    else await access.revoke(target.id)
  }

  let content: ReactNode
  if (access.list.isPending) {
    content = (
      <div className='flex flex-col gap-3'>
        <Skeleton className='h-20 w-full' />
        <Skeleton className='h-20 w-full' />
      </div>
    )
  } else if (access.list.isError || !list) {
    content = (
      <Empty>
        <EmptyHeader>
          <EmptyMedia variant='icon'>
            <MonitorSmartphone className='size-5' />
          </EmptyMedia>
          <EmptyTitle>{t('Failed to load access tokens')}</EmptyTitle>
        </EmptyHeader>
        <Button
          type='button'
          variant='outline'
          onClick={() => access.list.refetch()}
        >
          {t('Retry')}
        </Button>
      </Empty>
    )
  } else {
    const legacy = list.legacy
    content = (
      <div className='space-y-3'>
        {legacy ? (
          <div className='space-y-2 rounded-md border p-3'>
            <div className='flex flex-wrap items-center gap-2'>
              <Badge variant='outline'>{t('Legacy token')}</Badge>
              <code className='text-muted-foreground text-xs'>
                …{legacy.token_hint}
              </code>
            </div>
            <p className='text-muted-foreground flex flex-wrap gap-x-3 gap-y-1 text-xs'>
              {legacy.created_at ? (
                <span>
                  {t('Created {{time}}', { time: formatTime(legacy.created_at) })}
                </span>
              ) : null}
              <span>
                {legacy.last_used_at
                  ? t('Last used {{time}}', {
                      time: formatTime(legacy.last_used_at),
                    })
                  : t('Never used')}
              </span>
            </p>
            <div className='flex flex-wrap items-center justify-between gap-2'>
              <p className='text-sm'>
                {t(
                  'The legacy token stops working on {{date}}. Create a new token to replace it.',
                  { date: formatTime(legacy.retire_at) }
                )}
              </p>
              <Button
                type='button'
                size='sm'
                variant='destructive'
                disabled={access.pending}
                onClick={() => setRevokeTarget('legacy')}
              >
                {t('Revoke')}
              </Button>
            </div>
          </div>
        ) : null}
        {list.items.length === 0 && !legacy ? (
          <Empty className='min-h-[160px]'>
            <EmptyHeader>
              <EmptyMedia variant='icon'>
                <KeyRound className='size-5' />
              </EmptyMedia>
              <EmptyTitle>{t('No access tokens')}</EmptyTitle>
            </EmptyHeader>
          </Empty>
        ) : (
          <div className='flex flex-col'>
            {list.items.map((token, index) => (
              <div key={token.id}>
                {index > 0 && <Separator />}
                <AccessTokenItemRow
                  token={token}
                  resourceLabels={resourceLabels}
                  formatTime={formatTime}
                  now={Date.now()}
                  disabled={access.pending}
                  canEdit={!!catalog}
                  onEdit={setEditTarget}
                  onRevoke={setRevokeTarget}
                />
              </div>
            ))}
          </div>
        )}
      </div>
    )
  }

  return (
    <>
      <Card data-card-hover='false'>
        <CardHeader>
          <CardTitle>{t('Access tokens')}</CardTitle>
          <CardDescription>
            {t(
              'Use access tokens to call the dashboard API from scripts. Each token only has the permissions you select.'
            )}
          </CardDescription>
          <CardAction>
            <Button
              type='button'
              size='sm'
              disabled={!catalog || atLimit || access.pending}
              onClick={() => setCreateOpen(true)}
            >
              <Plus className='mr-2 size-4' />
              {t('Create access token')}
            </Button>
          </CardAction>
        </CardHeader>
        <CardContent className='space-y-2'>
          {atLimit && catalog ? (
            <p className='text-muted-foreground text-xs'>
              {t('You can create up to {{count}} access tokens', {
                count: catalog.max_tokens,
              })}
            </p>
          ) : null}
          {content}
        </CardContent>
      </Card>

      {catalog ? (
        <AccessTokenCreateDialog
          open={createOpen}
          catalog={catalog}
          pending={access.pending}
          onOpenChange={setCreateOpen}
          onCreate={access.create}
        />
      ) : null}
      {catalog && editTarget ? (
        <AccessTokenEditDialog
          key={editTarget.id}
          token={editTarget}
          catalog={catalog}
          pending={access.pending}
          onClose={() => setEditTarget(null)}
          onSave={(input) => access.update(editTarget.id, input)}
        />
      ) : null}
      {access.createdToken ? (
        <AccessTokenCreatedDialog
          token={access.createdToken}
          onClose={access.clearCreatedToken}
        />
      ) : null}
      <ConfirmDialog
        open={revokeTarget !== null}
        onOpenChange={(open) => {
          if (!open && !access.pending) setRevokeTarget(null)
        }}
        title={t('Revoke')}
        desc={t(
          'Revoke this access token? Scripts using it stop working immediately.'
        )}
        confirmText={t('Revoke')}
        destructive
        isLoading={access.pending}
        handleConfirm={() => void confirmRevoke()}
      />
    </>
  )
}
