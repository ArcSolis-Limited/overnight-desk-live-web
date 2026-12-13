import { formatUnits } from 'viem'
import { manualEndpoint, readManualOrder, type ManualOrder } from './manual-ticket'
import { useEffect, useState, type FormEvent } from 'react'
import { Button, ResizableCard, Input, Label, Table, TableHeader, TableBody, TableRow, TableHead, TableCell } from './ui'
import { CoinIcon } from './terminal-controls'

import { capMultiplier, type Chain, type Measure } from './markets'

export type Pool = { name: string; pool: string; price: number; marketCap?: number | null; symbol?: string; image?: string; liquidity: number; buys?: number; sells?: number; stage?: string; feeBps?: number; tickSpacing?: number; createdAt?: string }
export type Position = { name: string; pool?: string; spent: string; openedAt: string }
export type Pending = { side: string; hash: string; label: string; pool?: string; created: number }
export type Trade = { id: string; at: string; side: 'buy' | 'sell'; hash: string; amount: number | null; usd: number | null; tokenPrice?: number | null; maker: string | null }
export type TradeData = Record<string, { trades: Trade[]; checkedAt: string }>
export type Activity = { id: number; at: string; text: string }

export const explorer = 'https://robinhoodchain.blockscout.com'
export const usd = new Intl.NumberFormat('en', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 })
export const compactUSD = new Intl.NumberFormat('en', { style: 'currency', currency: 'USD', notation: 'compact', maximumFractionDigits: 2 })
const marketValue = (value: number | null | undefined, measure: Measure) => value && Number.isFinite(value) && value > 0
  ? (measure === 'cap' ? compactUSD : price).format(value) : '—'
export const price = new Intl.NumberFormat('en', { style: 'currency', currency: 'USD', maximumSignificantDigits: 4 })
export const time = (value: string | null) => value ? new Date(value).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : '—'
const short = (value: string) => value.slice(0, 6) + '…' + value.slice(-4)
const quantity = new Intl.NumberFormat('en', { maximumSignificantDigits: 6 })

/** Format pool age as human-readable string */
export function formatPoolAge(createdAt?: string): { text: string; isReady: boolean; qualifiesIn?: string } {
  if (!createdAt) return { text: 'Unknown age', isReady: true }
  const created = Date.parse(createdAt)
  if (!Number.isFinite(created)) return { text: 'Unknown age', isReady: true }
  
  const ageMs = Date.now() - created
  const ageMinutes = Math.floor(ageMs / 60000)
  const POOL_MIN_AGE_MINUTES = 5 // Standard pool age threshold
  
  if (ageMinutes < POOL_MIN_AGE_MINUTES) {
    const remainingSec = (POOL_MIN_AGE_MINUTES * 60) - Math.floor(ageMs / 1000)
    const mins = Math.floor(remainingSec / 60)
    const secs = remainingSec % 60
    return { 
      text: `${ageMinutes}m old`, 
      isReady: false, 
      qualifiesIn: `Qualifies in ${mins}m ${secs}s` 
    }
  }
  
  if (ageMinutes < 60) return { text: `${ageMinutes}m old`, isReady: true }
  const hours = Math.floor(ageMinutes / 60)
  if (hours < 24) return { text: `${hours}h old`, isReady: true }
  const days = Math.floor(hours / 24)
  return { text: `${days}d old`, isReady: true }
}

/** Derive fee tier from pool name (e.g., "TOKEN-ETH-1%" => 100 bps) */
export function deriveFeeFromName(name: string): number | undefined {
  const match = name.match(/(\d+(?:\.\d+)?)\s*%$/)
  if (match) return Math.round(parseFloat(match[1]) * 100)
  return undefined
}

/** Get fee percentage display string */
export function formatFeeBps(feeBps?: number): string {
  if (!feeBps) return '—'
  return feeBps >= 100 ? `${feeBps / 100}%` : `${feeBps} bps`
}

export function readPreference(key: string) {
  try { return localStorage.getItem(key) } catch { return null }
}
export function writePreference(key: string, value: string) {
  try { localStorage.setItem(key, value) } catch { /* The setting still works for this session. */ }
}

