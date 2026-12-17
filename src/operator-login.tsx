import { PasswordRecovery } from './password-recovery'
import './operator-login.css'
import { useEffect, useState, type FormEvent, type ReactNode } from 'react'
import { confirmSignIn, getCurrentUser, signIn, signOut } from 'aws-amplify/auth'

export function OperatorLogin({ children, guest }: { children: (logout: () => void) => ReactNode; guest: (signIn: () => void) => ReactNode }) {
  const [recovering,setRecovering] = useState(false)
  const [showSignIn, setShowSignIn] = useState(false)
  const [invite, setInvite] = useState(false)
  const [visible, setVisible] = useState(false)
  const [privateEntry, setPrivateEntry] = useState(false)
  const [ready, setReady] = useState(false)
  const [loggedIn, setLoggedIn] = useState(false)
  const [email, setEmail] = useState('')
  const [step, setStep] = useState('SIGN_IN')
  const [answer, setAnswer] = useState('')
  const [setupUri, setSetupUri] = useState('')
  const [setupKey, setSetupKey] = useState('')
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
      let next = result.nextStep
      if (next.signInStep === 'CONTINUE_SIGN_IN_WITH_MFA_SETUP_SELECTION' && next.allowedMFATypes?.includes('TOTP')) {
        next = (await confirmSignIn({ challengeResponse: 'TOTP' })).nextStep
      }
      setAnswer('')
      setVisible(false)
      setPrivateEntry(false)
      setLoggedIn(next.signInStep === 'DONE')
      setStep(next.signInStep)
      if (next.signInStep === 'CONTINUE_SIGN_IN_WITH_TOTP_SETUP') {
        setSetupKey(next.totpSetupDetails.sharedSecret)
        setSetupUri(next.totpSetupDetails.getSetupUri('Overnight Desk', email.trim()).toString())
      } else {
        setSetupUri('')
        setSetupKey('')
      }
    } catch {
      setError('Sign-in could not be completed. Check your details and try again.')
    } finally {
      setBusy(false)
    }
  }
  if (!ready) return <main className="shell offline">Checking session…</main>
  if (loggedIn) return children(() => {
    void signOut().then(() => { setLoggedIn(false); setShowSignIn(false); setInvite(false); reset() })
  })
  if (!showSignIn) return guest(() => setShowSignIn(true))
  const initial = step === 'SIGN_IN'
  const password = initial || step === 'CONFIRM_SIGN_IN_WITH_NEW_PASSWORD_REQUIRED'
  const title = initial ? invite ? 'Set up your account' : 'Welcome back' :
    password ? 'Choose a password' : setupUri ? 'Set up your authenticator' : 'Verify your identity'
  function reset() {
    setStep('SIGN_IN')
    setSetupKey('')
    setSetupUri('')
    setAnswer('')
    setVisible(false)
    setError('')
    setPrivateEntry(false)
  }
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
      {recovering ? <PasswordRecovery initialEmail={email} onBack={() => setRecovering(false)}/> : <form onSubmit={submit} key={step}>
        <button type="button" disabled={busy} onClick={() => { reset(); setInvite(false); setShowSignIn(false) }}>← Back</button>
        <h1>{title}</h1>
        <p>{initial ? invite ? 'Enter your invited email and temporary password.' : 'Sign in to Overnight Desk Live.' :
          password ? 'Create a new password for your desk.' : setupUri ? 'Add Overnight Desk as a time-based account, then enter the six-digit code.' : 'Enter the six-digit code from your authenticator.'}</p>
        {initial && <label>Email address
          <input type="email" autoComplete="username" placeholder="you@company.com" value={email} onChange={e => setEmail(e.target.value)} required/>
        </label>}
        {setupUri && <section>
          <a href={setupUri}>Open authenticator app ↗</a>
          <details><summary>Enter a setup key manually</summary><code>{setupKey}</code></details>
        </section>}
        <label htmlFor="operator-answer">{initial ? invite ? 'Temporary password' : 'Password' : password ? 'New password' : 'Authenticator code'}</label>
        <div className="operator-field">
          <input id="operator-answer" type={password && !visible ? 'password' : 'text'}
            autoComplete={initial ? 'current-password' : password ? 'new-password' : 'one-time-code'}
            placeholder={password ? 'Enter your password' : '000000'}
            onFocus={() => setPrivateEntry(true)} onBlur={() => setPrivateEntry(false)}
            inputMode={password ? undefined : 'numeric'} value={answer} onChange={e => setAnswer(e.target.value)} required/>
          {password && <button type="button" aria-label={visible ? 'Hide password' : 'Show password'} onClick={() => setVisible(!visible)}>
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true">
              <path d="M2 12Q12 -3 22 12Q12 27 2 12Z"/><circle cx="12" cy="12" r="3"/>{visible && <path d="M3 3L21 21"/>}
            </svg>
          </button>}
        </div>
        {error && <p role="alert">{error}</p>}
        <button className="operator-submit" disabled={busy}>{busy ? 'Please wait…' : initial && !invite ? 'Sign in' : 'Continue'} <span>→</span></button>
        {initial && !invite && window.PublicKeyCredential && <button type="button" disabled={busy} onClick={async()=>{
          if(!email.trim()){setError('Enter your email address first.');return}
          setBusy(true);setError('')
          try {
            const result=await signIn({username:email.trim(),options:{authFlowType:'USER_AUTH',preferredChallenge:'WEB_AUTHN'}})
            if(result.isSignedIn){reset();setLoggedIn(true)}
            else setError('Passkey unavailable. Continue with your password.')
          }catch{setError('Passkey sign-in could not be completed. Continue with your password.')}
          finally{setBusy(false)}
        }}>Sign in with a passkey</button>}
        {initial && !invite && <button type="button" disabled={busy} onClick={()=>{reset();setRecovering(true)}}>Forgot password?</button>}
        <footer>{initial && (invite ? 'Already set up? ' : 'Have an invitation? ')}
          <button type="button" disabled={busy} onClick={() => { reset(); if (initial) setInvite(!invite) }}>
            {initial ? invite ? 'Sign in' : 'Sign up' : 'Start over'}
          </button>
        </footer>
      </form>}
    </div>
  </main>
}
