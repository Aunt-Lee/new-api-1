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
import { Loader2 } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { DateTimePicker } from '@/components/datetime-picker'
import { Dialog } from '@/components/dialog'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'

import type { AccessTokenCatalog, AccessTokenInput } from '../../types'
import {
  ACCESS_TOKEN_EXPIRY_OPTIONS,
  accessTokenPermissionGroups,
  permissionMatrixToScopes,
  resolveAccessTokenExpiry,
  type AccessTokenExpiryPreset,
  type AccessTokenPermissionMatrix,
} from '../../lib/access-token'

// The server rejects expiry times earlier than one hour from now.
const MIN_LIFETIME_MS = 60 * 60 * 1000

interface AccessTokenCreateDialogProps {
  open: boolean
  catalog: AccessTokenCatalog
  pending: boolean
  onOpenChange: (open: boolean) => void
  /** Returns true when the token was created (plaintext shown by the caller). */
  onCreate: (input: AccessTokenInput) => Promise<boolean>
}

const emptyPermissions: AccessTokenPermissionMatrix = {}

export function AccessTokenCreateDialog({
  open,
  catalog,
  pending,
  onOpenChange,
  onCreate,
}: AccessTokenCreateDialogProps) {
  const { t } = useTranslation()
  const [name, setName] = useState('')
  const [expiry, setExpiry] = useState<AccessTokenExpiryPreset>('30d')
  const [customExpiresAt, setCustomExpiresAt] = useState<Date | undefined>()
  const [permissions, setPermissions] =
    useState<AccessTokenPermissionMatrix>(emptyPermissions)
  const [errors, setErrors] = useState<{
    name?: string
    expiresAt?: string
    permissions?: string
  }>({})

  const groups = accessTokenPermissionGroups(catalog)

  const close = () => {
    if (pending) return
    reset()
    onOpenChange(false)
  }

  const reset = () => {
    setName('')
    setExpiry('30d')
    setCustomExpiresAt(undefined)
    setPermissions(emptyPermissions)
    setErrors({})
  }

  const toggleAction = (
    resource: string,
    action: string,
    checked: boolean
  ) => {
    setPermissions((prev) => ({
      ...prev,
      [resource]: { ...prev[resource], [action]: checked },
    }))
  }

  const setGroupSelected = (groupIndex: number, selected: boolean) => {
    const group = groups[groupIndex]
    if (!group) return
    setPermissions((prev) => {
      const next = { ...prev }
      for (const resource of group.resources) {
        const actions: Record<string, boolean> = { ...next[resource.resource] }
        for (const option of resource.actions) {
          actions[option.action] = selected
        }
        next[resource.resource] = actions
      }
      return next
    })
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    const nextErrors: typeof errors = {}
    const trimmedName = name.trim()
    if (!trimmedName || [...trimmedName].length > 64) {
      nextErrors.name = t('Access token name must be 1 to 64 characters.')
    }
    if (
      expiry === 'custom' &&
      (!customExpiresAt ||
        customExpiresAt.getTime() < Date.now() + MIN_LIFETIME_MS)
    ) {
      nextErrors.expiresAt = t('Choose a time at least one hour from now')
    }
    const scopes = permissionMatrixToScopes(permissions)
    if (scopes.length === 0) {
      nextErrors.permissions = t('Select at least one permission')
    }
    setErrors(nextErrors)
    if (Object.keys(nextErrors).length > 0) return

    const created = await onCreate({
      name: trimmedName,
      scopes,
      expires_at: resolveAccessTokenExpiry(expiry, customExpiresAt, Date.now()),
    })
    if (!created) return
    reset()
    onOpenChange(false)
  }

  const formId = 'access-token-create-form'

  return (
    <Dialog
      open={open}
      onOpenChange={(value) => {
        if (!value) close()
      }}
      title={t('Create access token')}
      description={t(
        'Each token only has the permissions you select. Scripts call the dashboard API with it.'
      )}
      contentClassName='sm:max-w-2xl'
      footer={
        <>
          <Button
            type='button'
            variant='outline'
            disabled={pending}
            onClick={close}
          >
            {t('Cancel')}
          </Button>
          <Button type='submit' form={formId} disabled={pending}>
            {pending && <Loader2 className='mr-2 size-4 animate-spin' />}
            {t('Create access token')}
          </Button>
        </>
      }
    >
      <form id={formId} onSubmit={handleSubmit} className='space-y-4 py-1'>
        <div className='space-y-2'>
          <Label htmlFor='access-token-name'>{t('Token name')}</Label>
          <Input
            id='access-token-name'
            value={name}
            onChange={(e) => setName(e.target.value)}
            maxLength={64}
            autoComplete='off'
            disabled={pending}
          />
          {errors.name ? (
            <p className='text-destructive text-xs'>{errors.name}</p>
          ) : null}
        </div>

        <div className='space-y-2'>
          <Label>{t('Expiration')}</Label>
          <div className='grid grid-cols-3 gap-2'>
            {ACCESS_TOKEN_EXPIRY_OPTIONS.map((option) => (
              <Button
                key={option.value}
                type='button'
                variant={expiry === option.value ? 'default' : 'outline'}
                size='sm'
                disabled={pending}
                onClick={() => setExpiry(option.value)}
              >
                {t(option.labelKey)}
              </Button>
            ))}
          </div>
          {expiry === 'custom' ? (
            <div className='space-y-2 pt-1'>
              <DateTimePicker
                value={customExpiresAt}
                onChange={(date) => setCustomExpiresAt(date)}
              />
              {errors.expiresAt ? (
                <p className='text-destructive text-xs'>{errors.expiresAt}</p>
              ) : null}
            </div>
          ) : null}
          {expiry === 'never' ? (
            <p className='text-warning text-xs'>
              {t(
                'A token that never expires stays valid until you revoke it. Set an expiration date when possible.'
              )}
            </p>
          ) : null}
        </div>

        <div className='space-y-2'>
          <Label>{t('Permissions')}</Label>
          <div className='divide-y rounded-md border'>
            {groups.map((group, groupIndex) => {
              const cells = group.resources.flatMap((resource) =>
                resource.actions.map(
                  (option) =>
                    permissions[resource.resource]?.[option.action] === true
                )
              )
              const selected = cells.filter(Boolean).length
              const allSelected = selected === cells.length
              return (
                <section
                  key={group.key}
                  aria-label={t(group.labelKey)}
                  className='py-1'
                >
                  <div className='flex items-center justify-between gap-2 px-3 py-2'>
                    <div className='flex items-center gap-2'>
                      <span className='text-sm font-medium'>
                        {t(group.labelKey)}
                      </span>
                      <Badge variant='secondary' className='tabular-nums'>
                        {t('Selected {{selected}} / {{total}}', {
                          selected,
                          total: cells.length,
                        })}
                      </Badge>
                    </div>
                    <Button
                      type='button'
                      variant='ghost'
                      size='sm'
                      className='h-7 text-xs'
                      disabled={pending}
                      onClick={() => setGroupSelected(groupIndex, !allSelected)}
                    >
                      {allSelected ? t('Clear') : t('Select all')}
                    </Button>
                  </div>
                  <div className='space-y-2 px-3 pb-1'>
                    {group.resources.map((resource) => (
                      <div
                        key={resource.resource}
                        role='group'
                        aria-label={t(resource.label_key)}
                        className='flex items-start gap-3 py-1'
                      >
                        <span className='w-32 shrink-0 pt-1 text-sm'>
                          {t(resource.label_key)}
                        </span>
                        <div className='flex min-w-0 flex-1 flex-wrap gap-x-4 gap-y-2'>
                          {resource.actions.map((option) => {
                            const checked =
                              permissions[resource.resource]?.[
                                option.action
                              ] === true
                            return (
                              <Label
                                key={option.action}
                                className='flex items-center gap-2 text-sm font-normal'
                              >
                                <Checkbox
                                  checked={checked}
                                  disabled={pending}
                                  onCheckedChange={(value) =>
                                    toggleAction(
                                      resource.resource,
                                      option.action,
                                      value === true
                                    )
                                  }
                                  aria-label={`${t(resource.label_key)}: ${t(option.label_key)}`}
                                />
                                {t(option.label_key)}
                              </Label>
                            )
                          })}
                        </div>
                      </div>
                    ))}
                  </div>
                </section>
              )
            })}
          </div>
          {errors.permissions ? (
            <p className='text-destructive text-xs'>{errors.permissions}</p>
          ) : null}
        </div>
      </form>
    </Dialog>
  )
}
