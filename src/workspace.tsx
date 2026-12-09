import { useState, type FormEvent } from 'react'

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
  return <section className="panel execution" aria-label="Execution ticket">
    <div className="panel-head"><h2>Execution</h2><span className="pill">{mode === 'shadow' ? 'Shadow' : 'Live worker'}</span></div>
    <div className="execution-body">
      <dl className="position-strip">
        <div><dt>Invested</dt><dd>{position ? position.spent + ' ETH eq.' : '—'}</dd></div>
        <div><dt>Position</dt><dd>{position ? 'Open' : 'Flat'}</dd></div>
        <div><dt>Market</dt><dd>{pool ? price.format(pool.price) : '—'}</dd></div>
      </dl>
      <div className="segments trade-side" aria-label="Order side">
        <button className="buy-segment" aria-pressed={side === 'buy'} onClick={() => selectSide('buy')}>Buy</button>
        <button className="sell-segment" aria-pressed={side === 'sell'} onClick={() => selectSide('sell')}>Sell</button>
      </div>
      {!editing && <form onSubmit={event => {
        event.preventDefault()
        if (!formValid || !pool) return
        const message = `${side === 'buy' ? 'Buy' : 'Sell'} ${amount} ${unit} · ${pool.name} · ${orderType === 'limit' ? 'Limit at ' + price.format(Number(limit)) : 'Market draft'}`
        setDraft(message); notify('Order draft prepared')
      }}>
        <div className="segments order-type" aria-label="Order type">
          <button type="button" aria-pressed={orderType === 'market'} onClick={() => { setOrderType('market'); setDraft('') }}>Market</button>
          <button type="button" aria-pressed={orderType === 'limit'} onClick={() => { setOrderType('limit'); setDraft('') }}>Limit</button>
        </div>
        <label className="amount-field"><span>Amount</span><input aria-label={`Amount in ${unit}`} inputMode="decimal" value={amount}
          placeholder="0" onChange={e => { setAmount(e.target.value); setDraft('') }}/><span>{unit}</span></label>
        <div className="amount-presets" aria-label="Amount presets">
          {presets[side].map((value, i) => <button type="button" key={i} aria-pressed={amount === value}
            onClick={() => { setAmount(value); setDraft('') }}>{value}{side === 'sell' ? '%' : ''}</button>)}
          <button type="button" onClick={() => { setValues([...presets[side]]); setEditing(true) }}>Edit</button>
        </div>
        {orderType === 'limit' && <label className="amount-field limit-field"><span>Limit price</span>
          <input aria-label="Limit price USD" type="number" min="0" step="any" value={limit} placeholder="0.00"
            onChange={e => { setLimit(e.target.value); setDraft('') }}/><span>USD</span></label>}
        <button className="draft-action" type="submit" disabled={!pool || !formValid}>Review {side} draft</button>
        <p className="rail-note">Drafts are for review. Automated execution is handled by the desk worker.</p>
        {draft && <p className="draft-result" role="status">{draft}. No order placed.</p>}
      </form>}
      {editing && <form onSubmit={savePresets} className="preset-editor">
        <h3>Edit {side} presets</h3>
        <div>{values.map((value, i) => <label key={i}>Preset {i + 1} ({unit})
          <input inputMode="decimal" value={value} onChange={event => {
            const field = event.target.value
            setValues(previous => previous.map((current, index) => i === index ? field : current))
          }}/></label>)}</div>
        {presetError && <p role="alert">{presetError}</p>}
        <button type="submit">Save presets</button> <button type="button" onClick={() => setEditing(false)}>Cancel</button>
      </form>}
      <div className="rail-signer"><span>Execution signer</span><strong>{wallet ? <a href={explorer + '/address/' + wallet}>{short(wallet)} · AWS KMS</a> : 'Waiting for worker'}</strong></div>
    </div>
  </section>
}

