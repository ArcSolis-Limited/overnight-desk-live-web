import { useState, type FormEvent } from 'react'
import { Button, Card, Input, Label, Table, TableHeader, TableBody, TableRow, TableHead, TableCell } from './ui'

export type Pool = { name: string; pool: string; price: number; liquidity: number; buys?: number; sells?: number; stage?: string }
export type Position = { name: string; pool?: string; spent: string; openedAt: string }
export type Pending = { side: string; hash: string; label: string; pool?: string; created: number }
export type Trade = { id: string; at: string; side: 'buy' | 'sell'; hash: string; amount: number | null; usd: number | null; maker: string | null }
export type TradeData = Record<string, { trades: Trade[]; checkedAt: string }>
export type Activity = { id: number; at: string; text: string }

export const explorer = 'https://robinhoodchain.blockscout.com'
export const usd = new Intl.NumberFormat('en', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 })
export const price = new Intl.NumberFormat('en', { style: 'currency', currency: 'USD', maximumSignificantDigits: 4 })
export const time = (value: string | null) => value ? new Date(value).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : '—'
const short = (value: string) => value.slice(0, 6) + '…' + value.slice(-4)
const quantity = new Intl.NumberFormat('en', { maximumSignificantDigits: 6 })

export function readPreference(key: string) {
  try { return localStorage.getItem(key) } catch { return null }
}
export function writePreference(key: string, value: string) {
  try { localStorage.setItem(key, value) } catch { /* The setting still works for this session. */ }
}

type Side = 'buy' | 'sell'
const defaults: Record<Side, string[]> = { buy: ['0.001', '0.005', '0.01', '0.02'], sell: ['10', '25', '50', '100'] }
const validAmount = (value: string, side: Side) => /^\d+(\.\d{1,8})?$/.test(value) && Number(value) > 0 &&
  Number(value) <= (side === 'sell' ? 100 : 1_000_000)
function initialPresets() {
  try {
    const saved = JSON.parse(readPreference('overnight-live-amounts') ?? '{}')
    const checked = (side: Side) => Array.isArray(saved[side]) && saved[side].length === 4 &&
      saved[side].every((v: unknown) => typeof v === 'string' && validAmount(v, side)) ? saved[side] as string[] : defaults[side]
    return { buy: checked('buy'), sell: checked('sell') }
  } catch { return defaults }
}

