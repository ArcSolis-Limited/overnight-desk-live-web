import { useState, type FormEvent } from 'react'
import { makeWallet, wrapWallet, type WalletDraft, type WalletMode } from './wallet-import'

export default function WalletSetup({ close }: { close: () => void }) {
  const [mode, setMode] = useState<WalletMode>('generate')
  const [draft, setDraft] = useState<WalletDraft>()
  const [saved, setSaved] = useState(false)
  const [revealed, setRevealed] = useState(false)
  const [notice, setNotice] = useState('')
  const [busy, setBusy] = useState(false)

  function selectMode(next: WalletMode) {
    setMode(next)
    setDraft(undefined)
    setSaved(false)
    setRevealed(false)
    setNotice('')
  }

  function preview(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = event.currentTarget
    const values = new FormData(form)
    setDraft(undefined)
    setSaved(false)
    setRevealed(false)
    setNotice('')
    try {
      setDraft(makeWallet(mode, String(values.get('secret') ?? ''), Number(values.get('index') ?? 0)))
    } catch (error) {
      setNotice(error instanceof Error && /^(Enter|Could not derive) /.test(error.message)
        ? error.message : 'The supplied key is invalid.')
    } finally {
      form.reset()
    }
  }

  async function exportWallet(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!draft || (draft.mnemonic && !saved)) return
    const file = new FormData(event.currentTarget).get('request')
    if (!(file instanceof File) || !file.size || file.size > 65536) {
      setNotice('Choose a KMS request JSON file under 64 KB.')
      return
    }
    setBusy(true)
    setNotice('')
    try {
      const wrapped = await wrapWallet(draft, JSON.parse(await file.text()))
      const url = URL.createObjectURL(new Blob([JSON.stringify(wrapped)], { type: 'application/json' }))
      const link = document.createElement('a')
      link.href = url
      link.download = 'overnight-desk-encrypted-wallet.json'
      link.click()
      window.setTimeout(() => URL.revokeObjectURL(url), 1000)
      setDraft(undefined)
      setSaved(false)
      setRevealed(false)
      setNotice('Encrypted wallet package downloaded. The current execution wallet is still selected.')
    } catch {
      setNotice('Could not wrap the wallet. Check the KMS request file and its expiry, then retry.')
    } finally { setBusy(false) }
  }

  return <section className="wallet-setup" aria-label="Execution wallet setup">
    <div className="tool-actions"><strong>Set up an execution wallet</strong><button type="button" disabled={busy} onClick={close}>Close</button></div>
    <p>Your recovery phrase or private key stays in this browser. Use a dedicated trading wallet.</p>
    {!draft ? <form key={mode} onSubmit={preview} autoComplete="off">
      <label>Setup method
        <select value={mode} onChange={event => selectMode(event.target.value as WalletMode)}>
          <option value="generate">Generate a wallet</option><option value="phrase">Import a recovery phrase</option>
          <option value="key">Import a private key</option>
        </select>
      </label>
      {mode !== 'generate' && <label>{mode === 'phrase' ? 'Recovery phrase' : 'Private key'}
        <input name="secret" type="password" required autoComplete="off" spellCheck={false} maxLength={512} data-1p-ignore data-lpignore="true"/>
      </label>}
      {mode === 'phrase' && <label>Address index on the standard Ethereum path
        <input name="index" type="number" min="0" max="2147483647" step="1" defaultValue="0" required/>
      </label>}
      <button type="submit">{mode === 'generate' ? 'Generate wallet' : 'Derive wallet address'}</button>
    </form> : <div>
      <strong>New wallet address</strong><span className="wallet-address">{draft.address}</span>
      {draft.mnemonic && <>
        <button type="button" disabled={busy} aria-expanded={revealed} onClick={() => setRevealed(!revealed)}>
          {revealed ? 'Hide recovery phrase' : 'Reveal recovery phrase'}</button>
        {revealed && <p className="wallet-recovery">{draft.mnemonic}</p>}
        <label className="check-field"><input type="checkbox" checked={saved} disabled={busy}
          onChange={event => setSaved(event.target.checked)}/> I saved my recovery phrase securely</label>
      </>}
      <form onSubmit={exportWallet}>
        <label>Trusted KMS import request<input name="request" type="file" required disabled={busy} accept=".json,application/json"/></label>
        <button type="submit" disabled={busy || Boolean(draft.mnemonic && !saved)}>{busy ? 'Encrypting…' : 'Download encrypted wallet'}</button>
        <button type="button" disabled={busy} onClick={() => selectMode(mode)}>Start over</button>
      </form>
    </div>}
    {notice && <p role="status">{notice}</p>}
  </section>
}
