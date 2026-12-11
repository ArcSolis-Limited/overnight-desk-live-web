import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { Button, Input, Label, NativeSelect } from './ui'
import {
  amountError,
  chainLabel,
  compareWithdrawals,
  errorMessage,
  explorerFor,
  formatAmount,
  formatTime,
  isActive,
  normalizeDestination,
  normalizeStatus,
  statusClass,
  statusLabel,
  txUrl,
  withdrawalNetworks,
  type Withdrawal,
  type WithdrawalChain,
  type WithdrawalDraft,
} from './withdrawal'

type Props = {
  withdrawals: Withdrawal[]
  withdrawalsLoading: boolean
  withdrawalsError: string
  onReloadWithdrawals: () => void
  saveWithdrawal: (draft: WithdrawalDraft) => Promise<Withdrawal>
  notify?: (text: string) => void
  maxWithdrawal?: string
}

type FieldErrors = { amount?: string; destination?: string }

async function copyText(value: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(value)
    return true
  } catch {
    try {
      const area = document.createElement('textarea')
      area.value = value
      area.setAttribute('readonly', '')
      area.style.position = 'fixed'
      area.style.opacity = '0'
      document.body.appendChild(area)
      area.select()
      const ok = document.execCommand('copy')
      document.body.removeChild(area)
      return ok
    } catch {
      return false
    }
  }
}

function statusNote(withdrawal: Withdrawal): string | null {
  const status = normalizeStatus(withdrawal.status)
  if (status === 'pending') return 'Waiting for the withdrawal authority to pick up this request.'
  if (status === 'processing') return 'The authority is signing and broadcasting this transaction.'
  if (status === 'failed') return withdrawal.error ? null : 'Withdrawal failed. Contact support with the reference.'
  if (status === 'unknown') return 'We can’t confirm this withdrawal yet. Check again later or contact support with the reference.'
  return null
}

function WithdrawalCard({ withdrawal, emphasis }: { withdrawal: Withdrawal; emphasis?: 'active' | 'latest' }) {
  const [copied, setCopied] = useState<'destination' | 'id' | null>(null)
  const copyTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const destination = withdrawal.destination || 'Unknown destination'
  const explorer = explorerFor(withdrawal.chain)
  const link = withdrawal.txHash ? txUrl(withdrawal.chain, withdrawal.txHash) : null
  const note = statusNote(withdrawal)

  useEffect(() => () => {
    if (copyTimer.current) clearTimeout(copyTimer.current)
  }, [])

  async function copy(value: string, which: 'destination' | 'id') {
    const ok = await copyText(value)
    if (copyTimer.current) clearTimeout(copyTimer.current)
    setCopied(ok ? which : null)
    if (ok) copyTimer.current = setTimeout(() => setCopied(null), 2000)
  }

  return (
    <article className={emphasis ? 'withdrawal-card withdrawal-card--' + emphasis : 'withdrawal-card'}>
      <header className="withdrawal-card-head">
        <span className={statusClass(withdrawal.status)}>{statusLabel(withdrawal.status)}</span>
        <span className="withdrawal-chain">{chainLabel(withdrawal.chain)}</span>
        <span className="withdrawal-amount">{formatAmount(withdrawal)}</span>
      </header>
      <dl className="withdrawal-details">
        <div>
          <dt>Destination</dt>
          <dd>
            <div className="withdrawal-copy-row">
              <span className="withdrawal-address" title={destination}>{destination}</span>
              <button type="button" className="copy-button"
                aria-label="Copy withdrawal destination"
                onClick={() => void copy(destination, 'destination')}>
                {copied === 'destination' ? 'Copied' : 'Copy'}
              </button>
            </div>
          </dd>
        </div>
        {withdrawal.id && (
          <div>
            <dt>Reference</dt>
            <dd>
              <div className="withdrawal-copy-row">
                <code className="withdrawal-id" title={withdrawal.id}>{withdrawal.id}</code>
                <button type="button" className="copy-button"
                  aria-label="Copy withdrawal reference"
                  onClick={() => void copy(withdrawal.id, 'id')}>
                  {copied === 'id' ? 'Copied' : 'Copy'}
                </button>
              </div>
            </dd>
          </div>
        )}
        <div>
          <dt>Requested</dt>
          <dd>{formatTime(withdrawal.requestedAt)}</dd>
        </div>
        {withdrawal.updatedAt && (
          <div>
            <dt>Updated</dt>
            <dd>{formatTime(withdrawal.updatedAt)}</dd>
          </div>
        )}
      </dl>
      {link && (
        <a className="tx-link" href={link} target="_blank" rel="noopener noreferrer"
          aria-label={'View transaction in ' + explorer.name}>
          View transaction in {explorer.name}
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
            <path d="M7 17L17 7M17 7H7M17 7V17" />
          </svg>
        </a>
      )}
      {withdrawal.error && <p className="withdrawal-error" role="alert">{withdrawal.error}</p>}
      {!withdrawal.error && note && <p className="withdrawal-note">{note}</p>}
      <span className="sr-only" role="status">
        {copied === 'destination' ? 'Withdrawal destination copied.' : copied === 'id' ? 'Withdrawal reference copied.' : ''}
      </span>
    </article>
  )
}