type Side = 'buy' | 'sell'
const defaults: Record<Side, string[]> = { buy: ['0.001', '0.005', '0.01', '0.02'], sell: ['10', '25', '50', '100'] }
const validAmount = (value: string, side: Side) => /^\d+(?:\.\d{1,8})?$/.test(value) && Number(value) > 0 &&
  Number(value) <= (side === 'sell' ? 100 : 1_000_000)
function initialPresets() {
  try {
    const saved = JSON.parse(readPreference('overnight-live-amounts') ?? '{}')
    const checked = (side: Side) => Array.isArray(saved[side]) && saved[side].length === 4 &&
      saved[side].every((v: unknown) => typeof v === 'string' && validAmount(v, side)) ? saved[side] as string[] : defaults[side]
    return { buy: checked('buy'), sell: checked('sell') }
  } catch { return defaults }
}

export function ExecutionTicket({ pool, position, mode, wallet, notify, chain, measure, manualReady, manualBuyApproved }: {
  pool?: Pool; position: Position | null; mode: 'shadow' | 'live' | 'unavailable'; wallet?: string; notify: (text: string) => void; chain: Chain; measure: Measure; manualReady: boolean; manualBuyApproved: boolean
}) {
  const [side, setSide] = useState<Side>('buy')
  const [manualOrder, setManualOrder] = useState<ManualOrder | null>(null)
  const [manualBusy, setManualBusy] = useState(false)
  const [manualError, setManualError] = useState('')
  const manualChain = chain.id === 'eth' ? 'ethereum' : chain.id
  const manualAvailable = Boolean(manualEndpoint && manualReady && wallet && mode === 'live' && ['ethereum', 'elysium', 'robinhood'].includes(manualChain))
  useEffect(() => {
    if (!manualAvailable) return
    let active = true
    let timer: ReturnType<typeof setTimeout>
    async function read() {
      try {
        const order = await readManualOrder(manualChain)
        if (!active) return
        setManualOrder(order)
        timer = setTimeout(read, order && !['failed', 'completed'].includes(order.status) ? 4000 : 15000)
      } catch {
        if (active) timer = setTimeout(read, 15000)
      }
    }
    void read()
    return () => { active = false; clearTimeout(timer) }
  }, [manualAvailable, manualChain])

  async function submitManual(action: object) {
    setManualBusy(true)
    setManualError('')
    try { setManualOrder(await readManualOrder(manualChain, action)) }
    catch (error) { setManualError(error instanceof Error ? error.message : 'Manual order unavailable') }
    finally { setManualBusy(false) }
  }
  const [orderType, setOrderType] = useState<'market' | 'limit'>('market')
  const [amount, setAmount] = useState('')
  const [limits, setLimits] = useState({ cap: '', price: '' })
  const limit = limits[measure]
  const [draft, setDraft] = useState<{ text: string; measure: Measure }>()
  const [presets, setPresets] = useState(initialPresets)
  const [editing, setEditing] = useState(false)
  const [values, setValues] = useState<string[]>([])
  const [presetError, setPresetError] = useState('')
  function selectSide(next: Side) {
    if (next === side) return
    setSide(next); setAmount(''); setDraft(undefined); setEditing(false); setPresetError('')
  }
  function savePresets(event: FormEvent) {
    event.preventDefault()
    if (!values.every(v => validAmount(v.trim(), side))) { setPresetError('Enter four valid positive amounts.'); return }
    const next = { ...presets, [side]: values.map(v => v.trim()) }
    setPresets(next); writePreference('overnight-live-amounts', JSON.stringify(next)); setEditing(false); setPresetError('')
    notify('Amount presets saved')
  }
  const liveMarket = manualAvailable && orderType === 'market'
  const fullExit = liveMarket && side === 'sell'
  const unit = side === 'buy' ? chain.ticker + (liveMarket ? ' eq.' : '') : '% of position'
  const formValid = (fullExit ? Boolean(position) : validAmount(amount, side)) && (orderType === 'market' || Number(limit) > 0)
  return <ResizableCard resizeId="execution" className="panel execution" aria-label="Execution ticket">
    <div className="panel-head">
      <div className="panel-title">
        <CoinIcon image={pool?.image} symbol={pool?.symbol} name={pool?.name ?? chain.label} size="sm" />
        <h2>Execution</h2>
      </div>
      <span className="pill">{mode === 'live' ? 'Live worker' : mode === 'shadow' ? 'Awaiting live signer' : 'Market data only'}</span>
    </div>
    <div className="execution-body">
      <dl className="position-strip">
        <div><dt>Invested</dt><dd>{position ? position.spent + ' ETH eq.' : '—'}</dd></div>
        <div><dt>Position</dt><dd>{position ? 'Open' : 'Flat'}</dd></div>
        <div><dt>{measure === 'cap' ? 'Market cap' : 'Price'}</dt><dd>{marketValue(measure === 'cap' ? pool?.marketCap : pool?.price, measure)}</dd></div>
      </dl>
      <div className="segments trade-side" aria-label="Order side">
        <Button className="buy-segment" aria-pressed={side === 'buy'} onClick={() => selectSide('buy')}>Buy</Button>
        <Button className="sell-segment" aria-pressed={side === 'sell'} onClick={() => selectSide('sell')}>Sell</Button>
      </div>
      {!editing && <form onSubmit={event => {
        event.preventDefault()
        if (!formValid || !pool) return
        if (liveMarket) {
          void submitManual({ action: 'review', side: side.toUpperCase(), pool: pool.pool, wallet, amount })
          return
        }
        const message = `${side === 'buy' ? 'Buy' : 'Sell'} ${amount} ${unit} · ${pool.name} · ${orderType === 'limit' ? 'Limit at ' + marketValue(Number(limit), measure) + (measure === 'cap' ? ' market cap' : '') : 'Market draft'}`
        setDraft({ text: message, measure }); notify('Order draft prepared')
      }}>
        <div className="segments order-type" aria-label="Order type">
          <Button type="button" aria-pressed={orderType === 'market'} onClick={() => { setOrderType('market'); setDraft(undefined) }}>Market</Button>
          <Button type="button" aria-pressed={orderType === 'limit'} onClick={() => { setOrderType('limit'); setDraft(undefined) }}>Limit</Button>
        </div>
        {fullExit ? <p>Sell the full tracked position.</p> : <><Label className="amount-field"><span>Amount</span><Input aria-label={`Amount in ${unit}`} inputMode="decimal" value={amount}
          placeholder="0" onChange={e => { setAmount(e.target.value); setDraft(undefined) }}/><span>{unit}</span></Label>
        <div className="amount-presets" aria-label="Amount presets">
          {presets[side].map((value, i) => <Button type="button" key={i} aria-pressed={amount === value}
            onClick={() => { setAmount(value); setDraft(undefined) }}>{value}{side === 'sell' ? '%' : ''}</Button>)}
          <Button type="button" onClick={() => { setValues([...presets[side]]); setEditing(true) }}>Edit</Button>
        </div>
        </>}
        {orderType === 'limit' && <Label className="amount-field limit-field"><span>{measure === 'cap' ? 'Limit market cap' : 'Limit price'}</span>
          <Input aria-label={measure === 'cap' ? 'Limit market cap USD' : 'Limit price USD'} type="number" min="0" step="any" value={limit} placeholder="0.00"
            onChange={e => { setLimits({ ...limits, [measure]: e.target.value }); setDraft(undefined) }}/><span>USD</span></Label>}
        <Button className="draft-action" type="submit" disabled={!pool || !formValid || manualBusy || (liveMarket && side === 'buy' && !manualBuyApproved)}>Review {side}{liveMarket ? ' quote' : ' draft'}</Button>
        <p className="rail-note">{liveMarket ? side === 'buy' && !manualBuyApproved ? 'Select a worker-approved pool for a live buy.' : 'Uses the existing desk wallet and worker limits.' : 'Draft only. No transaction will be submitted.'}</p>
        {manualError && <p role="alert">{manualError}</p>}
        {manualAvailable && manualOrder && <div className="draft-result" role="status">
          <p>{manualOrder.side} · {manualOrder.status} {manualOrder.message}</p>
          {manualOrder.status === 'quoted' && manualOrder.minOut && <>
            <p>Input: {manualOrder.side === 'BUY' ? manualOrder.amount + ' ' + manualOrder.currency + ' ' + chain.ticker : 'full tracked position'}</p>
            <p>Minimum output: {formatUnits(BigInt(manualOrder.minOut), manualOrder.outputDecimals ?? 18)} · {manualOrder.outputAsset}</p>
            <p>Gas cap per transaction: {manualOrder.feeCap} {chain.ticker}. Expires {new Date(manualOrder.expiresAt).toLocaleTimeString()}.</p>
            <Button type="button" disabled={manualBusy || manualOrder.pool !== pool?.pool || Date.now() >= manualOrder.expiresAt}
              onClick={() => void submitManual({ action: 'confirm', orderId: manualOrder.orderId })}>Confirm {manualOrder.side.toLowerCase()}</Button>
          </>}
          {manualOrder.hash && <a href={chain.explorer + '/tx/' + manualOrder.hash} target="_blank" rel="noreferrer">View transaction</a>}
        </div>}
        {draft?.measure === measure && <p className="draft-result" role="status">{draft.text}. No order placed.</p>}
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
      <div className="rail-signer"><span>Execution signer</span><strong>{wallet ? <a href={chain.explorer + '/address/' + wallet}>{short(wallet)}</a> : 'Waiting for worker'}</strong></div>
    </div>
  </ResizableCard>
}

export function TradePanel({ pool, pools, market, position, pending, activity, mode, wallet, chain, measure, onSelectPool }: {
  pool?: Pool; pools?: Pool[]; market?: { trades: Trade[]; checkedAt: string }; position: Position | null;
  pending?: Pending | null; activity: Activity[]; mode: 'shadow' | 'live' | 'unavailable'; wallet?: string; chain: Chain; measure: Measure
  onSelectPool?: (pool: string) => void
}) {
  const [tab, setTab] = useState<'trades' | 'positions' | 'orders' | 'activity' | 'pools'>('pools')
  const [filter, setFilter] = useState<'all' | 'buy' | 'sell' | 'mine'>('all')
  const multiplier = capMultiplier(pool)
  const trades = (market?.trades ?? []).filter(trade => filter === 'all' || filter === trade.side ||
    (filter === 'mine' && wallet && trade.maker?.toLowerCase() === wallet.toLowerCase()))
  const positionPool = position ? pools?.find(item => item.pool === position.pool) : undefined
  return <ResizableCard resizeId="trades" className="panel trade-panel" id="activity">
    <div className="trade-panel-head">
      <div className="trade-tabs" aria-label="Trade panel view">
        {(['trades', 'positions', 'orders', 'activity', 'pools'] as const).map(value =>
          <Button key={value} aria-pressed={tab === value} onClick={() => setTab(value)}>{value}</Button>)}
      </div>
      {tab === 'trades' && <div className="trade-filters" aria-label="Trade filter">
        {(['all', 'buy', 'sell', 'mine'] as const).map(value =>
          <Button key={value} aria-pressed={filter === value} onClick={() => setFilter(value)}>{value}</Button>)}
      </div>}
    </div>
    {tab === 'trades' && (trades.length > 0 ? <div className="trade-scroll table-wrap"><Table>
      <TableHeader><TableRow><TableHead>Time</TableHead><TableHead>Side</TableHead><TableHead title={measure === 'cap' ? 'Estimated using current circulating supply' : 'Token execution price in USD'}>{measure === 'cap' ? 'Market cap' : 'Price'}</TableHead><TableHead>Token amount</TableHead><TableHead>Total USD</TableHead><TableHead>Maker</TableHead><TableHead>Transaction</TableHead></TableRow></TableHeader>
      <TableBody>{trades.map(trade => {
        const unitPrice = trade.tokenPrice ?? (trade.usd && trade.amount ? trade.usd / trade.amount : null)
        const shown = measure === 'price' ? unitPrice : unitPrice && multiplier ? unitPrice * multiplier : null
        return <TableRow key={trade.id}><TableCell>{time(trade.at)}</TableCell><TableCell className={'side-' + trade.side}>{trade.side}</TableCell>
        <TableCell>{marketValue(shown, measure)}</TableCell>
        <TableCell>{trade.amount === null ? '—' : quantity.format(trade.amount)}</TableCell>
        <TableCell>{trade.usd === null ? '—' : price.format(trade.usd)}</TableCell>
        <TableCell>{trade.maker && chain.explorer ? <a href={chain.explorer + '/address/' + trade.maker}>{short(trade.maker)}</a> : trade.maker ? short(trade.maker) : '—'}</TableCell>
        <TableCell>{chain.explorer ? <a href={chain.explorer + '/tx/' + trade.hash} target="_blank" rel="noreferrer">View ↗</a> : short(trade.hash)}</TableCell></TableRow>
      })}</TableBody>
    </Table></div> : <p className="empty">{market ? 'No trades match this view.' : 'Waiting for the selected pool\'s market trades.'}</p>)}
    {tab === 'positions' && (position ? <div className="table-wrap"><Table><TableHeader><TableRow><TableHead>Pool</TableHead><TableHead>Opened</TableHead><TableHead>Invested</TableHead><TableHead>Mode</TableHead></TableRow></TableHeader>
      <TableBody><TableRow><TableHead scope="row"><span className="position-cell">
        <CoinIcon image={positionPool?.image} symbol={positionPool?.symbol} name={position.name} size="sm" />
        {position.name}
      </span></TableHead><TableCell>{time(position.openedAt)}</TableCell><TableCell>{position.spent} ETH eq.</TableCell><TableCell>{mode}</TableCell></TableRow></TableBody></Table></div> :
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
    {tab === 'pools' && onSelectPool && <PoolsTable pools={pools ?? []} selected={pool?.pool} onSelect={onSelectPool} chain={chain}/>}
    {tab === 'pools' && !onSelectPool && <p className="empty">Pool selection not available.</p>}
  </ResizableCard>
}

function PoolsTable({ pools, selected, onSelect, chain }: {
  pools: Pool[]
  selected?: string
  onSelect: (pool: string) => void
  chain: Chain
}) {
  return <div className="pools-table-wrap">
    <div className="pools-header">
      <span className="pools-count">{pools.length} {chain.id === 'eth' ? 'recent or monitored pools' : 'pools discovered'}</span>
    </div>
    {pools.length > 0 ? (
      <div className="table-container pools-table">
        <Table aria-label="Discovered pools">
          <TableHeader><TableRow>
            <TableHead>Pool</TableHead>
            <TableHead>Price</TableHead>
            <TableHead>Liquidity</TableHead>
            <TableHead>Status</TableHead>
          </TableRow></TableHeader>
          <TableBody>{pools.map(pool => {
            const isSelected = pool.pool === selected
            const fee = pool.feeBps ?? deriveFeeFromName(pool.name)
            const status = pool.stage || (fee != null ? formatFeeBps(fee) : 'Discovered')
            return <TableRow key={pool.pool} className={isSelected ? 'selected' : ''}>
              <TableCell>
                <div className="pool-cell">
                  <CoinIcon image={pool.image} symbol={pool.symbol} name={pool.name} size="sm" />
                  <span className="pool-token">
                    <span className="pool-symbol">{pool.symbol || pool.name.split('/')[0]?.trim() || '?'}</span>
                    <a className="pool-addr" href={chain.explorer + '/address/' + pool.pool} target="_blank" rel="noopener noreferrer" title={pool.pool}>
                      {short(pool.pool)}
                    </a>
                  </span>
                </div>
              </TableCell>
              <TableCell>{price.format(pool.price)}</TableCell>
              <TableCell>{compactUSD.format(pool.liquidity)}</TableCell>
              <TableCell>
                <div className="pools-status">
                  <span>{status}</span>
                  {fee != null && <span className="pools-fee">{formatFeeBps(fee)}</span>}
                  <Button type="button" className="pools-use" aria-pressed={isSelected} onClick={() => onSelect(pool.pool)}>
                    {isSelected ? 'Selected' : 'Use'}
                  </Button>
                </div>
              </TableCell>
            </TableRow>
          })}</TableBody>
        </Table>
      </div>
    ) : <p className="pools-empty">Scanning for pools…</p>}
  </div>
}
