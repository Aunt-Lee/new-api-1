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
import { Link2, Shield, Trash2 } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import { SectionPageLayout } from '@/components/layout'
import { Button } from '@/components/ui/button'
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyTitle,
} from '@/components/ui/empty'
import { Skeleton } from '@/components/ui/skeleton'
import { TitledCard } from '@/components/ui/titled-card'
import { AccessTokensCard } from '@/features/profile/components/access-tokens-card'
import { ChangePasswordDialog } from '@/features/profile/components/dialogs/change-password-dialog'
import { DeleteAccountDialog } from '@/features/profile/components/dialogs/delete-account-dialog'
import { PasskeyCard } from '@/features/profile/components/passkey-card'
import { LoginSessionsCard } from '@/features/profile/components/sessions/login-sessions-card'
import { AccountBindingsTab } from '@/features/profile/components/tabs/account-bindings-tab'
import { TwoFACard } from '@/features/profile/components/two-fa-card'
import { useProfile } from '@/features/profile/hooks/use-profile'
import type { UserProfile } from '@/features/profile/types'

import { PrivacyCard } from './components/privacy-card'

function AccountActionEntry(props: {
  icon: ReactNode
  title: string
  description: string
  destructive?: boolean
  onOpen: () => void
}) {
  return (
    <div className='flex items-center gap-3 rounded-lg border p-3'>
      <div
        className={`rounded-md p-2 ${
          props.destructive
            ? 'bg-destructive/10 text-destructive'
            : 'bg-muted text-foreground'
        }`}
      >
        {props.icon}
      </div>
      <div className='min-w-0 flex-1 space-y-0.5'>
        <p className='text-sm font-medium'>{props.title}</p>
        <p className='text-muted-foreground text-xs'>{props.description}</p>
      </div>
      <Button
        type='button'
        variant={props.destructive ? 'destructive' : 'outline'}
        size='sm'
        onClick={props.onOpen}
      >
        {props.title}
      </Button>
    </div>
  )
}

function SecurityAccountActions(props: { profile: UserProfile }) {
  const { t } = useTranslation()
  const [passwordOpen, setPasswordOpen] = useState(false)
  const [deleteOpen, setDeleteOpen] = useState(false)

  return (
    <>
      <AccountActionEntry
        icon={<Shield className='h-5 w-5' />}
        title={t(
          props.profile.has_password === false
            ? 'Set Password'
            : 'Change Password'
        )}
        description={t(
          props.profile.has_password === false
            ? 'Add a password after verifying your identity'
            : 'Update your password to keep your account secure'
        )}
        onOpen={() => setPasswordOpen(true)}
      />
      <AccountActionEntry
        icon={<Trash2 className='h-5 w-5' />}
        title={t('Delete Account')}
        description={t('Permanently delete your account and all data')}
        destructive
        onOpen={() => setDeleteOpen(true)}
      />
      <ChangePasswordDialog
        open={passwordOpen}
        onOpenChange={setPasswordOpen}
        username={props.profile.username}
      />
      <DeleteAccountDialog
        open={deleteOpen}
        onOpenChange={setDeleteOpen}
        username={props.profile.username}
      />
    </>
  )
}

export function Security() {
  const { t } = useTranslation()
  const { profile, loading, refreshProfile, fetchProfile } = useProfile()

  let content: ReactNode
  if (loading) {
    content = (
      <div role='status' aria-label={t('Loading...')} className='space-y-4'>
        <Skeleton className='h-28 w-full' />
        <Skeleton className='h-52 w-full' />
        <Skeleton className='h-52 w-full' />
      </div>
    )
  } else if (!profile) {
    content = (
      <Empty>
        <EmptyHeader>
          <EmptyTitle>{t('Failed to load profile')}</EmptyTitle>
          <EmptyDescription>
            {t('Refresh the list and try again.')}
          </EmptyDescription>
        </EmptyHeader>
        <Button
          type='button'
          variant='outline'
          onClick={() => void fetchProfile()}
        >
          {t('Retry')}
        </Button>
      </Empty>
    )
  } else {
    content = (
      <div className='grid gap-4 sm:gap-5 xl:grid-cols-[minmax(0,1fr)_minmax(360px,0.46fr)] xl:items-start'>
        <div className='min-w-0 space-y-4 sm:space-y-6'>
          <section
            aria-labelledby='security-authentication'
            className='space-y-3'
          >
            <h3 id='security-authentication' className='text-sm font-semibold'>
              {t('Login & Authentication')}
            </h3>
            <SecurityAccountActions profile={profile} />
            <TitledCard
              title={t('Account Bindings')}
              icon={<Link2 className='size-4' />}
              disableHoverEffect
            >
              <AccountBindingsTab
                profile={profile}
                onUpdate={() => void refreshProfile()}
              />
            </TitledCard>
          </section>
          <section aria-labelledby='security-access' className='space-y-4'>
            <h3 id='security-access' className='text-sm font-semibold'>
              {t('Sessions & Access')}
            </h3>
            <LoginSessionsCard />
            <AccessTokensCard />
          </section>
        </div>
        <aside
          aria-labelledby='security-verification'
          className='min-w-0 space-y-4 sm:space-y-6 xl:sticky xl:top-0'
        >
          <div className='space-y-3'>
            <h3 id='security-verification' className='text-sm font-semibold'>
              {t('Security verification')}
            </h3>
            <PasskeyCard loading={loading} />
            <TwoFACard loading={loading} />
          </div>
          <section aria-labelledby='security-privacy' className='space-y-4'>
            <h3 id='security-privacy' className='text-sm font-semibold'>
              {t('Privacy')}
            </h3>
            <PrivacyCard
              profile={profile}
              onUpdate={() => void refreshProfile()}
            />
          </section>
        </aside>
      </div>
    )
  }

  return (
    <SectionPageLayout>
      <SectionPageLayout.Title>
        {t('Security & Access')}
      </SectionPageLayout.Title>
      <SectionPageLayout.Content>
        <div className='mx-auto w-full max-w-7xl'>{content}</div>
      </SectionPageLayout.Content>
    </SectionPageLayout>
  )
}