export function WalletPanel({
  withdrawals,
  withdrawalsLoading,
  withdrawalsError,
  onReloadWithdrawals,
  saveWithdrawal,
  notify,
  maxWithdrawal,
}: Props) {
  const [chain, setChain] = useState<WithdrawalChain>('robinhood')
  const [amount, setAmount] = useState('')
  const [destination, setDestination] = useState('')
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({})
  const [formError, setFormError] = useState('')
  const [notice, setNotice] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [chainNote, setChainNote] = useState('')
  const amountRef = useRef<HTMLInputElement>(null)
  const destinationRef = useRef<HTMLInputElement>(null)
  const formErrorRef = useRef<HTMLDivElement>(null)
  const statusHeadingRef = useRef<HTMLHeadingElement>(null)
  const focusErrorAfterSubmit = useRef(false)
  const focusStatusAfterSubmit = useRef(false)

  const sorted = useMemo(() => [...withdrawals].sort(compareWithdrawals), [withdrawals])
  const activeItems = sorted.filter(item => isActive(item.status))
  const latest = sorted[0] ?? null
  const historyItems = activeItems.length > 0
    ? sorted.filter(item => !isActive(item.status)).slice(0, 10)
    : sorted.slice(1).slice(0, 10)
  const historyTotal = activeItems.length > 0
    ? sorted.filter(item => !isActive(item.status)).length
    : Math.max(0, sorted.length - 1)
  const historyNote = historyTotal > historyItems.length

  useEffect(() => {
    if (focusStatusAfterSubmit.current) {
      focusStatusAfterSubmit.current = false
      statusHeadingRef.current?.focus()
    }
    if (focusErrorAfterSubmit.current) {
      focusErrorAfterSubmit.current = false
      formErrorRef.current?.focus()
    }
  }, [withdrawals, formError, notice])

  function changeChain(next: WithdrawalChain) {
    if (next === chain) return
    if (!withdrawalNetworks.some(option => option.value === next && option.supported)) return
    setChain(next)
    setAmount('')
    setDestination('')
    setFieldErrors({})
    setFormError('')
    setNotice('')
    setChainNote('Withdrawal network set to ' + chainLabel(next) + '.')
  }

  function updateAmount(value: string) {
    setAmount(value)
    if (fieldErrors.amount) setFieldErrors(previous => ({ ...previous, amount: undefined }))
  }

  function updateDestination(value: string) {
    setDestination(value)
    if (fieldErrors.destination) setFieldErrors(previous => ({ ...previous, destination: undefined }))
  }

  function blurAmount() {
    if (!amount.trim()) return
    const error = amountError(amount, maxWithdrawal)
    setFieldErrors(previous => ({ ...previous, amount: error ?? undefined }))
  }

  function blurDestination() {
    if (!destination.trim()) return
    const result = normalizeDestination(destination)
    if (!result.error) setDestination(result.address)
    setFieldErrors(previous => ({ ...previous, destination: result.error ?? undefined }))
  }

  async function pasteDestination() {
    try {
      const text = await navigator.clipboard.readText()
      const result = normalizeDestination(text)
      setDestination(result.address)
      setFormError(result.error ?? '')
      setFieldErrors(previous => ({ ...previous, destination: result.error ?? undefined }))
    } catch {
      setFormError('Couldn’t read the clipboard. Paste the address manually.')
    }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (submitting) return
    const destinationValue = normalizeDestination(destination)
    const nextErrors = {
      amount: amountError(amount, maxWithdrawal) ?? undefined,
      destination: destinationValue.error ?? undefined,
    }
    setFieldErrors(nextErrors)
    setFormError('')
    setNotice('')
    if (nextErrors.amount || nextErrors.destination) {
      if (nextErrors.amount) amountRef.current?.focus()
      else destinationRef.current?.focus()
      return
    }
    setSubmitting(true)
    focusErrorAfterSubmit.current = false
    focusStatusAfterSubmit.current = false
    try {
      const created = await saveWithdrawal({
        chain,
        amount: amount.trim(),
        destination: destinationValue.address,
      })
      setAmount('')
      setDestination('')
      setFieldErrors({})
      setNotice('Withdrawal requested.')
      notify?.('Withdrawal requested')
      focusStatusAfterSubmit.current = true
    } catch (error) {
      setFormError(errorMessage(error))
      focusErrorAfterSubmit.current = true
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div className="wallet-panel">
      <form className="withdrawal-form" onSubmit={submit} aria-busy={submitting}>
        <fieldset className="withdrawal-fields" disabled={submitting}>
          <legend className="sr-only">Withdrawal form</legend>
          <p className="tool-note">The desk withdrawal authority signs this transaction. No wallet signature is required.</p>
          <NativeSelect
            label="Withdrawal network"
            description="Choose the network for this withdrawal. The desk wallet and available balance are shown for the selected network."
            value={chain}
            disabled={submitting}
            onChange={event => changeChain(event.target.value as WithdrawalChain)}
            hint="Robinhood and Ethereum are available for withdrawal. Other networks are listed but not supported yet."
          >
            {withdrawalNetworks.map(option => (
              <option key={option.value} value={option.value} disabled={!option.supported}>
                {option.label}{option.supported ? '' : ' — not supported yet'}
              </option>
            ))}
          </NativeSelect>
          <div className="withdrawal-fields-grid">
            <div className="withdrawal-field">
              <Label>
                <span className="label-text" id="withdrawal-amount-label">Amount (ETH)</span>
                <Input ref={amountRef} name="amount" type="text" inputMode="decimal" autoComplete="off"
                  spellCheck={false} value={amount} disabled={submitting}
                  onChange={event => updateAmount(event.target.value)} onBlur={blurAmount}
                  placeholder="0.0"
                  aria-invalid={!!fieldErrors.amount}
                  aria-describedby={fieldErrors.amount ? 'withdrawal-amount-error' : 'withdrawal-amount-help'} />
              </Label>
              <div className="withdrawal-field-row">
                {maxWithdrawal && (
                  <Button type="button" onClick={() => setAmount(maxWithdrawal)} disabled={submitting}>Max</Button>
                )}
                <span className="form-notice" id="withdrawal-amount-help">Decimal ETH, up to 18 places.</span>
              </div>
              {fieldErrors.amount && (
                <span className="form-error" id="withdrawal-amount-error" role="alert">{fieldErrors.amount}</span>
              )}
            </div>
            <div className="withdrawal-field">
              <Label>
                <span className="label-text" id="withdrawal-destination-label">Destination address</span>
                <Input ref={destinationRef} name="destination" type="text" autoComplete="off" spellCheck={false}
                  value={destination} disabled={submitting}
                  onChange={event => updateDestination(event.target.value)} onBlur={blurDestination}
                  placeholder="0x…"
                  aria-invalid={!!fieldErrors.destination}
                  aria-describedby={fieldErrors.destination ? 'withdrawal-destination-error' : 'withdrawal-destination-help'} />
              </Label>
              <div className="withdrawal-field-row">
                <Button type="button" onClick={pasteDestination} disabled={submitting}>Paste</Button>
                <span className="form-notice" id="withdrawal-destination-help">EVM address for the selected chain.</span>
              </div>
              {fieldErrors.destination && (
                <span className="form-error" id="withdrawal-destination-error" role="alert">{fieldErrors.destination}</span>
              )}
            </div>
          </div>
          {formError && (
            <div className="form-error form-error-summary" role="alert" tabIndex={-1} ref={formErrorRef}>{formError}</div>
          )}
          <div className="withdrawal-form-actions">
            <Button type="submit" disabled={submitting} aria-busy={submitting}>
              {submitting ? 'Sending…' : 'Send withdrawal'}
            </Button>
            {notice && <span className="form-notice" role="status">{notice}</span>}
          </div>
        </fieldset>
      </form>
      <span className="sr-only" role="status">{chainNote}</span>

      <div className="withdrawal-history">
        <div className="section-header">
          <h3>Withdrawals</h3>
          <Button type="button" onClick={onReloadWithdrawals} disabled={withdrawalsLoading}
            aria-label="Refresh withdrawals">Refresh</Button>
        </div>

        {withdrawalsError && (
          <div className="withdrawal-error" role="alert">
            {withdrawals.length > 0 ? 'Couldn’t refresh withdrawals. Showing the last loaded list.' : 'Couldn’t load withdrawals.'}
            {' '}
            <Button type="button" onClick={onReloadWithdrawals} disabled={withdrawalsLoading}>Retry</Button>
          </div>
        )}

        {withdrawalsLoading && sorted.length === 0 ? (
          <p className="form-notice" aria-busy="true">Loading withdrawals…</p>
        ) : sorted.length === 0 ? (
          <p className="form-notice">No withdrawals yet. Submit a request above.</p>
        ) : (
          <>
            {activeItems.length > 0 ? (
              <section aria-labelledby="active-withdrawals-heading">
                <h4 id="active-withdrawals-heading" ref={statusHeadingRef} tabIndex={-1}>Active</h4>
                <div className="withdrawal-cards">
                  {activeItems.map(item => <WithdrawalCard key={item.id} withdrawal={item} emphasis="active" />)}
                </div>
              </section>
            ) : (
              <section aria-labelledby="latest-withdrawal-heading">
                <h4 id="latest-withdrawal-heading" ref={statusHeadingRef} tabIndex={-1}>Latest</h4>
                {latest && <WithdrawalCard withdrawal={latest} emphasis="latest" />}
              </section>
            )}

            {historyItems.length > 0 && (
              <section aria-labelledby="history-heading">
                <h4 id="history-heading">Recent history</h4>
                <div className="withdrawal-cards">
                  {historyItems.map(item => <WithdrawalCard key={item.id} withdrawal={item} />)}
                </div>
                {historyNote && <p className="form-notice">Showing the latest {historyItems.length} withdrawals.</p>}
              </section>
            )}
          </>
        )}
      </div>
    </div>
  )
}