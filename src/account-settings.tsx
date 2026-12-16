import { useEffect, useState, type FormEvent } from 'react'
import {
  confirmUserAttribute, fetchAuthSession, fetchMFAPreference, fetchUserAttributes,
  sendUserAttributeVerificationCode, setUpTOTP, updateMFAPreference, verifyTOTPSetup
} from 'aws-amplify/auth'
import { deskRequest } from './desk-api'

const optionalMfa = import.meta.env.VITE_DESK_MFA_OPTIONAL === 'true'

export function AccountSettings({ signOut }: { signOut: () => void }) {
  const [totp, setTotp] = useState<boolean>()
  const [emailVerified, setEmailVerified] = useState<boolean>()
  const [setup, setSetup] = useState<{ secret: string; uri: string }>()
  const [verifyEmail, setVerifyEmail] = useState(false)
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    let active = true
    Promise.all([fetchMFAPreference(), fetchUserAttributes()]).then(([mfa, attributes]) => {
      if (active) { setTotp(Boolean(mfa.enabled?.includes('TOTP'))); setEmailVerified(attributes.email_verified === 'true') }
    }).catch(() => { if (active) setError('Unable to load account security settings.') })
    return () => { active = false }
  }, [])

  async function run(change: () => Promise<void>, success?: string) {
    setBusy(true); setError(''); setMessage('')
    try { await change(); if (success) setMessage(success) }
    catch (failure) { setError(failure instanceof Error ? failure.message : 'Unable to update account settings.') }
    finally { setBusy(false) }
  }

  async function recentSignIn() {
    const time = (await fetchAuthSession()).tokens?.accessToken.payload.auth_time
    if (typeof time !== 'number' || Date.now() / 1000 - time > 300) {
      throw new Error('Sign out and sign in again before changing this security setting.')
    }
  }

  function submitVerification(event: FormEvent<HTMLFormElement>, method: 'email' | 'totp') {
    event.preventDefault()
    const code = String(new FormData(event.currentTarget).get('code') ?? '').trim()
    void run(async () => {
      if (method === 'email') {
        await confirmUserAttribute({ userAttributeKey: 'email', confirmationCode: code })
        setEmailVerified(true); setVerifyEmail(false)
      } else {
        await verifyTOTPSetup({ code })
        await updateMFAPreference({ totp: 'PREFERRED' })
        setTotp(true); setSetup(undefined)
      }
    }, method === 'email' ? 'Recovery email verified.' : 'Authenticator verification enabled.')
  }

  function deleteAccount(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const confirmation = new FormData(event.currentTarget).get('confirmation')
    if (confirmation !== 'DELETE') { setError('Enter DELETE to confirm.'); return }
    void run(async () => {
      const result = await deskRequest<{ state: 'deleted' | 'review' }>(undefined, { action: 'delete-account', confirmation })
      if (result.state === 'deleted') signOut()
      else setMessage('Account deletion requested. Review is required before closing access to a managed wallet.')
    })
  }

  return <section className="wallet-panel desk-account-settings">
    <h2>Account security</h2>
    {message && <p role="status">{message}</p>}
    {error && <p role="alert">{error}</p>}
    <h3>Recovery email</h3>
    {emailVerified === true ? <p>Verified. You can receive password reset codes.</p> : emailVerified === false &&
      <button disabled={busy} onClick={() => void run(async () => {
        await sendUserAttributeVerificationCode({ userAttributeKey: 'email' })
        setVerifyEmail(true)
      }, 'Verification code sent.')}>Send verification code</button>}
    {verifyEmail && <form className="user-desk-form" onSubmit={event => submitVerification(event, 'email')}>
      <label>Email verification code<input name="code" autoComplete="one-time-code" inputMode="numeric" required/></label>
      <button disabled={busy}>Verify email</button>
    </form>}
    <h3>Two-factor authentication</h3>
    {totp === true && <p>Authenticator app enabled. {optionalMfa ? '' : 'Your account policy requires two-factor authentication.'}</p>}
    {totp === false && !setup && <button disabled={busy} onClick={() => void run(async () => {
      await recentSignIn()
      const details = await setUpTOTP()
      setSetup({ secret: details.sharedSecret, uri: details.getSetupUri('Overnight Desk').toString() })
    })}>Set up authenticator</button>}
    {totp && optionalMfa && <button disabled={busy} onClick={() => void run(async () => {
      await recentSignIn()
      await updateMFAPreference({ totp: 'DISABLED' })
      setTotp(false)
    }, 'Authenticator verification disabled.')}>Disable 2FA</button>}
    {setup && <>
      <a href={setup.uri}>Open authenticator app</a>
      <details><summary>Enter setup key manually</summary><code>{setup.secret}</code></details>
      <form className="user-desk-form" onSubmit={event => submitVerification(event, 'totp')}>
        <label>Authenticator code<input name="code" autoComplete="one-time-code" inputMode="numeric" required/></label>
        <button disabled={busy}>Enable 2FA</button>
      </form>
    </>}
    <h3>Delete account</h3>
    <p>Deletion requires a recent sign-in. A managed wallet requires account closure review before sign-in is removed.</p>
    <form className="user-desk-form" onSubmit={deleteAccount}>
      <label>Enter DELETE to confirm<input name="confirmation" autoComplete="off" required/></label>
      <button disabled={busy}>Request account deletion</button>
    </form>
  </section>
}
