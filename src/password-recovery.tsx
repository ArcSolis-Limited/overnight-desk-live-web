import { confirmResetPassword, resetPassword } from 'aws-amplify/auth'
import { useState, type FormEvent } from 'react'

export function PasswordRecovery({ initialEmail, onBack }: { initialEmail: string; onBack: () => void }) {
  const [email, setEmail] = useState(initialEmail)
  const [step, setStep] = useState<'request' | 'code' | 'done'>('request')
  const [code, setCode] = useState('')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function submit(event: FormEvent) {
    event.preventDefault()
    setBusy(true)
    setError('')
    try {
      if (step === 'request') {
        try {
          const result = await resetPassword({ username: email.trim() })
          setStep(result.isPasswordReset ? 'done' : 'code')
        } catch (failure) {
          if (!(failure instanceof Error) || !['UserNotFoundException', 'InvalidParameterException'].includes(failure.name)) throw failure
          setStep('code')
        }
      } else {
        await confirmResetPassword({ username: email.trim(), confirmationCode: code.trim(), newPassword: password })
        setCode('')
        setPassword('')
        setStep('done')
      }
    } catch {
      setError(step === 'request' ? 'Unable to request a code right now. Try again later.' : 'Unable to reset your password. Check the code and choose a password that meets the account rules.')
    } finally { setBusy(false) }
  }

  return <form onSubmit={submit}>
    <h1>Reset password</h1>
    {step === 'done' ? <p role="status">Password reset. Sign in with your new password.</p> : <>
      {step === 'request' ? <label>Email address
        <input type="email" autoComplete="username" required value={email} onChange={event => setEmail(event.target.value)}/>
      </label> : <>
        <p>If your account has a verified recovery email, enter the code sent to it.</p>
        <label>Verification code<input required autoComplete="one-time-code" inputMode="numeric" value={code} onChange={event => setCode(event.target.value)}/></label>
        <label>New password<input required type="password" autoComplete="new-password" value={password} onChange={event => setPassword(event.target.value)}/></label>
      </>}
      {error && <p role="alert">{error}</p>}
      <button className="operator-submit" disabled={busy}>{step === 'request' ? 'Send reset code' : 'Reset password'}</button>
    </>}
    <footer><button type="button" onClick={onBack} disabled={busy}>Back to sign in</button></footer>
  </form>
}
