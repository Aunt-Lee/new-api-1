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
import { useTranslation } from 'react-i18next'

import { CopyButton } from '@/components/copy-button'
import { Dialog } from '@/components/dialog'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'

// ============================================================================
// Created Access Token Dialog — shows the plaintext token exactly once
// ============================================================================

interface AccessTokenCreatedDialogProps {
  token: string
  onClose: () => void
}

export function AccessTokenCreatedDialog({
  token,
  onClose,
}: AccessTokenCreatedDialogProps) {
  const { t } = useTranslation()
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
      title={t('Access tokens')}
      description={t('Copy this token now. It will not be shown again.')}
      contentClassName='sm:max-w-md'
      footer={
        <Button type='button' onClick={onClose}>
          {t('Close')}
        </Button>
      }
    >
      <div className='space-y-2 py-1'>
        <Label htmlFor='created-access-token'>{t('Token')}</Label>
        <div className='flex gap-2'>
          <Input
            id='created-access-token'
            value={token}
            readOnly
            autoComplete='off'
            className='font-mono text-xs'
          />
          <CopyButton
            value={token}
            variant='outline'
            className='size-9'
            iconClassName='size-4'
            tooltip={t('Copy token')}
            aria-label={t('Copy token')}
          />
        </div>
      </div>
    </Dialog>
  )
}
