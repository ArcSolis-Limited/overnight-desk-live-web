import { useState, type FormEvent } from 'react'
import { Button, Input, Label } from './ui'

export type WithdrawalStatus = {
  id: string
  status: 'pending' | 'completed' | 'failed'
  amount: number
  to: string
  requestedAt: string
  txHash?: string
  error?: string
}

export function WalletPanel({ wallet, balance, withdrawal, saveWithdrawal, notify }: {
  wallet?: string
  balance?: string
  withdrawal: WithdrawalStatus | null
  saveWithdrawal: (amount: number, to: string) => Promise<void>
  notify?: (text: string) => void
}) {
  const [saving, setSaving] = useState(false)
  const [notice, setNotice] = useState('')
  
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setNotice('')
    const data = new FormData(event.currentTarget)
    const amount = Number(data.get('amount'))
    const to = data.get('to') as string
    
    if (!amount || amount <= 0) {
      setNotice('Enter a valid amount.')
      return
    }
    if (!/^0x[a-f\d]{40}$/i.test(to)) {
      setNotice('Enter a valid destination address.')
      return
    }
    
    setSaving(true)
    try {
      await saveWithdrawal(amount, to)
      setNotice('Withdrawal requested.')
      notify?.('Withdrawal request submitted')
    } catch {
      setNotice("Couldn't request withdrawal. Try again.")
    } finally {
      setSaving(false)
    }
  }
  
  const pending = withdrawal?.status === 'pending'
  const completed = withdrawal?.status === 'completed'
  const failed = withdrawal?.status === 'failed'
  
  const short = (addr: string) => addr.slice(0, 6) + '…' + addr.slice(-4)
  
  return <div className="wallet-panel">
    {/* Wallet Identity */}
    <div className="wallet-identity">
      <div className="wallet-avatar">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5">
          <rect x="2" y="6" width="20" height="14" rx="2"/>
          <circle cx="16" cy="13" r="2"/>
          <path d="M2 10h20"/>
        </svg>
      </div>
      <div className="wallet-meta">
        <span className="wallet-label">Desk Wallet</span>
        {wallet 
          ? <a className="wallet-address-link" 
              href={'https://robinhoodchain.blockscout.com/address/' + wallet}
              target="_blank" rel="noopener noreferrer"
              title={wallet}>
              {short(wallet)}
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <path d="M7 17L17 7M17 7H7M17 7V17"/>
              </svg>
            </a>
          : <span className="wallet-pending">Waiting for worker…</span>
        }
      </div>
      <div className="wallet-balance">
        <span className="balance-label">Balance</span>
        <span className="balance-value">{balance ?? '—'}<small> ETH</small></span>
      </div>
    </div>

    {/* Withdrawal Status or Form */}
    <div className="withdrawal-section">
      <div className="section-header">
        <h3>Withdraw</h3>
        {withdrawal && (
          <span className={'status-pill ' + withdrawal.status}>
            {withdrawal.status}
          </span>
        )}
      </div>
      
      {withdrawal ? (
        <div className="withdrawal-status">
          <div className="withdrawal-details">
            <div className="detail-row">
              <span className="detail-label">Amount</span>
              <span className="detail-value">{withdrawal.amount} ETH</span>
            </div>
            <div className="detail-row">
              <span className="detail-label">To</span>
              <span className="detail-value mono">{short(withdrawal.to)}</span>
            </div>
            <div className="detail-row">
              <span className="detail-label">Requested</span>
              <span className="detail-value">{new Date(withdrawal.requestedAt).toLocaleString()}</span>
            </div>
          </div>
          
          {withdrawal.txHash && (
            <a className="tx-link"
              href={'https://robinhoodchain.blockscout.com/tx/' + withdrawal.txHash}
              target="_blank" rel="noopener noreferrer">
              View transaction
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <path d="M7 17L17 7M17 7H7M17 7V17"/>
              </svg>
            </a>
          )}
          
          {withdrawal.error && (
            <div className="withdrawal-error">{withdrawal.error}</div>
          )}
        </div>
      ) : (
        <form onSubmit={submit} className="withdrawal-form">
          <div className="form-grid">
            <Label>
              <span className="label-text">Amount (ETH)</span>
              <Input name="amount" type="number" required
                min="0.0001" max="10000" step="0.0001" placeholder="0.0"/>
            </Label>
            <Label className="dest-field">
              <span className="label-text">Destination</span>
              <Input name="to" type="text" required
                placeholder="0x…" spellCheck={false} autoComplete="off"/>
            </Label>
          </div>
          <div className="form-actions">
            <Button type="submit" disabled={saving || !wallet}>
              {saving ? 'Requesting…' : 'Request Withdrawal'}
            </Button>
            {notice && <span className="form-notice">{notice}</span>}
          </div>
        </form>
      )}
    </div>
  </div>
}
