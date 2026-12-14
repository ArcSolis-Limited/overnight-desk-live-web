import { useEffect, useState, type FormEvent } from 'react'
import { deskRequest } from './desk-api'

type TransferStatus = { state: string; balance?: string; hash?: string }
type Quote = { quoteId: string; from: string; to: string; amount: string; fee: string; expiresAt: number }

export function ManagedWallet({ chainId, address, symbol }: { chainId: number; address: string; symbol: string }) {
  const [status, setStatus] = useState<TransferStatus>()
  const [quote, setQuote] = useState<Quote>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  function transfer<T>(action: string, body: object = {}, signal?: AbortSignal) {
    return deskRequest<T>(undefined, { ...body, chainId, action }, signal, '/wallet-transfers')
  }

  useEffect(() => {
    const abort = new AbortController()
    transfer<TransferStatus>('status', {}, abort.signal).then(value => {
      if (!abort.signal.aborted) setStatus(value)
    }).catch(failure => { if (!abort.signal.aborted) setError(failure.message) })
    return () => abort.abort()
  }, [chainId])

  async function run(action: () => Promise<void>) {
    setError(''); setBusy(true)
    try { await action() }
    catch (failure) { setError(failure instanceof Error ? failure.message : 'Unable to complete this request.') }
    finally { setBusy(false) }
  }
  function prepare(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const values = new FormData(event.currentTarget)
    void run(async () => setQuote(await transfer<Quote>('quote', { to: values.get('to'), amount: values.get('amount') })))
  }

  return <div className="managed-wallet">
    <h3>Managed wallet</h3>
    <p><code>{address}</code></p>
    {status?.balance !== undefined && <p>Balance <strong>{status.balance} {symbol}</strong></p>}
    {status?.hash && <p>{status.state} · <code>{status.hash}</code></p>}
    {error && <p role="alert">{error}</p>}
    <button disabled={busy} onClick={() => void run(async () => setStatus(await transfer<TransferStatus>('status')))}>Refresh wallet</button>
    {quote ? <div className="wallet-review">
      <p>Send <b>{quote.amount} {symbol}</b> to <code>{quote.to}</code></p>
      <p>Estimated execution fee {quote.fee} {symbol}. Review expires at {new Date(quote.expiresAt * 1000).toLocaleTimeString()}.</p>
      <button disabled={busy} onClick={() => void run(async () => {
        setQuote(undefined)
        setStatus(await transfer<TransferStatus>('authorize', { quoteId: quote.quoteId }))
      })}>Authorize transfer</button>
      <button disabled={busy} onClick={() => setQuote(undefined)}>Cancel</button>
    </div> : <form className="user-desk-form" onSubmit={prepare}>
      <label>Recipient address<input name="to" placeholder="0x…" required/></label>
      <label>Amount ({symbol})<input name="amount" inputMode="decimal" required/></label>
      <button type="submit" disabled={busy || !status || !['ready', 'confirmed', 'reverted'].includes(status.state)}>Review transfer</button>
    </form>}
  </div>
}
