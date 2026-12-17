import { useEffect, useRef, useState, type FormEvent } from 'react'
import { Button, Input, Label, Progress, Trace, type TraceStep } from './ui'
import { CoinIcon } from './terminal-controls'
import * as Menubar from '@radix-ui/react-menubar'
import { formatEther } from 'viem'
import { ChevronDown } from 'lucide-react'
import { decimalWei, convertWei, equivalent, nativeIsEth, useDeskBalances, useGasEstimate, useWithdrawalPrices, type WalletAddresses } from './desk-balances'
import { chainImage, chainTicker } from './markets'
import {
  amountError,
  chainLabel,
  errorMessage,
  formatTime,
  isActive,
  normalizeChain,
  normalizeDestination,
  normalizeStatus,
  statusClass,
  statusLabel,
  withdrawalNetworks,
  type Withdrawal,
  type WithdrawalChain,
  type WithdrawalDraft,
} from './withdrawal'

type Props = {
  saveWithdrawal: (draft: WithdrawalDraft) => Promise<Withdrawal>
  readWithdrawal?: (id: string) => Promise<Withdrawal | null>
  notify?: (text: string) => void
  maxWithdrawal?: string
  addresses: WalletAddresses
  visible: boolean
}

type FieldErrors = { amount?: string; destination?: string }

function shortAddress(value: string): string {
  return value.length <= 12 ? value : value.slice(0, 6) + '…' + value.slice(-4)
}

function shortHash(value: string): string {
  return value.length <= 16 ? value : value.slice(0, 10) + '…' + value.slice(-6)
}

function withdrawalProgress(withdrawal: Withdrawal): { value: number | null; text: string; tone: 'default' | 'success' | 'warning' | 'danger' } {
  switch (normalizeStatus(withdrawal.status)) {
    case 'completed': return { value: 100, text: 'Complete', tone: 'success' }
    case 'processing': return { value: 60, text: 'Processing', tone: 'warning' }
    case 'pending': return { value: 25, text: 'Pending', tone: 'default' }
    case 'failed': return { value: 0, text: 'Failed', tone: 'danger' }
    default: return { value: null, text: 'Unknown', tone: 'default' }
  }
}

function withdrawalTrace(withdrawal: Withdrawal): TraceStep[] {
  const status = normalizeStatus(withdrawal.status)
  const updatedAt = withdrawal.updatedAt ?? withdrawal.requestedAt
  const updatedText = formatTime(updatedAt)
  const detail = `${withdrawal.amount} ${chainTicker(normalizeChain(withdrawal.chain))} on ${chainLabel(withdrawal.chain)} to ${shortAddress(withdrawal.destination)}`
  const failure = withdrawal.error ? ` ${withdrawal.error}` : ''
  return [
    {
      label: 'Request accepted',
      state: 'done',
      time: formatTime(withdrawal.requestedAt),
      dateTime: withdrawal.requestedAt,
      description: detail,
    },
    {
      label: 'Desk processing',
      state: status === 'completed' ? 'done' : status === 'failed' ? 'error' : status === 'processing' ? 'done' : status === 'pending' ? 'current' : 'pending',
      time: status === 'completed' ? updatedText : undefined,
      dateTime: status === 'completed' ? updatedAt : undefined,
      description: status === 'completed'
        ? 'The desk has finished processing the withdrawal.'
        : status === 'failed'
          ? `The withdrawal could not be completed.${failure}`
          : 'The desk authority is handling this withdrawal.',
    },
    {
      label: 'Network submission',
      state: status === 'completed' ? 'done' : status === 'processing' ? 'current' : 'pending',
      time: status === 'completed' ? updatedText : undefined,
      dateTime: status === 'completed' ? updatedAt : undefined,
      description: status === 'completed'
        ? `Submitted to ${chainLabel(withdrawal.chain)}.`
        : status === 'processing'
          ? `The transaction is being submitted to ${chainLabel(withdrawal.chain)}.`
          : status === 'failed' && !withdrawal.txHash
            ? 'The transaction was never submitted.'
            : `Waiting for ${chainLabel(withdrawal.chain)} to receive the transaction.`,
    },
    {
      label: 'Confirmation',
      state: status === 'completed' ? 'done' : 'pending',
      time: status === 'completed' ? updatedText : undefined,
      dateTime: status === 'completed' ? updatedAt : undefined,
      description: status === 'completed'
        ? `Confirmed${withdrawal.txHash ? ': ' + shortHash(withdrawal.txHash) : ''}.`
        : status === 'processing'
          ? 'Waiting for on-chain confirmation.'
          : status === 'pending'
            ? 'Waiting for on-chain confirmation.'
            : `No confirmation was received.${failure}`,
    },
  ]
}


