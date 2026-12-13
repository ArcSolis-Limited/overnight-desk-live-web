import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { confirmSignIn, confirmSignUp, fetchAuthSession, resendSignUpCode, signIn, signOut as signOutUser, signUp } from 'aws-amplify/auth'
import { Button, Input, Label, ThemeSwitcher, type ThemePreference } from './ui'
import { readPreference, writePreference } from './workspace'

type Screen = 'signIn' | 'signUp' | 'verifyEmail' | 'otp' | 'loading'

const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

function passwordProblem(value: string): string {
  if (value.length < 12) return 'Use at least 12 characters.'
  if (!/[a-z]/.test(value) || !/[A-Z]/.test(value) || !/[0-9]/.test(value) || !/[^A-Za-z0-9]/.test(value)) {
    return 'Include uppercase, lowercase, a number and a symbol.'
  }
  return ''
}

function errorMessage(error: unknown, fallback: string): string {
  const name = (error as { name?: string } | null)?.name ?? ''
  if (name === 'UsernameExistsException') return 'An account with this email already exists. Sign in instead.'
  if (name === 'InvalidPasswordException') return 'That password does not meet the requirements. Use at least 12 characters with uppercase, lowercase, a number and a symbol.'
  if (name === 'CodeMismatchException') return 'That code does not match. Check the code in your email and try again.'
  if (name === 'ExpiredCodeException') return 'That code has expired. Sign in again to request a new one.'
  if (name === 'LimitExceededException' || name === 'TooManyRequestsException') return 'Too many attempts. Wait a minute and try again.'
  if (name === 'NotAuthorizedException') {
    return fallback === 'signIn' ? 'Incorrect email or password.' : 'That code does not match. Check the code in your email and try again.'
  }
  if (name === 'UserNotConfirmedException') return 'Please verify your email before signing in.'
  return fallback === 'signIn' ? 'Sign-in failed. Check your details and try again.' : fallback
}

function useAuthTheme() {
  const [preference, setPreference] = useState<ThemePreference>(() => {
    const saved = readPreference('overnight-theme')
    return saved === 'light' || saved === 'system' ? saved : 'dark'
  })
  const [systemDark, setSystemDark] = useState(() => matchMedia('(prefers-color-scheme: dark)').matches)
  useEffect(() => {
    const media = matchMedia('(prefers-color-scheme: dark)')
    const update = () => setSystemDark(media.matches)
    media.addEventListener('change', update)
    return () => media.removeEventListener('change', update)
  }, [])
  const theme = preference === 'system' ? (systemDark ? 'dark' : 'light') : preference
  useEffect(() => { document.documentElement.dataset.theme = theme }, [theme])
  return {
    preference,
    choose: (next: ThemePreference) => { setPreference(next); writePreference('overnight-theme', next) },
  }
}

function Field({ id, label, children }: { id: string; label: string; children: ReactNode }) {
  return <div className="auth-field"><Label htmlFor={id}>{label}</Label>{children}</div>
}

function AuthLoading() {
  return <main className="auth-page"><div className="auth-body"><section className="auth-card"><p className="auth-loading-text">Checking your session…</p></section></div></main>
}

