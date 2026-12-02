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

import { Dialog } from '@/components/dialog'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'

import type {
  AccessTokenCatalog,
  AccessTokenItem,
  AccessTokenUpdate,
} from '../../types'
import {
  accessTokenPermissionGroups,
  offeredScopes,
  permissionMatrixToScopes,
  scopesToPermissionMatrix,
  type AccessTokenPermissionMatrix,
} from '../../lib/access-token'

interface AccessTokenEditDialogProps {
  token: AccessTokenItem
  catalog: AccessTokenCatalog
  pending: boolean
  onClose: () => void
  /** Returns true when the token was saved. */
  onSave: (input: AccessTokenUpdate) => Promise<boolean>
}

export function AccessTokenEditDialog({
  token,
  catalog,
  pending,
  onClose,
  onSave,
}: AccessTokenEditDialogProps) {
  const { t } = useTranslation()
  const groups = accessTokenPermissionGroups(catalog)
  // Only scopes the catalog still offers are editable. Saving with the
  // permissions untouched renames the token and keeps its stored grant.
  const offered = offeredScopes(groups)
  const initialScopes = token.scopes
    .filter((scope) => offered.has(scope))
    .sort()
  const [name, setName] = useState(token.name)
  const [permissions, setPermissions] = useState<AccessTokenPermissionMatrix>(
    () => scopesToPermissionMatrix(initialScopes)
  )
  const [errors, setErrors] = useState<{
    name?: string
    permissions?: string
  }>({})

  const close = () => {
    if (!pending) onClose()
  }

  const toggleAction = (resource: string, action: string, checked: boolean) => {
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
    const scopes = permissionMatrixToScopes(permissions)
    const changed = scopes.join(' ') !== initialScopes.join(' ')
    if (changed && scopes.length === 0) {
      nextErrors.permissions = t('Select at least one permission')
    }
    setErrors(nextErrors)
    if (Object.keys(nextErrors).length > 0) return

    const saved = await onSave({
      name: trimmedName,
      scopes: changed ? scopes : undefined,
    })
    if (saved) onClose()
  }

  const formId = 'access-token-edit-form'

  return (
    <Dialog
      open
      onOpenChange={(value) => {
        if (!value) close()
      }}
      title={t('Edit access token')}
      description={t('Saving permission changes requires security verification')}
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
            {t('Save')}
          </Button>
        </>
      }
    >
      <form id={formId} onSubmit={handleSubmit} className='space-y-4 py-1'>
        <div className='space-y-2'>
          <Label htmlFor='access-token-edit-name'>{t('Token name')}</Label>
          <Input
            id='access-token-edit-name'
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