export function TradePanel({ pool, market, position, pending, activity, mode, wallet }: {
  pool?: Pool; market?: { trades: Trade[]; checkedAt: string }; position: Position | null;
  pending?: Pending | null; activity: Activity[]; mode: 'shadow' | 'live'; wallet?: string
}) {
  const [tab, setTab] = useState<'trades' | 'positions' | 'orders' | 'activity'>('trades')
  const [filter, setFilter] = useState<'all' | 'buy' | 'sell' | 'mine'>('all')
  const trades = (market?.trades ?? []).filter(trade => filter === 'all' || filter === trade.side ||
    (filter === 'mine' && wallet && trade.maker?.toLowerCase() === wallet.toLowerCase()))
  return <section className="panel trade-panel" id="activity">
    <div className="trade-panel-head">
      <div className="trade-tabs" aria-label="Trade panel view">
        {(['trades', 'positions', 'orders', 'activity'] as const).map(value =>
          <button key={value} aria-pressed={tab === value} onClick={() => setTab(value)}>{value}</button>)}
      </div>
      {tab === 'trades' && <div className="trade-filters" aria-label="Trade filter">
        {(['all', 'buy', 'sell', 'mine'] as const).map(value =>
          <button key={value} aria-pressed={filter === value} onClick={() => setFilter(value)}>{value}</button>)}
      </div>}
    </div>
    {tab === 'trades' && (trades.length > 0 ? <div className="trade-scroll table-wrap"><table>
      <thead><tr><th>Time</th><th>Side</th><th>Token amount</th><th>Total USD</th><th>Maker</th><th>Transaction</th></tr></thead>
      <tbody>{trades.map(trade => <tr key={trade.id}><td>{time(trade.at)}</td><td className={'side-' + trade.side}>{trade.side}</td>
        <td>{trade.amount === null ? '—' : quantity.format(trade.amount)}</td>
        <td>{trade.usd === null ? '—' : price.format(trade.usd)}</td>
        <td>{trade.maker ? <a href={explorer + '/address/' + trade.maker}>{short(trade.maker)}</a> : '—'}</td>
        <td><a href={explorer + '/tx/' + trade.hash} target="_blank" rel="noreferrer">View ↗</a></td></tr>)}</tbody>
    </table></div> : <p className="empty">{market ? 'No trades match this view.' : 'Waiting for the selected pool’s market trades.'}</p>)}
    {tab === 'positions' && (position ? <div className="table-wrap"><table><thead><tr><th>Pool</th><th>Opened</th><th>Invested</th><th>Mode</th></tr></thead>
      <tbody><tr><th scope="row">{position.name}</th><td>{time(position.openedAt)}</td><td>{position.spent} ETH eq.</td><td>{mode}</td></tr></tbody></table></div> :
      <p className="empty">No open position for {pool?.name ?? 'this pool'}.</p>)}
    {tab === 'orders' && (pending ? <div className="table-wrap"><table><thead><tr><th>Submitted</th><th>Side</th><th>Type</th><th>Transaction</th></tr></thead>
      <tbody><tr><td>{time(new Date(pending.created).toISOString())}</td><td>{pending.side}</td><td>{pending.label}</td>
        <td><a href={explorer + '/tx/' + pending.hash} target="_blank" rel="noreferrer">View pending ↗</a></td></tr></tbody></table></div> :
      <p className="empty">No pending worker orders for {pool?.name ?? 'this pool'}.</p>)}
    {tab === 'activity' && (activity.length ? <ol className="activity trade-scroll">{activity.map(event => {
      const hash = event.text.match(/https:\/\/robinhoodchain\.blockscout\.com\/tx\/(0x[a-fA-F0-9]{64})/)?.[1]
      return <li key={event.id}><time dateTime={event.at}>{time(event.at)}</time><div>
        <p>{hash ? event.text.replace(explorer + '/tx/' + hash, '').trim() : event.text}</p>
        {hash && <a href={explorer + '/tx/' + hash} target="_blank" rel="noreferrer">View transaction ↗</a>}
      </div></li>
    })}</ol> : <p className="empty">No worker events recorded yet.</p>)}
  </section>
}
