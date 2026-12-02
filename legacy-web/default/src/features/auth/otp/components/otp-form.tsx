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
import { zodResolver } from '@hookform/resolvers/zod'
import { KeyRound, Loader2 } from 'lucide-react'
import { useState } from 'react'
import { useForm } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import type { z } from 'zod'

import { Button } from '@/components/ui/button'
import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
  FormDescription,
} from '@/components/ui/form'
import { Input } from '@/components/ui/input'
import {
  InputOTP,
  InputOTPGroup,
  InputOTPSlot,
  InputOTPSeparator,
} from '@/components/ui/input-otp'
import { login2fa } from '@/features/auth/api'

// The backend tags dead one-time login flows (expired, consumed, unknown)
// with this error code; the user must restart the login from the sign-in
// page instead of retrying on this screen.
function isFlowExpiredResponse(res: { code?: unknown; message?: unknown }) {
  return (
    res?.code === 'AUTH_FLOW_INVALID' ||
    res?.message === 'Verification flow expired'
  )
}

import {
  otpFormSchema,
  OTP_LENGTH,
  BACKUP_CODE_LENGTH,
} from '@/features/auth/constants'
import { useAuthRedirect } from '@/features/auth/hooks/use-auth-redirect'
import {
  beginLoginVerification,
  finishLoginVerification,
} from '@/features/auth/passkey'
import type { LoginChallenge } from '@/features/auth/types'
import {
  isValidOTP,
  isValidBackupCode,
  formatBackupCode,
  cleanBackupCode,
} from '@/features/auth/lib/validation'
import {
  buildAssertionResult,
  prepareCredentialRequestOptions,
  isPasskeySupported,
} from '@/lib/passkey'
import { cn } from '@/lib/utils'

type OtpFormProps = React.HTMLAttributes<HTMLFormElement>

