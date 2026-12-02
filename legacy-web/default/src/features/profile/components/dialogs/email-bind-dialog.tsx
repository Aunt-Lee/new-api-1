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
import { toast } from 'sonner'

import { Dialog } from '@/components/dialog'
import { Button } from '@/components/ui/button'
import { useRequestProof } from '@/features/auth/secure-verification'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { useCountdown } from '@/hooks/use-countdown'

import {
  bindEmail,
  resendEmailBinding,
  startEmailBinding,
} from '../../api'

interface EmailBindingFlowResponse {
  flow_token?: string
  old_email_required?: boolean
  resend_at?: number
}

// ============================================================================
// Email Bind Dialog Component
// ============================================================================

interface EmailBindDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  currentEmail?: string
  onSuccess: () => void
}

export function EmailBindDialog({
  open,
  onOpenChange,
  currentEmail,
  onSuccess,
}: EmailBindDialogProps) {
  const { t } = useTranslation()
  const requestProof = useRequestProof()
  const [loading, setLoading] = useState(false)
  const [sendingCode, setSendingCode] = useState(false)
  const [email, setEmail] = useState('')
  const [code, setCode] = useState('')
  const [flowToken, setFlowToken] = useState('')
  const [oldEmailRequired, setOldEmailRequired] = useState(false)
  const [oldCode, setOldCode] = useState('')
  const {
    secondsLeft,
    isActive,
    start: startCountdown,
    reset: resetCountdown,
  } = useCountdown({
    initialSeconds: 60,
  })

  const applyFlow = (response: EmailBindingFlowResponse) => {
    if (!response.flow_token) {
      throw new Error(t('Verification flow expired'))
    }
    setFlowToken(response.flow_token)
    setOldEmailRequired(Boolean(response.old_email_required))
    setCode('')
    setOldCode('')
    const wait = response.resend_at
      ? Math.max(1, Math.ceil(response.resend_at - Date.now() / 1000))
      : 60
    startCountdown(wait)
  }

  const handleSendCode = async () => {
    if (!email || !email.includes('@')) {
      toast.error(t('Please enter a valid email address'))
      return
    }

    try {
      setSendingCode(true)
      const normalizedEmail = email.trim().toLowerCase()
      const proof = await requestProof({
        scope: 'account.binding.bind',
        context: { provider: 'email', email: normalizedEmail },
      })
      if (!proof) return

      const response = await startEmailBinding(
        normalizedEmail,
        proof.proof_token
      )
      if (!response.success) {
        toast.error(response.message || t('Failed to send verification code'))
        return
      }
      applyFlow((response.data ?? {}) as EmailBindingFlowResponse)
      toast.success(t('Verification code sent! Please check your email.'))
    } catch (error) {
      toast.error(
        error instanceof Error
          ? error.message
          : t('Failed to send verification code')
      )
    } finally {
      setSendingCode(false)
    }
  }

  const handleResend = async () => {
    if (!flowToken) return
    try {
      setSendingCode(true)
      const response = await resendEmailBinding(flowToken)
      if (!response.success) {
        toast.error(response.message || t('Failed to send verification code'))
        return
      }
      applyFlow((response.data ?? {}) as EmailBindingFlowResponse)
      toast.success(t('Verification code sent! Please check your email.'))
    } catch (error) {
      toast.error(
        error instanceof Error
          ? error.message
          : t('Failed to send verification code')
      )
    } finally {
      setSendingCode(false)
    }
  }

  const resetForm = () => {
    setEmail('')
    setCode('')
    setOldCode('')
    setFlowToken('')
    setOldEmailRequired(false)
    resetCountdown()
  }

  const handleBind = async () => {
    if (!flowToken) {
      toast.error(t('Verification flow expired'))
      return
    }
    if (!code.trim()) {
      toast.error(t('Please enter email and verification code'))
      return
    }
    if (oldEmailRequired && !oldCode.trim()) {
      toast.error(t('Please enter the verification code'))
      return
    }

    try {
      setLoading(true)
      const response = await bindEmail(
        flowToken,
        code.trim(),
        oldEmailRequired ? oldCode.trim() : ''
      )

      if (response.success) {
        toast.success(t('Email bound successfully!'))
        onOpenChange(false)
        onSuccess()
        resetForm()
      } else {
        toast.error(response.message || t('Failed to bind email'))
      }
    } catch (_error) {
      toast.error(t('Failed to bind email'))
    } finally {
      setLoading(false)
    }
  }

  const handleOpenChange = (open: boolean) => {
    if (!loading) {
      onOpenChange(open)
      if (!open) resetForm()
    }
  }

  const getSendButtonLabel = () => {
    if (isActive) {
      return t('Resend in {{seconds}}s', { seconds: secondsLeft })
    }
    if (sendingCode) return t('Sending...')
    if (flowToken) return t('Resend codes')
    return t('Send')
  }

  return (
    <Dialog
      open={open}
      onOpenChange={handleOpenChange}
      title={t('Bind Email')}
      description={
        currentEmail
          ? t('Current email: {{email}}. Enter a new email to change.', {
              email: currentEmail,
            })
          : t('Bind an email address to your account.')
      }
      contentClassName='sm:max-w-md'
      contentHeight='auto'
      bodyClassName='space-y-4'
      footer={
        <>
          <Button
            type='button'
            variant='outline'
            onClick={() => handleOpenChange(false)}
            disabled={loading}
          >
            {t('Cancel')}
          </Button>
          <Button
            type='button'
            onClick={handleBind}
            disabled={
              loading ||
              !flowToken ||
              !code.trim() ||
              (oldEmailRequired && !oldCode.trim())
            }
          >
            {loading && <Loader2 className='mr-2 h-4 w-4 animate-spin' />}
            {loading ? t('Binding...') : t('Bind Email')}
          </Button>
        </>
      }
    >
      <div className='space-y-4 py-4'>
        <div className='space-y-2'>
          <Label htmlFor='email'>{t('Email Address')}</Label>
          <Input
            id='email'
            type='email'
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder={t('Enter your email')}
            disabled={loading}
          />
        </div>

        <div className='space-y-2'>
          <Label htmlFor='code'>{t('Verification Code')}</Label>
          <div className='flex gap-2'>
            <Input
              id='code'
              value={code}
              onChange={(e) => setCode(e.target.value)}
              placeholder={t('Enter code')}
              disabled={loading}
              maxLength={6}
            />
            <Button
              type='button'
              variant='outline'
              onClick={flowToken ? handleResend : handleSendCode}
              disabled={sendingCode || isActive || !email}
            >
              {getSendButtonLabel()}
            </Button>
          </div>
        </div>

        {oldEmailRequired && (
          <div className='space-y-2'>
            <Label htmlFor='oldCode'>{t('Verification Code')}</Label>
            <p className='text-muted-foreground text-xs'>
              {currentEmail
                ? t('Current email: {{email}}. Enter a new email to change.', {
                    email: currentEmail,
                  })
                : t('Please enter the verification code')}
            </p>
            <Input
              id='oldCode'
              value={oldCode}
              onChange={(e) => setOldCode(e.target.value)}
              placeholder={t('Enter code')}
              disabled={loading}
              maxLength={6}
            />
          </div>
        )}
      </div>
    </Dialog>
  )
}
