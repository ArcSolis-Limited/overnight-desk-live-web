import { useState, type FormEvent } from 'react'
import { Button, ResizableCard, Input, Label } from './ui'

export type WithdrawalStatus = {
  id: string
  status: 'pending' | 'completed' | 'failed'
  amount: number
  to: string
  requestedAt: string
  txHash?: string
  error?: string
}

export function WithdrawalPanel({ balance, withdrawal, save, notify }: {
  balance?: string
  withdrawal: WithdrawalStatus | null
  save: (amount: number, to: string) => Promise<void>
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
      await save(amount, to)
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
  
  return <div className="withdrawal-section">
    <h3>Withdraw ETH</h3>
    <p className="tool-note">Current balance: <strong>{balance ?? '—'}</strong> ETH</p>
    
    {withdrawal ? (
      <div className="withdrawal-status">
        <p className={'pill ' + (completed ? 'good' : failed ? 'bad' : '')}>
          {pending ? 'Pending' : completed ? 'Completed' : 'Failed'}
        </p>
        <p className="tool-note">
          Amount: <strong>{withdrawal.amount} ETH</strong><br/>
          To: <code>{withdrawal.to}</code><br/>
          Requested: {new Date(withdrawal.requestedAt).toLocaleString()}
        </p>
        {withdrawal.txHash && (
          <p className="tool-note">Transaction: <a 
            href={'https://robinhoodchain.blockscout.com/tx/' + withdrawal.txHash}
            target="_blank" rel="noopener noreferrer">{withdrawal.txHash}</a>
          </p>
        )}
        {withdrawal.error && <p className="tool-note error">{withdrawal.error}</p>}
      </div>
    ) : (
      <form onSubmit={submit} className="withdrawal-form">
        <fieldset disabled={saving}>
          <Label>Amount (ETH)<Input name="amount" type="number" required
            min="0.0001" max="10000" step="0.0001" placeholder="0.0"/></Label>
          <Label>Destination address<Input name="to" type="text" required
            placeholder="0x…" spellCheck={false} autoComplete="off"/></Label>
        </fieldset>
        <div className="tool-actions">
          <Button type="submit" disabled={saving}>{saving ? 'Requesting…' : 'Request Withdrawal'}</Button>
          <span role="status">{notice}</span>
        </div>
      </form>
    )}
  </div>
}