export function OtpForm({ className, ...props }: OtpFormProps) {
  const { t } = useTranslation()
  const [isLoading, setIsLoading] = useState(false)
  const [useBackupCode, setUseBackupCode] = useState(false)

  const { handleLoginSuccess, redirectToLogin } = useAuthRedirect()

  // The login challenge is stashed by every primary login transport. When it
  // offers Passkey, let the user verify without typing an authenticator code.
  const challenge = (() => {
    try {
      const raw = sessionStorage.getItem('pending_login_challenge')
      return raw ? (JSON.parse(raw) as LoginChallenge) : null
    } catch {
      return null
    }
  })()
  const passkeyAvailable = Boolean(
    challenge?.methods?.some(
      (option) => option.method === 'passkey' && option.available
    )
  )

  const form = useForm<z.infer<typeof otpFormSchema>>({
    resolver: zodResolver(otpFormSchema),
    defaultValues: { otp: '' },
  })

  const otp = form.watch('otp')

  async function onSubmit(data: z.infer<typeof otpFormSchema>) {
    // Validate based on mode
    if (useBackupCode) {
      if (!isValidBackupCode(data.otp)) {
        toast.error(t('Backup code must be in format XXXX-XXXX'))
        return
      }
    } else {
      if (!isValidOTP(data.otp)) {
        toast.error(t('Verification code must be 6 digits'))
        return
      }
    }

    const flowToken = sessionStorage.getItem('pending_login_flow_token')
    if (!flowToken) {
      toast.error(t('Verification flow expired'))
      redirectToLogin()
      return
    }

    setIsLoading(true)
    try {
      // Remove all hyphens from backup code before sending to backend
      const code = useBackupCode ? cleanBackupCode(data.otp) : data.otp
      const res = await login2fa({ code, flow_token: flowToken })

      if (!res.success) {
        if (isFlowExpiredResponse(res as { code?: unknown; message?: unknown })) {
          toast.error(t('Verification flow expired'))
          finishLoginFlow()
          redirectToLogin()
          return
        }
        toast.error(res.message || t('Invalid code'))
        return
      }

      if (!res.data) {
        throw new Error('No user data received from login')
      }

      finishLoginFlow()
      await handleLoginSuccess(res.data, getPendingRedirect())
      toast.success(t('Signed in'))
    } catch (error) {
      // eslint-disable-next-line no-console
      console.error('2FA verification error:', error)
      const errorMessage =
        error instanceof Error ? error.message : t('Verification failed')
      toast.error(errorMessage)
    } finally {
      setIsLoading(false)
    }
  }

  function handleToggleMode() {
    setUseBackupCode(!useBackupCode)
    form.setValue('otp', '')
  }

  function handleBackToLogin() {
    finishLoginFlow()
    redirectToLogin()
  }

  function finishLoginFlow() {
    sessionStorage.removeItem('pending_login_flow_token')
    sessionStorage.removeItem('pending_login_challenge')
    sessionStorage.removeItem('pending_login_redirect_to')
  }

  function getPendingRedirect(): string | undefined {
    return sessionStorage.getItem('pending_login_redirect_to') || undefined
  }

  async function handlePasskeyVerification() {
    const flowToken = sessionStorage.getItem('pending_login_flow_token')
    if (!flowToken) {
      toast.error(t('Verification flow expired'))
      redirectToLogin()
      return
    }

    setIsLoading(true)
    try {
      if (!(await isPasskeySupported())) {
        throw new Error(t('Passkey is not supported on this device'))
      }

      const begin = await beginLoginVerification(flowToken)
      if (!begin.success || !begin.data?.flow_token) {
        if (
          isFlowExpiredResponse(begin as { code?: unknown; message?: unknown })
        ) {
          toast.error(t('Verification flow expired'))
          finishLoginFlow()
          redirectToLogin()
          return
        }
        throw new Error(begin.message || t('Verification failed'))
      }

      const credential = (await navigator.credentials.get({
        publicKey: prepareCredentialRequestOptions(
          begin.data.options ?? begin.data
        ),
      })) as PublicKeyCredential | null
      if (!credential) {
        toast.info(t('Passkey verification was cancelled'))
        return
      }

      const assertion = buildAssertionResult(credential)
      if (!assertion) {
        throw new Error(t('Invalid Passkey response'))
      }

      const finish = await finishLoginVerification(
        flowToken,
        begin.data.flow_token,
        assertion
      )
      if (!finish.success || !finish.data) {
        if (
          isFlowExpiredResponse(finish as { code?: unknown; message?: unknown })
        ) {
          toast.error(t('Verification flow expired'))
          finishLoginFlow()
          redirectToLogin()
          return
        }
        throw new Error(finish.message || t('Verification failed'))
      }

      finishLoginFlow()
      await handleLoginSuccess(finish.data, getPendingRedirect())
      toast.success(t('Signed in with Passkey'))
    } catch (error) {
      if (error instanceof DOMException && error.name === 'NotAllowedError') {
        toast.info(t('Passkey login was cancelled or timed out'))
      } else {
        toast.error(
          error instanceof Error ? error.message : t('Verification failed')
        )
      }
    } finally {
      setIsLoading(false)
    }
  }

  const isFormValid = useBackupCode
    ? otp.length >= BACKUP_CODE_LENGTH
    : otp.length >= OTP_LENGTH

  return (
    <Form {...form}>
      <form
        onSubmit={form.handleSubmit(onSubmit)}
        className={cn('grid gap-4', className)}
        {...props}
      >
        <FormField
          control={form.control}
          name='otp'
          render={({ field }) => (
            <FormItem>
              <FormLabel>
                {useBackupCode ? t('Backup Code') : t('Verification Code')}
              </FormLabel>
              <FormControl>
                {useBackupCode ? (
                  <Input
                    placeholder={t('Enter backup code (e.g., CAWD-OQDV)')}
                    {...field}
                    maxLength={BACKUP_CODE_LENGTH}
                    autoComplete='off'
                    className='font-mono uppercase'
                    onChange={(e) => {
                      const formatted = formatBackupCode(e.target.value)
                      field.onChange(formatted)
                    }}
                  />
                ) : (
                  <InputOTP
                    maxLength={OTP_LENGTH}
                    {...field}
                    containerClassName='justify-between sm:[&>[data-slot="input-otp-group"]>div]:w-12'
                  >
                    <InputOTPGroup>
                      <InputOTPSlot index={0} />
                      <InputOTPSlot index={1} />
                    </InputOTPGroup>
                    <InputOTPSeparator />
                    <InputOTPGroup>
                      <InputOTPSlot index={2} />
                      <InputOTPSlot index={3} />
                    </InputOTPGroup>
                    <InputOTPSeparator />
                    <InputOTPGroup>
                      <InputOTPSlot index={4} />
                      <InputOTPSlot index={5} />
                    </InputOTPGroup>
                  </InputOTP>
                )}
              </FormControl>
              <FormDescription className='text-muted-foreground text-xs'>
                {useBackupCode
                  ? t('Each backup code can only be used once.')
                  : t('Verification code updates every 30 seconds.')}
              </FormDescription>
              <FormMessage />
            </FormItem>
          )}
        />

        <Button
          type='submit'
          className='mt-2 w-full'
          disabled={!isFormValid || isLoading}
        >
          {isLoading ? <Loader2 className='h-4 w-4 animate-spin' /> : null}
          {t('Verify and Sign In')}
        </Button>

        {passkeyAvailable && (
          <Button
            type='button'
            variant='outline'
            className='w-full justify-center gap-2'
            disabled={isLoading}
            onClick={handlePasskeyVerification}
          >
            <KeyRound className='h-4 w-4' />
            {t('Sign in with Passkey')}
          </Button>
        )}

        <div className='flex items-center justify-center gap-2 text-sm'>
          <Button
            type='button'
            variant='link'
            size='sm'
            className='text-primary h-auto p-0'
            onClick={handleToggleMode}
          >
            {useBackupCode ? t('Use authenticator code') : t('Use backup code')}
          </Button>
          <span className='text-muted-foreground'>·</span>
          <Button
            type='button'
            variant='link'
            size='sm'
            className='text-primary h-auto p-0'
            onClick={handleBackToLogin}
          >
            {t('Back to login')}
          </Button>
        </div>
      </form>
    </Form>
  )
}
