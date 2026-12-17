import { useEffect, useRef, useState } from 'react'
import { QRCodeSVG } from 'qrcode.react'
import { mfa, type State } from './mfa-client'
import './two-factor.css'

export function TwoFactor({ email }: {email:string}) {
  const [state, setState] = useState<State>()
  const [secret, setSecret] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [confirmDisable, setConfirmDisable] = useState(false)
  const revision = useRef(0)
  const pending = useRef(false)
  const locked = state?.mode !== 'OPTIONAL'
  const enabled = state?.mode === 'ON' || (state?.mode === 'OPTIONAL' && state.enabled)
  const help = state ? 'Your administrator has turned 2FA ' + state.mode.toLowerCase() + '. Contact your admin to change it.' : 'Checking administrator policy.'
  async function refresh() {
    const id = ++revision.current
    try {
      const next = await mfa()
      if (revision.current !== id) return
      setState(next)
      if (next.mode !== 'OPTIONAL') { setSecret(''); setConfirmDisable(false) }
    } catch {
      if (revision.current !== id) return
      setState(undefined); setSecret(''); setConfirmDisable(false)
      setError('Could not verify your 2FA policy. Refresh to retry.')
    }
  }
  useEffect(() => {
    const check = () => { if (!pending.current && !document.hidden) void refresh() }
    check()
    const timer = window.setInterval(check, 30000)
    window.addEventListener('focus', check)
    document.addEventListener('visibilitychange', check)
    return () => {
      ++revision.current
      window.clearInterval(timer)
      window.removeEventListener('focus', check)
      document.removeEventListener('visibilitychange', check)
    }
  }, [])
  async function change(action:'start'|'disable'|'verify', code?:string) {
    if (locked || pending.current) return
    pending.current = true
    ++revision.current
    setBusy(true); setError('')
    try {
      const result = await mfa<{secret?:string}>({action,code})
      setSecret(result.secret || '')
      setConfirmDisable(false)
    } catch (e) { setError(e instanceof Error ? e.message : 'Could not update 2FA.') }
    finally { await refresh(); pending.current=false; setBusy(false) }
  }
  return <section className="card od-mfa">
    <h2>Two-factor authentication</h2>
    <div className="od-mfa-line">
      <span>Authenticator app · {state ? enabled ? 'On' : 'Off' : 'Unavailable'}</span>
      <span className="od-policy" tabIndex={locked?0:undefined} aria-describedby={locked?'policy-hint':undefined}>
        <button type="button" role="switch" data-slot="switch" aria-label="Authenticator app"
          aria-checked={Boolean(enabled)} disabled={locked||busy||!!secret||confirmDisable}
          onClick={()=>enabled?setConfirmDisable(true):void change('start')}><span data-slot="switch-thumb"/></button>
        {locked&&<span id="policy-hint" role="tooltip">{help}</span>}
      </span>
    </div>
    {state&&locked&&<small>Managed by your administrator</small>}
    {!locked&&enabled&&!secret&&!confirmDisable&&<button disabled={busy} onClick={()=>void change('start')}>Reset authenticator</button>}
    {!locked&&confirmDisable&&<div><p>Stop requiring an authenticator code at sign-in?</p>
      <button disabled={busy} onClick={()=>void change('disable')}>Disable 2FA</button>
      <button disabled={busy} onClick={()=>setConfirmDisable(false)}>Cancel</button></div>}
    {!locked&&secret&&<form onSubmit={event=>{
      event.preventDefault()
      void change('verify',String(new FormData(event.currentTarget).get('code')))
    }}>
      <p>Scan this code in your authenticator, then enter the six-digit code.</p>
      <QRCodeSVG size={180} marginSize={4} value={'otpauth://totp/Overnight%20Desk:'+encodeURIComponent(email)+'?secret='+encodeURIComponent(secret)+'&issuer=Overnight%20Desk'}/>
      <label>Verification code<input required name="code" pattern="[0-9]{6}" inputMode="numeric" autoComplete="one-time-code"/></label>
      <button disabled={busy}>Verify</button><button disabled={busy} type="button" onClick={()=>{setSecret('');setError('')}}>Cancel</button>
    </form>}
    {error&&<p role="alert">{error}</p>}
  </section>
}