function WithdrawalProgress({ withdrawal, statusError, onStartAnother }: {
  withdrawal: Withdrawal
  statusError: string
  onStartAnother: () => void
}) {
  const progress = withdrawalProgress(withdrawal)
  return <section className="withdrawal-progress" aria-labelledby="withdrawal-progress-heading">
    <div className="withdrawal-progress-head">
      <div>
        <p className="withdrawal-progress-kicker">Withdrawal</p>
        <h3 id="withdrawal-progress-heading">{withdrawal.amount} {chainTicker(normalizeChain(withdrawal.chain))}</h3>
        <p className="withdrawal-progress-destination">
          <CoinIcon image={chainImage(normalizeChain(withdrawal.chain))} symbol={chainTicker(normalizeChain(withdrawal.chain))}
            name={chainLabel(withdrawal.chain)} size="sm" />
          <span>{chainLabel(withdrawal.chain)} · {shortAddress(withdrawal.destination)}</span>
          <span className="sr-only">Full destination: {withdrawal.destination}.</span>
        </p>
      </div>
      <span className={statusClass(withdrawal.status)}>{statusLabel(withdrawal.status)}</span>
    </div>
    <Progress value={progress.value} label="Withdrawal progress" valueLabel={progress.text} tone={progress.tone} />
    <p className="withdrawal-progress-status" role="status">
      {progress.text}{withdrawal.updatedAt ? ` · Updated ${formatTime(withdrawal.updatedAt)}` : ''}
    </p>
    {statusError && <p className="form-error" role="status">{statusError}</p>}
    <Trace label="Withdrawal steps" steps={withdrawalTrace(withdrawal)} />
    {(normalizeStatus(withdrawal.status) === 'completed' || normalizeStatus(withdrawal.status) === 'failed') && (
      <div className="withdrawal-progress-actions">
        <Button type="button" onClick={onStartAnother}>Start another withdrawal</Button>
      </div>
    )}
  </section>
}