function AuthScreen({ onSuccess }: { onSuccess: () => void }) {
  const [mode, setMode] = useState<Screen>('signIn')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [code, setCode] = useState('')
  const [pendingEmail, setPendingEmail] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [showPassword, setShowPassword] = useState(false)
  const [resendCooldown, setResendCooldown] = useState(0)
  const [notice, setNotice] = useState('')
  const { preference, choose } = useAuthTheme()
  const codeRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (mode === 'verifyEmail' || mode === 'otp') codeRef.current?.focus()
  }, [mode])

  useEffect(() => {
    if (resendCooldown <= 0) return
    const timer = setTimeout(() => setResendCooldown(value => Math.max(0, value - 1)), 1000)
    return () => clearTimeout(timer)
  }, [resendCooldown])

  const activeEmail = mode === 'verifyEmail' || mode === 'otp' ? pendingEmail : email.trim()

  async function enterDashboard() {
    const session = await fetchAuthSession()
    if (!session.tokens?.accessToken) throw new Error('Sign-in did not return a session.')
    onSuccess()
  }

  function resetPassword() {
    setPassword('')
    setConfirmPassword('')
  }

  async function submitSignIn(event: FormEvent) {
    event.preventDefault()
    setError('')
    if (!emailPattern.test(email.trim())) { setError('Enter a valid email address.'); return }
    setBusy(true)
    try {
      const result = await signIn({ username: email.trim(), password, options: { authFlowType: 'CUSTOM_WITH_SRP' } })
      if (result.isSignedIn) {
        await enterDashboard()
        return
      }
      const step = result.nextStep?.signInStep
      if (step === 'CONFIRM_SIGN_IN_WITH_CUSTOM_CHALLENGE') {
        setPendingEmail(email.trim())
        setCode('')
        setMode('otp')
      } else if (step === 'CONFIRM_SIGN_UP') {
        setPendingEmail(email.trim())
        setCode('')
        setMode('verifyEmail')
      } else if (step === 'CONFIRM_SIGN_IN_WITH_NEW_PASSWORD_REQUIRED') {
        setError('This account needs a password change. Contact the desk administrator.')
      } else {
        setError('Sign-in is not complete. Please try again.')
      }
    } catch (err) {
      setError(errorMessage(err, 'signIn'))
    } finally {
      setBusy(false)
    }
  }

  async function submitSignUp(event: FormEvent) {
    event.preventDefault()
    setError('')
    if (!emailPattern.test(email.trim())) { setError('Enter a valid email address.'); return }
    const problem = passwordProblem(password)
    if (problem) { setError(problem); return }
    if (password !== confirmPassword) { setError('Passwords do not match.'); return }
    setBusy(true)
    try {
      const result = await signUp({ username: email.trim(), password })
      const step = result.nextStep.signUpStep
      if (step === 'CONFIRM_SIGN_UP') {
        setPendingEmail(email.trim())
        setCode('')
        setMode('verifyEmail')
      } else if (step === 'COMPLETE_AUTO_SIGN_IN') {
        const auto = await signIn({ username: email.trim(), password, options: { authFlowType: 'CUSTOM_WITH_SRP' } })
        if (auto.isSignedIn) {
          await enterDashboard()
          return
        }
        if (auto.nextStep.signInStep === 'CONFIRM_SIGN_IN_WITH_CUSTOM_CHALLENGE') {
          setPendingEmail(email.trim())
          setCode('')
          setMode('otp')
        } else {
          setError('Account created. Sign in to continue.')
        }
      } else {
        setError('Account created. Check your email to continue.')
      }
    } catch (err) {
      if ((err as { name?: string })?.name === 'UsernameExistsException') {
        setError('An account with this email already exists. Sign in instead.')
        setMode('signIn')
      } else {
        setError(errorMessage(err, 'Could not create the account.'))
      }
    } finally {
      setBusy(false)
    }
  }

  async function submitCode(event: FormEvent) {
    event.preventDefault()
    setError('')
    if (!/^\d{6}$/.test(code.trim())) { setError('Enter the 6-digit code from your email.'); return }
    setBusy(true)
    try {
      if (mode === 'verifyEmail') {
        await confirmSignUp({ username: pendingEmail, confirmationCode: code.trim() })
        const result = await signIn({ username: pendingEmail, password, options: { authFlowType: 'CUSTOM_WITH_SRP' } })
        if (result.isSignedIn) {
          await enterDashboard()
          return
        }
        const step = result.nextStep?.signInStep
        if (step === 'CONFIRM_SIGN_IN_WITH_CUSTOM_CHALLENGE') {
          setPendingEmail(pendingEmail)
          setCode('')
          setMode('otp')
        } else if (step === 'CONFIRM_SIGN_UP') {
          setCode('')
          setMode('verifyEmail')
        } else {
          setError('Email verified, but sign-in is not complete. Please try again.')
        }
      } else {
        const result = await confirmSignIn({ challengeResponse: code.trim() })
        if (result.isSignedIn) {
          await enterDashboard()
          return
        }
        const step = result.nextStep?.signInStep
        if (step === 'CONFIRM_SIGN_IN_WITH_CUSTOM_CHALLENGE') {
          setError('That code was not accepted. Check the code in your email and try again.')
        } else {
          setError('Sign-in is not complete. Please try again.')
        }
      }
    } catch (err) {
      setError(errorMessage(err, mode === 'verifyEmail' ? 'That code does not match. Check the code in your email and try again.' : 'That code does not match. Check the code in your email and try again.'))
    } finally {
      setBusy(false)
    }
  }

  async function resendVerification() {
    setError('')
    setNotice('')
    if (busy) return
    setBusy(true)
    try {
      await resendSignUpCode({ username: pendingEmail })
      setCode('')
      setResendCooldown(30)
      setNotice('New code sent. Check your email.')
    } catch (err) {
      const name = (err as { name?: string } | null)?.name ?? ''
      setNotice('')
      setError(name === 'LimitExceededException' || name === 'TooManyRequestsException'
        ? 'Too many requests. Wait a minute and try again.'
        : 'Could not resend the code. Try again in a moment.')
    } finally {
      setBusy(false)
    }
  }

  async function resendSignInCode() {
    setError('')
    setNotice('')
    if (busy) return
    setBusy(true)
    try {
      const result = await signIn({ username: pendingEmail, password, options: { authFlowType: 'CUSTOM_WITH_SRP' } })
      if (result.isSignedIn) {
        await enterDashboard()
        return
      }
      const step = result.nextStep?.signInStep
      if (step === 'CONFIRM_SIGN_IN_WITH_CUSTOM_CHALLENGE') {
        setCode('')
        setResendCooldown(30)
        setNotice('New sign-in code sent. Check your email.')
      } else if (step === 'CONFIRM_SIGN_UP') {
        setPendingEmail(pendingEmail)
        setMode('verifyEmail')
      } else {
        setError('Sign-in is not complete. Please try again.')
      }
    } catch (err) {
      const name = (err as { name?: string } | null)?.name ?? ''
      setNotice('')
      setError(name === 'LimitExceededException' || name === 'TooManyRequestsException'
        ? 'Too many requests. Wait a minute and try again.'
        : 'Could not resend the sign-in code. Try again in a moment.')
    } finally {
      setBusy(false)
    }
  }

  function chooseMode(next: Screen) {
    setError('')
    setNotice('')
    setResendCooldown(0)
    setCode('')
    if (next === 'signIn') { resetPassword(); setMode('signIn') }
    else if (next === 'signUp') { resetPassword(); setMode('signUp') }
    else if (next === 'verifyEmail') { setPendingEmail(activeEmail); setMode('verifyEmail') }
    else if (next === 'otp') { setPendingEmail(activeEmail); setMode('otp') }
  }

  const title = mode === 'signIn' ? 'Welcome back' : mode === 'signUp' ? 'Create your account' : mode === 'verifyEmail' ? 'Verify your email' : 'One more step'
  const subtitle = mode === 'signIn'
    ? 'Sign in to the Overnight Desk.'
    : mode === 'signUp'
      ? 'Third-party access. We will email you a verification code, then a sign-in code.'
      : mode === 'verifyEmail'
        ? `We sent a 6-digit code to ${activeEmail}.`
        : `Enter the 6-digit code we sent to ${activeEmail}.`

  return <main className="auth-page">
    <div className="auth-top">
      <a className="brand" href="#"><span aria-hidden="true" className="brand-icon">◒</span><span>Overnight Desk <small>LIVE</small></span></a>
      <ThemeSwitcher value={preference} onChange={choose} />
    </div>
    <div className="auth-body">
      <section className="auth-card" aria-labelledby="auth-title">
        <>
          <h1 id="auth-title">{title}</h1>
          <p>{subtitle}</p>
          {error && <p className="form-error auth-error" role="alert">{error}</p>}
          {mode === 'signIn' && <form onSubmit={submitSignIn}>
            <Field id="auth-email" label="Email">
              <Input id="auth-email" name="email" type="email" autoComplete="email" inputMode="email"
                value={email} onChange={event => setEmail(event.target.value)} placeholder="you@arc-solis.com"
                disabled={busy} autoFocus required />
            </Field>
            <Field id="auth-password" label="Password">
              <div className="auth-password">
                <Input id="auth-password" name="password" type={showPassword ? 'text' : 'password'} autoComplete="current-password"
                  value={password} onChange={event => setPassword(event.target.value)} disabled={busy} required />
                <button type="button" className="auth-toggle" onClick={() => setShowPassword(value => !value)} aria-label={showPassword ? 'Hide password' : 'Show password'}>
                  {showPassword ? 'Hide' : 'Show'}
                </button>
              </div>
            </Field>
            <Button type="submit" className="auth-submit" disabled={busy}>{busy ? 'Signing in…' : 'Sign in'}</Button>
          </form>}
          {mode === 'signUp' && <form onSubmit={submitSignUp}>
            <Field id="auth-email" label="Email">
              <Input id="auth-email" name="email" type="email" autoComplete="email" inputMode="email"
                value={email} onChange={event => setEmail(event.target.value)} placeholder="you@arc-solis.com"
                disabled={busy} autoFocus required />
            </Field>
            <Field id="auth-password" label="Password">
              <div className="auth-password">
                <Input id="auth-password" name="password" type={showPassword ? 'text' : 'password'} autoComplete="new-password"
                  value={password} onChange={event => setPassword(event.target.value)} disabled={busy} required />
                <button type="button" className="auth-toggle" onClick={() => setShowPassword(value => !value)} aria-label={showPassword ? 'Hide password' : 'Show password'}>
                  {showPassword ? 'Hide' : 'Show'}
                </button>
              </div>
            </Field>
            <Field id="auth-confirm-password" label="Confirm password">
              <div className="auth-password">
                <Input id="auth-confirm-password" name="confirm-password" type={showPassword ? 'text' : 'password'} autoComplete="new-password"
                  value={confirmPassword} onChange={event => setConfirmPassword(event.target.value)} disabled={busy} required />
                <button type="button" className="auth-toggle" onClick={() => setShowPassword(value => !value)} aria-label={showPassword ? 'Hide password' : 'Show password'}>
                  {showPassword ? 'Hide' : 'Show'}
                </button>
              </div>
            </Field>
            <Button type="submit" className="auth-submit" disabled={busy}>{busy ? 'Creating account…' : 'Create account'}</Button>
          </form>}
          {(mode === 'verifyEmail' || mode === 'otp') && <form onSubmit={submitCode}>
            <Field id="auth-code" label={mode === 'verifyEmail' ? 'Verification code' : 'Sign-in code'}>
              <Input id="auth-code" name="code" type="text" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6}
                value={code} onChange={event => setCode(event.target.value.replace(/\D/g, '').slice(0, 6))}
                disabled={busy} autoFocus ref={codeRef} required />
            </Field>
            <Button type="submit" className="auth-submit" disabled={busy}>{busy ? (mode === 'verifyEmail' ? 'Verifying…' : 'Signing in…') : (mode === 'verifyEmail' ? 'Verify and continue' : 'Sign in')}</Button>
          </form>}
          {(mode === 'verifyEmail' || mode === 'otp') && <div className="auth-resend">
            <button type="button" onClick={mode === 'verifyEmail' ? resendVerification : resendSignInCode}
              disabled={busy || resendCooldown > 0}>
              {resendCooldown > 0 ? `Resend in ${resendCooldown}s` : busy ? 'Please wait…' : mode === 'verifyEmail' ? 'Resend verification code' : 'Resend sign-in code'}
            </button>
          </div>}
          <div className="auth-foot">
            {mode === 'signIn' && <span>New here? <button type="button" onClick={() => chooseMode('signUp')}>Create an account</button></span>}
            {mode === 'signUp' && <span>Already have an account? <button type="button" onClick={() => chooseMode('signIn')}>Sign in</button></span>}
            {(mode === 'verifyEmail' || mode === 'otp') && <button type="button" onClick={() => chooseMode('signIn')}>Use a different email</button>}
          </div>
          <p className="auth-note">{notice || (mode === 'verifyEmail' || mode === 'otp' ? 'Codes are sent by email and expire after 10 minutes. Never share a code with anyone.' : 'New accounts must verify their email and enter a sign-in code sent by email. The existing operator account does not use the extra code.')}</p>
        </>
      </section>
    </div>
  </main>
}

export function AuthGate({ children }: { children: (signOut: () => Promise<void>) => ReactNode }) {
  const [state, setState] = useState<'loading' | 'signedIn' | 'signedOut'>('loading')

  useEffect(() => {
    let active = true
    void fetchAuthSession().then(session => {
      if (!active) return
      setState(session.tokens?.accessToken ? 'signedIn' : 'signedOut')
    }).catch(() => { if (active) setState('signedOut') })
    return () => { active = false }
  }, [])

  async function signOut() {
    await signOutUser()
    setState('signedOut')
  }

  if (state === 'loading') return <AuthLoading />
  if (state === 'signedIn') return <>{children(signOut)}</>
  return <AuthScreen onSuccess={() => setState('signedIn')} />
}