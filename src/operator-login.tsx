import { useEffect, useState, type FormEvent, type ReactNode } from 'react'
import { confirmSignIn, getCurrentUser, signIn, signOut } from 'aws-amplify/auth'

export function OperatorLogin({ children }: { children: (logout: () => void) => ReactNode }) {
  const [ready, setReady] = useState(false)
  const [loggedIn, setLoggedIn] = useState(false)
  const [email, setEmail] = useState('')
  const [step, setStep] = useState('SIGN_IN')
  const [answer, setAnswer] = useState('')
  const [setupUri, setSetupUri] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => {
    void getCurrentUser().then(() => setLoggedIn(true)).catch(() => {}).finally(() => setReady(true))
  }, [])
  async function submit(event: FormEvent) {
    event.preventDefault()
    setBusy(true)
    setError('')
    try {
      const result = step === 'SIGN_IN'
        ? await signIn({ username: email.trim(), password: answer })
        : await confirmSignIn({ challengeResponse: answer })
      const next = result.nextStep
      setAnswer('')
      setLoggedIn(result.isSignedIn)
      setStep(next.signInStep)
      if (next.signInStep === 'CONTINUE_SIGN_IN_WITH_TOTP_SETUP') {
        setSetupUri(next.totpSetupDetails.getSetupUri('Overnight Desk', email.trim()).toString())
      } else {
        setSetupUri('')
      }
    } catch {
      setError('Sign-in could not be completed. Check your details and try again.')
    } finally {
      setBusy(false)
    }
  }
  if (!ready) return <main className="shell offline">Checking session…</main>
  if (loggedIn) return children(() => {
    void signOut().then(() => { setLoggedIn(false); setStep('SIGN_IN'); setAnswer('') })
  })
  const initial = step === 'SIGN_IN'
  const password = initial || step === 'CONFIRM_SIGN_IN_WITH_NEW_PASSWORD_REQUIRED'
  return <main className="shell offline">
    <h1>Overnight Desk Live</h1>
    <p>Operator sign-in</p>
    <form onSubmit={submit} key={step}>
      {initial && <label>Email <input type="email" autoComplete="username" value={email} onChange={e => setEmail(e.target.value)} required/></label>}
      {setupUri && <p><a href={setupUri}>Open your authenticator app</a>, then enter its six-digit code.</p>}
      <label>{initial ? 'Password' : password ? 'New password' : 'Authenticator code'}
        <input type={password ? 'password' : 'text'} autoComplete={initial ? 'current-password' : password ? 'new-password' : 'one-time-code'}
          inputMode={password ? undefined : 'numeric'} value={answer} onChange={e => setAnswer(e.target.value)} required/>
      </label>
      <button disabled={busy}>{initial ? 'Sign in' : 'Continue'}</button>
      {!initial && <button type="button" onClick={() => { setStep('SIGN_IN'); setSetupUri(''); setAnswer('') }}>Start over</button>}
      {error && <p role="alert">{error}</p>}
    </form>
  </main>
}