export function WalletPanel({
  saveWithdrawal,
  readWithdrawal,
  notify,
  maxWithdrawal,
  addresses,
  visible,
}: Props) {
  const [chain, setChain] = useState<WithdrawalChain>('robinhood')
  const symbol = chainTicker(chain)
  const chainMax = chain === 'robinhood' ? maxWithdrawal : undefined
  const [amount, setAmount] = useState('')
  const [denomination, setDenomination] = useState<'native' | 'USDT'>('native')
  const [stableInput, setStableInput] = useState('')
  const [priceExpiry, setPriceExpiry] = useState<number>()
  const [destination, setDestination] = useState('')
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({})
  const [formError, setFormError] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [chainNote, setChainNote] = useState('')
  const [active, setActive] = useState<Withdrawal | null>(null)
  const [statusError, setStatusError] = useState('')
  const [showForm, setShowForm] = useState(true)
  const prices = useWithdrawalPrices(chain, visible)
  const balances = useDeskBalances(addresses, visible)
  const walletWei = decimalWei(balances?.[chain]?.native ?? '')
  const amountWei = decimalWei(amount)
  const gas = useGasEstimate(chain, visible ? addresses[chain] : undefined, destination.trim(), amountWei)
  function totals(value: bigint | undefined) {
    if (value === undefined) return 'Unavailable'
    const native = formatEther(value) + ' ' + symbol
    if (!prices) return native
    const eth = nativeIsEth(chain) ? native : '≈' + equivalent(value, prices.native, prices.ether, 8) + ' ETH'
    return eth + ' · ≈' + equivalent(value, prices.native, prices.tether, 2) + ' USDT'
  }
  function clearAmount() {
    setAmount('')
    setStableInput('')
    setPriceExpiry(undefined)
    setDenomination('native')
  }
  const activeId = active?.id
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

  useEffect(() => {
    if (!readWithdrawal || !activeId) return
    const id = activeId
    const reader = readWithdrawal
    let cancelled = false
    let timer: ReturnType<typeof setTimeout> | null = null
    async function poll() {
      try {
        const latest = await reader(id)
        if (cancelled) return
        if (!latest) {
          setStatusError('Withdrawal status is unavailable.')
          return
        }
        setActive(previous => previous?.id === latest.id ? latest : previous)
        setStatusError('')
        if (isActive(latest.status)) timer = setTimeout(poll, 5000)
      } catch {
        if (cancelled) return
        setStatusError("Couldn't refresh withdrawal status. Trying again.")
        timer = setTimeout(poll, 10_000)
      }
    }
    void poll()
    return () => { cancelled = true; if (timer) clearTimeout(timer) }
  }, [activeId, readWithdrawal])

  function changeChain(next: WithdrawalChain) {
    if (next === chain) return
    if (!withdrawalNetworks.some(option => option.value === next && option.supported)) return
    setChain(next)
    clearAmount()
    setDestination('')
    setFieldErrors({})
    setFormError('')
    setChainNote('Withdrawal network set to ' + chainLabel(next) + '.')
  }

  function updateAmount(value: string) {
    setDenomination('native')
    setStableInput('')
    setAmount(value)
    if (fieldErrors.amount) setFieldErrors(previous => ({ ...previous, amount: undefined }))
  }

  function updateStableAmount(value: string) {
    setDenomination('USDT')
    setStableInput(value)
    const converted = decimalWei(value)
    setAmount(converted !== undefined && prices ? formatEther(convertWei(converted, prices.tether, prices.native)) : '')
    setPriceExpiry(prices?.expires)
    setFieldErrors(previous => ({ ...previous, amount: undefined }))
  }

  function validateAmount() {
    if (denomination === 'USDT' && (!priceExpiry || Date.now() >= priceExpiry)) return 'Refresh the USDT amount using the current rate.'
    return amountError(amount, chainMax, symbol)
  }

  function updateDestination(value: string) {
    setDestination(value)
    if (fieldErrors.destination) setFieldErrors(previous => ({ ...previous, destination: undefined }))
  }

  function blurAmount() {
    if (!amount.trim()) return
    const error = validateAmount()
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
      amount: validateAmount() ?? undefined,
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
      const created = await saveWithdrawal({
        chain,
        amount: amount.trim(),
        destination: destinationValue.address,
      })
      setActive(created)
      setShowForm(false)
      clearAmount()
      setDestination('')
      setFieldErrors({})
      setFormError('')
      setStatusError('')
      notify?.('Withdrawal requested')
    } catch (error) {
      setFormError(errorMessage(error))
      focusErrorAfterSubmit.current = true
    } finally {
      setSubmitting(false)
    }
  }

  function startAnother() {
    setActive(null)
    setStatusError('')
    setShowForm(true)
    clearAmount()
    setDestination('')
    setFieldErrors({})
    setFormError('')
  }

  return (
    <div className="wallet-panel">
      {showForm ? (
      <form className="withdrawal-form" onSubmit={submit} aria-busy={submitting}>
        <fieldset className="withdrawal-fields" disabled={submitting}>
          <legend className="sr-only">Withdrawal form</legend>
          <Menubar.Root className="withdrawal-networks" aria-label="Select network">
            <Menubar.Menu>
              <Menubar.Trigger className="desk-network-name" disabled={submitting}>
                <CoinIcon image={chainImage(chain)} symbol={symbol} name={chainLabel(chain)} size="sm"/>
                <span>{chainLabel(chain)}</span><ChevronDown aria-hidden="true"/>
              </Menubar.Trigger>
              <Menubar.Portal><Menubar.Content className="chain-menu withdrawal-network-menu" align="start" sideOffset={5}>
                {withdrawalNetworks.map(option => <Menubar.Item key={option.value} className="chain-menu-item"
                  disabled={!option.supported} onSelect={() => changeChain(option.value)}>
                  <CoinIcon image={chainImage(option.value)} symbol={chainTicker(option.value)} name={option.label} size="sm"/>
                  {option.label}
                </Menubar.Item>)}
              </Menubar.Content></Menubar.Portal>
            </Menubar.Menu>
          </Menubar.Root>
          <small className="withdrawal-equivalent">Available <strong>{totals(walletWei)}</strong></small>
          <div className="withdrawal-fields-grid">
            <div className="withdrawal-field">
              <Label>
                <span className="label-text" id="withdrawal-amount-label">Amount ({symbol})</span>
                <Input ref={amountRef} name="amount" type="text" inputMode="decimal" autoComplete="off"
                  spellCheck={false} value={amount} disabled={submitting}
                  onChange={event => updateAmount(event.target.value)} onBlur={blurAmount}
                  placeholder="0.0"
                  aria-invalid={!!fieldErrors.amount}
                  aria-describedby={fieldErrors.amount ? 'withdrawal-amount-error' : undefined} />
              </Label>
              <div className="withdrawal-field-row">
                {chainMax && (
                  <Button type="button" onClick={() => updateAmount(chainMax)} disabled={submitting}>Max</Button>
                )}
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
                  aria-describedby={fieldErrors.destination ? 'withdrawal-destination-error' : undefined} />
              </Label>
              {fieldErrors.destination && (
                <span className="form-error" id="withdrawal-destination-error" role="alert">{fieldErrors.destination}</span>
              )}
            </div>
          </div>
          <Label className="withdrawal-usdt">
            <span className="label-text">Amount (USDT equivalent)</span>
            <Input name="amount-usdt" inputMode="decimal" disabled={submitting || !prices}
              value={denomination === 'USDT' ? stableInput : amountWei !== undefined && prices
                ? formatEther(convertWei(amountWei, prices.native, prices.tether)) : ''}
              placeholder={prices ? '0.0' : 'Rate unavailable'}
              onChange={event => updateStableAmount(event.target.value)} onBlur={blurAmount}/>
          </Label>
          <small className="withdrawal-equivalent">Withdrawal <strong>{totals(amountWei)}</strong></small>
          <small className="withdrawal-equivalent withdrawal-gas">Estimated maximum gas <strong>{totals(gas)}</strong></small>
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
      ) : active ? (
        <WithdrawalProgress withdrawal={active} statusError={statusError} onStartAnother={startAnother} />
      ) : null}
      <span className="sr-only" role="status">{chainNote}</span>
    </div>
  )
}
