import { useEffect, useRef, useState, type FormEvent } from 'react'
import { Button, Input, Label, NativeSelect } from './ui'
import { CoinIcon } from './terminal-controls'
import { chainImage, chainTicker } from './markets'
import {
  amountError,
  chainLabel,
  errorMessage,
  normalizeDestination,
  withdrawalNetworks,
  type Withdrawal,
  type WithdrawalChain,
  type WithdrawalDraft,
} from './withdrawal'

type Props = {
  saveWithdrawal: (draft: WithdrawalDraft) => Promise<Withdrawal>
  notify?: (text: string) => void
  maxWithdrawal?: string
}

type FieldErrors = { amount?: string; destination?: string }







export function WalletPanel({
  saveWithdrawal,
  notify,
  maxWithdrawal,
}: Props) {
  const [chain, setChain] = useState<WithdrawalChain>('robinhood')
  const [amount, setAmount] = useState('')
  const [destination, setDestination] = useState('')
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({})
  const [formError, setFormError] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [chainNote, setChainNote] = useState('')
  const amountRef = useRef<HTMLInputElement>(null)
  const destinationRef = useRef<HTMLInputElement>(null)
  const formErrorRef = useRef<HTMLDivElement>(null)
  const focusErrorAfterSubmit = useRef(false)

  useEffect(() => {
    if (focusErrorAfterSubmit.current) {
      focusErrorAfterSubmit.current = false
      formErrorRef.current?.focus()
    }
  }, [formError])

  function changeChain(next: WithdrawalChain) {
    if (next === chain) return
    if (!withdrawalNetworks.some(option => option.value === next && option.supported)) return
    setChain(next)
    setAmount('')
    setDestination('')
    setFieldErrors({})
    setFormError('')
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
    if (nextErrors.amount || nextErrors.destination) {
      if (nextErrors.amount) amountRef.current?.focus()
      else destinationRef.current?.focus()
      return
    }
    setSubmitting(true)
    focusErrorAfterSubmit.current = false
    try {
      await saveWithdrawal({
        chain,
        amount: amount.trim(),
        destination: destinationValue.address,
      })
      setAmount('')
      setDestination('')
      setFieldErrors({})
      notify?.('Withdrawal requested')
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
            icon={<CoinIcon image={chainImage(chain)} symbol={chainTicker(chain)} name={chainLabel(chain)} size="sm" />}
            description="Choose the network for this withdrawal. The desk wallet and available balance are shown for the selected network."
            value={chain}
            disabled={submitting}
            onChange={event => changeChain(event.target.value as WithdrawalChain)}
            hint="Robinhood and Ethereum are available for withdrawal. Other networks are listed but not supported yet."
          >
            {withdrawalNetworks.map(option => (
              <option key={option.value} value={option.value} disabled={!option.supported}>
                {option.label}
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
          </div>
        </fieldset>
      </form>
      <span className="sr-only" role="status">{chainNote}</span>
    </div>
  )
}