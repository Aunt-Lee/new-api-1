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
import { useNavigate } from '@tanstack/react-router'
import { Laptop, LogOut, MonitorSmartphone } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { ConfirmDialog } from '@/components/confirm-dialog'
import { Button } from '@/components/ui/button'
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from '@/components/ui/empty'
import { Separator } from '@/components/ui/separator'
import { Skeleton } from '@/components/ui/skeleton'
import { toIntlLocale } from '@/i18n/languages'
import { clearAuthentication } from '@/lib/auth-session'
import dayjs from '@/lib/dayjs'
import { handleServerError } from '@/lib/handle-server-error'
import { formatTimestampRelative } from '@/lib/format'
import { createServerError } from '@/lib/server-error-message'
import { Badge } from '@/components/ui/badge'
import type { LoginSession } from '@/stores/auth-store'

import {
  getLoginSessions,
  revokeLoginSession,
  revokeOtherLoginSessions,
} from '../../api'
import { loginMethodLabel, sessionDevice } from './login-session-utils'

const sessionQueryKey = ['profile', 'login-sessions'] as const

export function LoginSessionsCard() {
  const { t, i18n } = useTranslation()
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const [revokeTarget, setRevokeTarget] = useState<LoginSession | null>(null)
  const [confirmOthers, setConfirmOthers] = useState(false)

  const sessionsQuery = useQuery({
    queryKey: sessionQueryKey,
    queryFn: async () => {
      const response = await getLoginSessions()
      if (!response.success) {
        throw createServerError(response, t('Failed to load login sessions'))
      }
      return response.data ?? []
    },
  })

  const revokeMutation = useMutation({
    mutationFn: async (sid: string) => {
      const response = await revokeLoginSession(sid)
      if (!response.success) {
        throw createServerError(response, t('Failed to sign out session'))
      }
      return sid
    },
    onSuccess: async (sid) => {
      const revokedCurrent = sessionsQuery.data?.some(
        (session) => session.sid === sid && session.current
      )
      setRevokeTarget(null)
      if (revokedCurrent) {
        clearAuthentication()
        queryClient.clear()
        await navigate({ to: '/sign-in', replace: true })
        return
      }
      toast.success(t('Session signed out'))
      await queryClient.invalidateQueries({ queryKey: sessionQueryKey })
    },
    onError: (error: Error) => handleServerError(error),
  })

  const revokeOthersMutation = useMutation({
    mutationFn: async () => {
      const response = await revokeOtherLoginSessions()
      if (!response.success) {
        throw createServerError(
          response,
          t('Failed to sign out other sessions')
        )
      }
    },
    onSuccess: async () => {
      setConfirmOthers(false)
      toast.success(t('Other sessions signed out'))
      await queryClient.invalidateQueries({ queryKey: sessionQueryKey })
    },
    onError: (error: Error) => handleServerError(error),
  })

  const sessions = sessionsQuery.data ?? []
  const hasOtherSessions = sessions.some((session) => !session.current)
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)

  let sessionsContent: ReactNode
  if (sessionsQuery.isLoading) {
    sessionsContent = (
      <div className='flex flex-col gap-3'>
        <Skeleton className='h-20 w-full' />
        <Skeleton className='h-20 w-full' />
      </div>
    )
  } else if (sessionsQuery.isError) {
    sessionsContent = (
      <Empty>
        <EmptyHeader>
          <EmptyMedia variant='icon'>
            <MonitorSmartphone className='size-5' />
          </EmptyMedia>
          <EmptyTitle>{t('Unable to load login sessions')}</EmptyTitle>
          <EmptyDescription>
            {t('Refresh the list and try again.')}
          </EmptyDescription>
        </EmptyHeader>
        <Button
          type='button'
          variant='outline'
          onClick={() => sessionsQuery.refetch()}
        >
          {t('Retry')}
        </Button>
      </Empty>
    )
  } else if (sessions.length === 0) {
    sessionsContent = (
      <Empty>
        <EmptyHeader>
          <EmptyMedia variant='icon'>
            <MonitorSmartphone className='size-5' />
          </EmptyMedia>
          <EmptyTitle>{t('No active login sessions')}</EmptyTitle>
        </EmptyHeader>
      </Empty>
    )
  } else {
    sessionsContent = (
      <div className='flex flex-col'>
        {sessions.map((session, index) => {
          const maxTouchPoints =
            session.current && typeof navigator !== 'undefined'
              ? navigator.maxTouchPoints
              : 0
          return (
            <div key={session.sid}>
              {index > 0 && <Separator />}
              <div className='flex flex-col gap-3 py-4 sm:flex-row sm:items-center'>
                <div className='bg-muted flex size-10 shrink-0 items-center justify-center rounded-lg'>
                  <Laptop className='size-5' />
                </div>
                <div className='min-w-0 flex-1'>
                  <div className='flex flex-wrap items-center gap-2'>
                    <p className='font-medium'>
                      {sessionDevice(
                        session.user_agent,
                        t('Unknown device'),
                        t('Browser'),
                        maxTouchPoints
                      )}
                    </p>
                    {session.current && (
                      <Badge variant='secondary'>{t('Current')}</Badge>
                    )}
                  </div>
                  <p className='text-muted-foreground mt-1 text-xs'>
                    {t('IP: {{ip}} · Method: {{method}}', {
                      ip: session.ip || t('Unknown'),
                      method: loginMethodLabel(session.login_method, t),
                    })}
                  </p>
                  <p className='text-muted-foreground mt-1 text-xs'>
                    {t('Last active {{time}} · Expires {{expires}}', {
                      time: formatTimestampRelative(
                        session.last_active_at,
                        'seconds',
                        locale
                      ),
                      expires: dayjs
                        .unix(session.expires_at)
                        .format('YYYY-MM-DD HH:mm'),
                    })}
                  </p>
                </div>
                <Button
                  type='button'
                  variant={session.current ? 'outline' : 'ghost'}
                  size='sm'
                  onClick={() => setRevokeTarget(session)}
                >
                  {session.current ? t('Sign out') : t('Revoke')}
                </Button>
              </div>
            </div>
          )
        })}
      </div>
    )
  }

  return (
    <>
      <Card data-card-hover='false'>
        <CardHeader>
          <CardTitle>{t('Login sessions')}</CardTitle>
          <CardDescription>
            {t('Review and sign out devices currently using your account.')}
          </CardDescription>
          <CardAction>
            <Button
              type='button'
              variant='outline'
              size='sm'
              disabled={!hasOtherSessions || revokeOthersMutation.isPending}
              onClick={() => setConfirmOthers(true)}
            >
              <LogOut className='mr-2 size-4' />
              {t('Sign out other sessions')}
            </Button>
          </CardAction>
        </CardHeader>
        <CardContent>{sessionsContent}</CardContent>
      </Card>

      <ConfirmDialog
        open={Boolean(revokeTarget)}
        onOpenChange={(open) => !open && setRevokeTarget(null)}
        title={
          revokeTarget?.current
            ? t('Sign out this device?')
            : t('Revoke session?')
        }
        desc={t(
          'This session will lose access immediately and must sign in again.'
        )}
        confirmText={revokeTarget?.current ? t('Sign out') : t('Revoke')}
        destructive
        isLoading={revokeMutation.isPending}
        handleConfirm={() => {
          if (revokeTarget) revokeMutation.mutate(revokeTarget.sid)
        }}
      />

      <ConfirmDialog
        open={confirmOthers}
        onOpenChange={setConfirmOthers}
        title={t('Sign out other sessions?')}
        desc={t(
          'Every other device will lose access immediately. This device will remain signed in.'
        )}
        confirmText={t('Sign out others')}
        destructive
        isLoading={revokeOthersMutation.isPending}
        handleConfirm={() => revokeOthersMutation.mutate()}
      />
    </>
  )
}
