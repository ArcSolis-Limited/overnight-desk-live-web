import { PasswordRecovery } from './password-recovery'
import './operator-login.css'
import { useEffect, useState, type FormEvent, type ReactNode } from 'react'
import { confirmSignIn, confirmSignUp, getCurrentUser, signIn, signOut, signUp } from 'aws-amplify/auth'

type Mode = 'signin' | 'signup' | 'confirm'

export function OperatorLogin({ children }: { children: (logout: () => void) => ReactNode }) {
  const [recovering, setRecovering] = useState(false)
  const [mode, setMode] = useState<Mode>('signin')
  const [visible, setVisible] = useState(false)
  const [privateEntry, setPrivateEntry] = useState(false)
  const [ready, setReady] = useState(false)
  const [loggedIn, setLoggedIn] = useState(false)
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [answer, setAnswer] = useState('')
  const [setupUri, setSetupUri] = useState('')
  const [setupKey, setSetupKey] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    void getCurrentUser().then(() => setLoggedIn(true)).catch(() => {}).finally(() => setReady(true))
  }, [])

  async function signInWithPassword() {
    const result = await signIn({ username: email.trim(), password: answer })
    let next = result.nextStep
    if (next.signInStep === 'CONTINUE_SIGN_IN_WITH_MFA_SETUP_SELECTION' && next.allowedMFATypes?.includes('TOTP')) {
      next = (await confirmSignIn({ challengeResponse: 'TOTP' })).nextStep
    }
    setAnswer('')
    setVisible(false)
    setPrivateEntry(false)
    setLoggedIn(next.signInStep === 'DONE')
    if (next.signInStep === 'CONTINUE_SIGN_IN_WITH_TOTP_SETUP') {
      setSetupKey(next.totpSetupDetails.sharedSecret)
      setSetupUri(next.totpSetupDetails.getSetupUri('Overnight Desk', email.trim()).toString())
    } else {
      setSetupUri('')
      setSetupKey('')
    }
  }

  async function submit(event: FormEvent) {
    event.preventDefault()
    setBusy(true)
    setError('')
    try {
      if (mode === 'signup') {
        const result = await signUp({ username: email.trim(), password, options: { userAttributes: { email: email.trim() } } })
        if (result.nextStep.signUpStep === 'CONFIRM_SIGN_UP') {
          setMode('confirm')
          setAnswer('')
        } else {
          await signInWithPassword()
        }
        return
      }
      if (mode === 'confirm') {
        await confirmSignUp({ username: email.trim(), confirmationCode: answer.trim() })
        await signInWithPassword()
        return
      }
      await signInWithPassword()
    } catch (failure) {
      const name = failure instanceof Error ? failure.name : ''
      if (mode === 'signup' && name === 'UsernameExistsException') {
        setError('An account with this email already exists. Sign in or reset your password.')
      } else if (mode === 'confirm') {
        setError('That code is invalid or has expired. Check the code and try again.')
      } else {
        setError('Sign-in could not be completed. Check your details and try again.')
      }
    } finally {
      setBusy(false)
    }
  }

  const reset = () => {
    setMode('signin')
    setAnswer('')
    setPassword('')
    setSetupKey('')
    setSetupUri('')
    setVisible(false)
    setError('')
    setPrivateEntry(false)
  }

  if (!ready) return <main className="shell offline">Checking session…</main>
  if (loggedIn) return children(() => {
    void signOut().then(() => { setLoggedIn(false); reset() })
  })

  const initial = mode === 'signin'
  const title = mode === 'signup' ? 'Create your desk' :
    mode === 'confirm' ? 'Confirm your email' :
      initial ? 'Welcome back' :
        setupUri ? 'Set up your authenticator' : 'Verify your identity'
  const subtitle = mode === 'signup'
    ? 'Create an account to get your own desk and wallet.'
    : mode === 'confirm'
      ? 'Enter the six-digit code sent to your email.'
      : initial ? 'Sign in to Overnight Desk Live.' :
        setupUri ? 'Add Overnight Desk as a time-based account, then enter the six-digit code.' : 'Enter the six-digit code from your authenticator.'

  return <main className="operator-page" onPointerMove={event => {
    event.currentTarget.style.setProperty('--look', (event.clientX / window.innerWidth - .5) * 7 + 'px')
    event.currentTarget.style.setProperty('--tilt', (event.clientY / window.innerHeight - .5) * 5 + 'px')
  }}>
    <div className="operator-card">
      <div className="night-scene">
        <strong><span>☾</span> Overnight Desk</strong>
        <div className="night-moon" aria-hidden="true"/>
        <div className="night-dune" aria-hidden="true"/>
        <div className={'night-crew' + (privateEntry || visible ? ' asleep' : '')} aria-hidden="true">
          {['violet','peach','mint'].map(name => <div key={name} className={name}>
            <div className="night-face"><i/><i/></div>
          </div>)}
        </div>
      </div>
      {recovering ? <PasswordRecovery initialEmail={email} onBack={() => setRecovering(false)}/> : <form onSubmit={submit} key={mode}>
        <h1>{title}</h1>
        <p>{subtitle}</p>
        {initial && <label>Email address
          <input type="email" autoComplete="username" placeholder="you@company.com" value={email} onChange={e => setEmail(e.target.value)} required/>
        </label>}
        {mode === 'signup' && <label>Password
          <input type={visible ? 'text' : 'password'} autoComplete="new-password" value={password} onChange={e => setPassword(e.target.value)} required minLength={8}/>
        </label>}
        {setupUri && <section>
          <a href={setupUri}>Open authenticator app ↗</a>
          <details><summary>Enter a setup key manually</summary><code>{setupKey}</code></details>
        </section>}
        {(mode === 'signin' || mode === 'confirm') && <label htmlFor="operator-answer">{mode === 'confirm' ? 'Verification code' : 'Password'}</label>}
        {(mode === 'signin' || mode === 'confirm') && <div className="operator-field">
          <input id="operator-answer" type={mode === 'signin' && !visible ? 'password' : 'text'}
            autoComplete={mode === 'signin' ? 'current-password' : 'one-time-code'}
            placeholder={mode === 'signin' ? 'Enter your password' : '000000'}
            onFocus={() => setPrivateEntry(true)} onBlur={() => setPrivateEntry(false)}
            inputMode={mode === 'signin' ? undefined : 'numeric'} value={answer} onChange={e => setAnswer(e.target.value)} required/>
          {mode === 'signin' && <button type="button" aria-label={visible ? 'Hide password' : 'Show password'} onClick={() => setVisible(!visible)}>
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true">
              <path d="M2 12Q12 -3 22 12Q12 27 2 12Z"/><circle cx="12" cy="12" r="3"/>{visible && <path d="M3 3L21 21"/>}
            </svg>
          </button>}
        </div>}
        {mode === 'signup' && <p className="operator-hint">Use 8+ characters with upper and lowercase letters, a number and a symbol.</p>}
        {error && <p role="alert">{error}</p>}
        <button className="operator-submit" disabled={busy}>{busy ? 'Please wait…' : mode === 'signup' ? 'Create account' : mode === 'confirm' ? 'Confirm and continue' : 'Sign in'} <span>→</span></button>
        {mode === 'signin' && <button type="button" className="operator-reset" disabled={busy} onClick={() => { reset(); setRecovering(true) }}>Forgot password?</button>}
        {mode === 'confirm' && <button type="button" className="operator-reset" disabled={busy} onClick={() => setMode('signup')}>Use a different email</button>}
        <footer>
          {mode === 'signin' ? 'New to Overnight Desk?' : mode === 'signup' ? 'Already have an account?' : 'Code not arriving?'}
          <button type="button" disabled={busy} onClick={() => {
            if (mode === 'signin') { reset(); setMode('signup') }
            else if (mode === 'signup') { reset(); setMode('signin') }
            else setMode('signin')
          }}>
            {mode === 'signin' ? 'Create an account' : mode === 'signup' ? 'Sign in' : 'Back to sign in'}
          </button>
        </footer>
      </form>}
    </div>
  </main>
}