export function ExecutionTicket({ pool, position, mode, wallet, notify }: {
  pool?: Pool; position: Position | null; mode: 'shadow' | 'live'; wallet?: string; notify: (text: string) => void
}) {
  const [side, setSide] = useState<Side>('buy')
  const [orderType, setOrderType] = useState<'market' | 'limit'>('market')
  const [amount, setAmount] = useState('')
  const [limit, setLimit] = useState('')
  const [draft, setDraft] = useState('')
  const [presets, setPresets] = useState(initialPresets)
  const [editing, setEditing] = useState(false)
  const [values, setValues] = useState<string[]>([])
  const [presetError, setPresetError] = useState('')
  function selectSide(next: Side) {
    if (next === side) return
    setSide(next); setAmount(''); setDraft(''); setEditing(false); setPresetError('')
  }
  function savePresets(event: FormEvent) {
    event.preventDefault()
    if (!values.every(v => validAmount(v.trim(), side))) { setPresetError('Enter four valid positive amounts.'); return }
    const next = { ...presets, [side]: values.map(v => v.trim()) }
    setPresets(next); writePreference('overnight-live-amounts', JSON.stringify(next)); setEditing(false); setPresetError('')
    notify('Amount presets saved')
  }
  const unit = side === 'buy' ? 'ETH' : '% of position'
  const formValid = validAmount(amount, side) && (orderType === 'market' || Number(limit) > 0)
  return <Card className="panel execution" aria-label="Execution ticket">
    <div className="panel-head"><h2>Execution</h2><span className="pill">{mode === 'shadow' ? 'Shadow' : 'Live worker'}</span></div>
    <div className="execution-body">
      <dl className="position-strip">
        <div><dt>Invested</dt><dd>{position ? position.spent + ' ETH eq.' : '—'}</dd></div>
        <div><dt>Position</dt><dd>{position ? 'Open' : 'Flat'}</dd></div>
        <div><dt>Market</dt><dd>{pool ? price.format(pool.price) : '—'}</dd></div>
      </dl>
      <div className="segments trade-side" aria-label="Order side">
        <Button className="buy-segment" aria-pressed={side === 'buy'} onClick={() => selectSide('buy')}>Buy</Button>
        <Button className="sell-segment" aria-pressed={side === 'sell'} onClick={() => selectSide('sell')}>Sell</Button>
      </div>
      {!editing && <form onSubmit={event => {
        event.preventDefault()
        if (!formValid || !pool) return
        const message = `${side === 'buy' ? 'Buy' : 'Sell'} ${amount} ${unit} · ${pool.name} · ${orderType === 'limit' ? 'Limit at ' + price.format(Number(limit)) : 'Market draft'}`
        setDraft(message); notify('Order draft prepared')
      }}>
        <div className="segments order-type" aria-label="Order type">
          <Button type="button" aria-pressed={orderType === 'market'} onClick={() => { setOrderType('market'); setDraft('') }}>Market</Button>
          <Button type="button" aria-pressed={orderType === 'limit'} onClick={() => { setOrderType('limit'); setDraft('') }}>Limit</Button>
        </div>
        <Label className="amount-field"><span>Amount</span><Input aria-label={`Amount in ${unit}`} inputMode="decimal" value={amount}
          placeholder="0" onChange={e => { setAmount(e.target.value); setDraft('') }}/><span>{unit}</span></Label>
        <div className="amount-presets" aria-label="Amount presets">
          {presets[side].map((value, i) => <Button type="button" key={i} aria-pressed={amount === value}
            onClick={() => { setAmount(value); setDraft('') }}>{value}{side === 'sell' ? '%' : ''}</Button>)}
          <Button type="button" onClick={() => { setValues([...presets[side]]); setEditing(true) }}>Edit</Button>
        </div>
        {orderType === 'limit' && <Label className="amount-field limit-field"><span>Limit price</span>
          <Input aria-label="Limit price USD" type="number" min="0" step="any" value={limit} placeholder="0.00"
            onChange={e => { setLimit(e.target.value); setDraft('') }}/><span>USD</span></Label>}
        <Button className="draft-action" type="submit" disabled={!pool || !formValid}>Review {side} draft</Button>
        <p className="rail-note">Drafts are for review. Automated execution is handled by the desk worker.</p>
        {draft && <p className="draft-result" role="status">{draft}. No order placed.</p>}
      </form>}
      {editing && <form onSubmit={savePresets} className="preset-editor">
        <h3>Edit {side} presets</h3>
        <div>{values.map((value, i) => <Label key={i}>Preset {i + 1} ({unit})
          <Input inputMode="decimal" value={value} onChange={event => {
            const field = event.target.value
            setValues(previous => previous.map((current, index) => i === index ? field : current))
          }}/></Label>)}</div>
        {presetError && <p role="alert">{presetError}</p>}
        <Button type="submit">Save presets</Button> <Button type="button" onClick={() => setEditing(false)}>Cancel</Button>
      </form>}
      <div className="rail-signer"><span>Execution signer</span><strong>{wallet ? <a href={explorer + '/address/' + wallet}>{short(wallet)} · AWS KMS</a> : 'Waiting for worker'}</strong></div>
    </div>
  </Card>
}

export function TradePanel({ pool, market, position, pending, activity, mode, wallet }: {
  pool?: Pool; market?: { trades: Trade[]; checkedAt: string }; position: Position | null;
  pending?: Pending | null; activity: Activity[]; mode: 'shadow' | 'live'; wallet?: string
}) {
  const [tab, setTab] = useState<'trades' | 'positions' | 'orders' | 'activity'>('trades')
  const [filter, setFilter] = useState<'all' | 'buy' | 'sell' | 'mine'>('all')
  const trades = (market?.trades ?? []).filter(trade => filter === 'all' || filter === trade.side ||
    (filter === 'mine' && wallet && trade.maker?.toLowerCase() === wallet.toLowerCase()))
  return <Card className="panel trade-panel" id="activity">
    <div className="trade-panel-head">
      <div className="trade-tabs" aria-label="Trade panel view">
        {(['trades', 'positions', 'orders', 'activity'] as const).map(value =>
          <Button key={value} aria-pressed={tab === value} onClick={() => setTab(value)}>{value}</Button>)}
      </div>
      {tab === 'trades' && <div className="trade-filters" aria-label="Trade filter">
        {(['all', 'buy', 'sell', 'mine'] as const).map(value =>
          <Button key={value} aria-pressed={filter === value} onClick={() => setFilter(value)}>{value}</Button>)}
      </div>}
    </div>
    {tab === 'trades' && (trades.length > 0 ? <div className="trade-scroll table-wrap"><Table>
      <TableHeader><TableRow><TableHead>Time</TableHead><TableHead>Side</TableHead><TableHead>Token amount</TableHead><TableHead>Total USD</TableHead><TableHead>Maker</TableHead><TableHead>Transaction</TableHead></TableRow></TableHeader>
      <TableBody>{trades.map(trade => <TableRow key={trade.id}><TableCell>{time(trade.at)}</TableCell><TableCell className={'side-' + trade.side}>{trade.side}</TableCell>
        <TableCell>{trade.amount === null ? '—' : quantity.format(trade.amount)}</TableCell>
        <TableCell>{trade.usd === null ? '—' : price.format(trade.usd)}</TableCell>
        <TableCell>{trade.maker ? <a href={explorer + '/address/' + trade.maker}>{short(trade.maker)}</a> : '—'}</TableCell>
        <TableCell><a href={explorer + '/tx/' + trade.hash} target="_blank" rel="noreferrer">View ↗</a></TableCell></TableRow>)}</TableBody>
    </Table></div> : <p className="empty">{market ? 'No trades match this view.' : 'Waiting for the selected pool’s market trades.'}</p>)}
    {tab === 'positions' && (position ? <div className="table-wrap"><Table><TableHeader><TableRow><TableHead>Pool</TableHead><TableHead>Opened</TableHead><TableHead>Invested</TableHead><TableHead>Mode</TableHead></TableRow></TableHeader>
      <TableBody><TableRow><TableHead scope="row">{position.name}</TableHead><TableCell>{time(position.openedAt)}</TableCell><TableCell>{position.spent} ETH eq.</TableCell><TableCell>{mode}</TableCell></TableRow></TableBody></Table></div> :
      <p className="empty">No open position for {pool?.name ?? 'this pool'}.</p>)}
    {tab === 'orders' && (pending ? <div className="table-wrap"><Table><TableHeader><TableRow><TableHead>Submitted</TableHead><TableHead>Side</TableHead><TableHead>Type</TableHead><TableHead>Transaction</TableHead></TableRow></TableHeader>
      <TableBody><TableRow><TableCell>{time(new Date(pending.created).toISOString())}</TableCell><TableCell>{pending.side}</TableCell><TableCell>{pending.label}</TableCell>
        <TableCell><a href={explorer + '/tx/' + pending.hash} target="_blank" rel="noreferrer">View pending ↗</a></TableCell></TableRow></TableBody></Table></div> :
      <p className="empty">No pending worker orders for {pool?.name ?? 'this pool'}.</p>)}
    {tab === 'activity' && (activity.length ? <ol className="activity trade-scroll">{activity.map(event => {
      const hash = event.text.match(/https:\/\/robinhoodchain\.blockscout\.com\/tx\/(0x[a-fA-F0-9]{64})/)?.[1]
      return <li key={event.id}><time dateTime={event.at}>{time(event.at)}</time><div>
        <p>{hash ? event.text.replace(explorer + '/tx/' + hash, '').trim() : event.text}</p>
        {hash && <a href={explorer + '/tx/' + hash} target="_blank" rel="noreferrer">View transaction ↗</a>}
      </div></li>
    })}</ol> : <p className="empty">No worker events recorded yet.</p>)}
  </Card>
}
