import { lazy, Suspense, useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { Button, ResizableCard, Input, Label, Switch } from './ui'

import { capMultiplier, type Chain, type Measure } from './markets'
import { CoinIcon } from './terminal-controls'
import { compactUSD, price, time, type Pool, type Trade, formatPoolAge, deriveFeeFromName, formatFeeBps } from './workspace'
import { WalletPanel } from './wallet-panel'
import type { Withdrawal, WithdrawalDraft } from './withdrawal'

export type Risk = { sizeBps: number | null; liquidityUsd: number; takeProfitBps: number; paused: boolean; revision: string }
export type Limits = { ticketCap: string; dailyLoss: string; feeCap: string; maxWithdrawalEth?: string }
export type Candle = [number, number, number, number, number, number]
export type ChartData = Record<string, { candles: Candle[]; checkedAt: string }>
type Plot = { render: (options: object) => void; dispose: () => void }
declare global {
  interface Window {
    OvernightOpenCharts?: { mount: (node: HTMLElement) => Plot }
  }
}

export const defaultRisk: Risk = { sizeBps: null, liquidityUsd: 20000, takeProfitBps: 2500, paused: false, revision: '' }

export function RiskPanel({ current, limits, shadow, applied, save, notify }: {
  current: Risk | null; limits?: Limits; shadow: boolean; applied?: Omit<Risk, 'revision'>;
  save: (risk: Risk) => Promise<void>; notify?: (text: string) => void;
}) {
  const [saving, setSaving] = useState(false)
  const [notice, setNotice] = useState('')
  async function update(next: Risk) {
    setSaving(true)
    setNotice('')
    try { await save(next); setNotice('Settings saved.'); notify?.('Risk settings saved') }
    catch { setNotice('Couldn\'t save settings. Refresh to check for changes before trying again.') }
    finally { setSaving(false) }
  }
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!current) return
    const data = new FormData(event.currentTarget)
    const size = data.get('size')
    await update({ revision: current.revision, sizeBps: size ? Math.round(Number(size) * 100) : null,
      liquidityUsd: Number(data.get('liquidity')), takeProfitBps: Math.round(Number(data.get('target')) * 100),
      paused: data.get('paused') === 'on' })
  }
  const active = current && applied && (
    current.sizeBps === applied.sizeBps && current.liquidityUsd === applied.liquidityUsd &&
    current.takeProfitBps === applied.takeProfitBps && current.paused === applied.paused
  )
  return <ResizableCard resizeId="risk" className="panel desk-tool" id="risk">
    <div className="panel-head"><div><h2>Risk settings</h2><p>Changes apply to new entries. Open positions keep their original exit settings.</p></div>
      {current && <span className={'pill ' + (active ? 'good' : '')}>{active ? 'Applied' : 'Awaiting worker'}</span>}</div>
    {current ? <form key={current.revision} onSubmit={submit} className="tool-body">
      <fieldset className="risk-fields" disabled={saving}>
        <Label>Position size (%)<Input name="size" type="number" min=".01" max="100" step=".01" placeholder="Use ticket cap"
          defaultValue={current.sizeBps === null ? '' : current.sizeBps / 100}/></Label>
        <Label>Liquidity floor (USD)<Input name="liquidity" type="number" required min="0" max="1000000000" step="1" defaultValue={current.liquidityUsd}/></Label>
        <Label>Take profit (%)<Input name="target" type="number" required min=".01" max="10000" step=".01" defaultValue={current.takeProfitBps / 100}/></Label>
        <Label className="check-field"><Input name="paused" type="checkbox" defaultChecked={current.paused}/> Pause new entries</Label>
      </fieldset>
      {limits && <p className="tool-note">Ticket cap {limits.ticketCap} ETH equivalent · Daily loss limit {limits.dailyLoss} ETH equivalent · Gas cap {limits.feeCap} ETH per transaction.</p>}
      <p className="tool-note">{shadow ? 'Shadow sizing uses the ticket cap as the simulated budget.' : 'Position sizing uses the available execution wallet balance, up to the ticket cap.'}</p>
      <div className="tool-actions"><Button type="submit" disabled={saving}>{saving ? 'Saving…' : 'Save settings'}</Button>
        <Button type="button" disabled={saving} onClick={() => void update({ ...defaultRisk, revision: current.revision, paused: current.paused })}>Restore sizing defaults</Button>
        <span role="status">{notice}</span></div>
    </form> : <p className="empty">Waiting for risk settings.</p>}
  </ResizableCard>
}

export type WorkerControl = { enabled: boolean; running: boolean | null; updatedAt: string | null; message?: string | null }

export function WorkerCard({ worker, busy, error, onToggle, available, chainLabel }: {
  worker: WorkerControl | null; busy: boolean; error: string;
  onToggle: (enabled: boolean) => Promise<void>; available: boolean; chainLabel: string
}) {
  const enabled = worker?.enabled ?? false
  return <ResizableCard resizeId="worker" className="panel desk-tool worker-card" id="worker" minHeight={150}>
    <div className="panel-head"><div><h2>{chainLabel} worker</h2><p>{available ? `Starts or stops the ${chainLabel} chain worker. Other chains keep their own worker state.` : 'This chain uses market data only; there is no live worker to control.'}</p></div>
      <span className={'pill ' + (available && worker?.enabled ? 'good' : '')}>{!available ? 'No worker' : worker?.enabled ? 'Enabled' : 'Disabled'}</span></div>
    <div className="tool-body">
      <div className="worker-row">
        <div><span className="worker-label">{!available ? 'No live worker' : busy ? 'Updating…' : enabled ? 'Enabled' : 'Disabled'}</span>
          <span className="worker-detail">{!available ? 'No worker is running for this chain.' : worker?.message ?? (worker ? 'Desired worker state' : 'Checking…')}</span></div>
        <Switch checked={enabled} disabled={busy || !worker || !available} onChange={() => void onToggle(!enabled)} label={`${chainLabel} worker enabled`}/>
      </div>
      {available && worker?.updatedAt && <p className="tool-note">Desired state updated {time(worker.updatedAt)}.</p>}
      {error && <p className="tool-note worker-error" role="status">{error}</p>}
    </div>
  </ResizableCard>
}

const isAddress = (v: unknown): v is string => typeof v === 'string' && /^0x[a-f\d]{40}$/i.test(v)

export function WalletFloat({ theme, registerLock, open, minimize, saveWithdrawal, readWithdrawal, notify, maxWithdrawal }: {
  theme: 'light' | 'dark'; registerLock: (lock?: () => Promise<void>) => void
  open: boolean; minimize: () => void
  saveWithdrawal: (draft: WithdrawalDraft) => Promise<Withdrawal>
  readWithdrawal: (id: string) => Promise<Withdrawal | null>
  notify?: (text: string) => void; maxWithdrawal?: string
}) {
  return <ResizableCard resizeId="wallets" resizeFrom="top" className="panel desk-tool wallet-float"
    id="wallet" hidden={!open} aria-labelledby="wallet-heading">
    <div className="panel-head wallet-heading">
      <div className="panel-title">
        <span className="wallet-icon" aria-hidden="true">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
            <path d="M20 8V6a2 2 0 0 0-2-2H5a2 2 0 0 0 0 4h15a2 2 0 0 1 2 2v2m0 4v2a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6m19 6h-5a2 2 0 1 0 0 4h5v-4Z"/>
          </svg>
        </span>
        <h2 id="wallet-heading">Wallet</h2>
      </div>
      <Button type="button" className="wallet-minimize" onClick={minimize} aria-label="Minimize wallet" title="Minimize wallet">−</Button>
    </div>
    <div className="tool-body">
      <WalletPanel saveWithdrawal={saveWithdrawal} readWithdrawal={readWithdrawal} notify={notify} maxWithdrawal={maxWithdrawal} />
    </div>
  </ResizableCard>
}

function aggregate(candles: Candle[], interval: number): Candle[] {
  if (interval === 5) return candles
  const grouped = new Map<number, Candle>()
  for (const [time, open, high, low, close, volume] of candles) {
    const start = Math.floor(time / (interval * 60)) * interval * 60
    const previous = grouped.get(start)
    grouped.set(start, previous
      ? [start, previous[1], Math.max(previous[2], high), Math.min(previous[3], low), close, previous[5] + volume]
      : [start, open, high, low, close, volume])
  }
  return [...grouped.values()]
}

export function tradeMarkers(trades: Trade[], candleTimes: number[], interval: number) {
  const visible = new Set(candleTimes)
  const buckets = new Map<number, { buy: number; sell: number }>()
  for (const trade of trades) {
    if (trade.side !== 'buy' && trade.side !== 'sell') continue
    const time = Math.floor(Date.parse(trade.at) / (interval * 60_000)) * interval * 60
    if (!visible.has(time)) continue
    const bucket = buckets.get(time) ?? { buy: 0, sell: 0 }
    bucket[trade.side]++
    buckets.set(time, bucket)
  }
  return [...buckets].sort(([a], [b]) => a - b).flatMap(([time, count]) => [
    ...(count.buy ? [{ time, position: 'belowBar', color: '#05CC6F', shape: 'arrowUp',
      text: count.buy > 1 ? `B ${count.buy}` : 'B' }] : []),
    ...(count.sell ? [{ time, position: 'aboveBar', color: '#F87171', shape: 'arrowDown',
      text: count.sell > 1 ? `S ${count.sell}` : 'S' }] : []),
  ])
}

function PoolInfoPanel({ pool }: { pool: Pool }) {
  const ageInfo = formatPoolAge(pool.createdAt)
  const feeBps = pool.feeBps ?? deriveFeeFromName(pool.name)

  return <div className="chart-readouts chart-pool-info" aria-label="Pool details">
    <span><small>Age</small><strong className={ageInfo.isReady ? 'ready' : 'warn'}>
      {ageInfo.isReady ? '✓ Ready' : ageInfo.text}
    </strong></span>
    <span><small>Fee</small><strong>{formatFeeBps(feeBps)}</strong></span>
    {Boolean(pool.tickSpacing) && <span><small>Tick spacing</small><strong>{pool.tickSpacing}</strong></span>}
    {pool.stage && <span><small>Status</small><strong className={pool.stage !== 'running' ? 'warn' : undefined}>
      {pool.stage === 'running' ? 'Trading' : pool.stage}
    </strong></span>}
    {!ageInfo.isReady && ageInfo.qualifiesIn && <strong className="chart-countdown">{ageInfo.qualifiesIn}</strong>}
  </div>
}

export function PoolChart({ pools, selected, choose, charts, theme, measure, setMeasure, chain, refresh, stale, trades }: {
  pools: Pool[]; selected: string; choose: (pool: string) => void; charts?: ChartData; theme: 'light' | 'dark'
  measure: Measure; setMeasure: (next: Measure) => void; chain: Chain; refresh: () => void; stale?: boolean; trades?: Trade[]
}) {
  const [interval, setInterval] = useState(5)
  const host = useRef<HTMLDivElement>(null)
  const chart = useRef<Plot | null>(null)
  const pool = pools.find(item => item.pool === selected) ?? pools[0]
  const data = pool && charts?.[pool.pool]
  const degenViewUrl = pool && /^0x[0-9a-f]{40}(?:[0-9a-f]{24})?$/.test(pool.pool)
    ? 'http://127.0.0.1:18765/v1/candles/' + chain.id + '/' + pool.pool : undefined
  const [degenViewFeedback, setDegenViewFeedback] = useState<{ url: string; copied: boolean }>()
  async function copyDegenViewUrl(url: string) {
    try {
      await navigator.clipboard.writeText(url)
      setDegenViewFeedback({ url, copied: true })
    } catch {
      setDegenViewFeedback({ url, copied: false })
    }
  }
  const cap = measure === 'cap' ? capMultiplier(pool) : null
  const multiplier = cap ?? 1
  const chartMeasure = cap === null ? 'price' : 'cap'
  const measureNote = measure === 'cap' && cap === null ? 'Market cap unavailable · chart shows price.' : undefined
  const candles = useMemo(() => aggregate(data?.candles ?? [], interval).map(
    ([time, open, high, low, close, volume]) => ({
      time, open: open * multiplier, high: high * multiplier, low: low * multiplier, close: close * multiplier, volume
    })
  ), [data, interval, multiplier])
  const [showTrades, setShowTrades] = useState(true)
  const markers = useMemo(() => showTrades && trades?.length
    ? tradeMarkers(trades, candles.map(candle => candle.time), interval) : [], [trades, candles, interval, showTrades])
  const ready = candles.length > 0 && Boolean(window.OvernightOpenCharts)
  useEffect(() => {
    if (!ready || !host.current) return
    const plot = window.OvernightOpenCharts!.mount(host.current)
    chart.current = plot
    return () => { plot.dispose(); chart.current = null }
  }, [ready, pool?.pool, measure])
  useEffect(() => {
    if (!ready) return
    const close = candles.at(-1)!.close
    chart.current?.render({
      candles, timeframe: interval === 60 ? '1h' : interval + 'm', markers, theme, symbol: pool?.symbol || pool?.name,
      measureNote, pipDigits: chartMeasure === 'cap' ? 2 : Math.max(2, Math.min(19, 4 - Math.floor(Math.log10(close))))
    })
  }, [ready, candles, interval, pool, theme, chartMeasure, measureNote, markers])
  const headline = measure === 'cap' ? pool?.marketCap : pool?.price
  const label = measure === 'cap' ? 'Market cap' : 'Price'
  
  return <ResizableCard className="panel chart-card" id="chart" resizeId="chart" minHeight={245}>
    <h1 className="sr-only">{pool?.name ?? chain.label}</h1>
    {stale && <p className="notice" role="status">{data ? 'Chart data is stale.' : 'Chart data is temporarily unavailable.'}</p>}
    <div className="chart-toolbar" role="region" aria-label="Chart controls">
      <div className="chart-pool-picker">
        <CoinIcon image={pool?.image} symbol={pool?.symbol} name={pool?.name ?? chain.label} size="sm" />
        <select aria-label="Chart pool" title={pool?.name} value={pool?.pool ?? ''} onChange={e => choose(e.target.value)}>
          {pools.length ? pools.map(item => {
            const ageInfo = formatPoolAge(item.createdAt)
            return <option key={item.pool} value={item.pool}>{item.name}{!ageInfo.isReady ? ` (${ageInfo.text})` : ''}</option>
          }) : <option value="">No pools</option>}
        </select>
      </div>
      <div className="chart-readouts chart-metrics" aria-label="Market metrics">
        <span><small>{label}</small><strong>{headline ? (measure === 'cap' ? compactUSD : price).format(headline) : '—'}</strong></span>
        {pool && <><span><small>Liquidity</small><strong>{compactUSD.format(pool.liquidity)}</strong></span>
          <span><small>5m buys / sells</small><strong>{pool.buys ?? '—'} / {pool.sells ?? '—'}</strong></span></>}
      </div>
      {pool && <PoolInfoPanel pool={pool}/>}
      <div className="chart-actions">
        <div className="chart-segments" role="group" aria-label="Candle interval">
          {[5, 15, 30, 60].map(minutes => <Button key={minutes} aria-pressed={minutes === interval} onClick={() => setInterval(minutes)}>
            {minutes === 60 ? '1h' : minutes + 'm'}</Button>)}
        </div>
        <div className="chart-segments" role="group" aria-label="Market display"
          title={measure === 'cap' ? 'Historical market cap estimated using current circulating supply, where available' : 'Token price in USD'}>
          <Button aria-pressed={measure === 'price'} onClick={() => setMeasure('price')}>Price</Button>
          <Button aria-pressed={measure === 'cap'} onClick={() => setMeasure('cap')}>Market cap</Button>
        </div>
        <Button type="button" className="chart-trades-toggle" aria-pressed={showTrades} onClick={() => setShowTrades(value => !value)}
          title="Show recent market buys and sells on the chart">Trades</Button>
        {degenViewUrl && <Button type="button" title="Copy the local DegenView candle feed URL"
          aria-label="Copy DegenView feed URL" onClick={() => void copyDegenViewUrl(degenViewUrl)}>DegenView</Button>}
        <Button type="button" className="chart-refresh" aria-label="Refresh market data" title="Refresh market data" onClick={refresh}>↻</Button>
      </div>
    </div>
    {degenViewFeedback && degenViewFeedback.url === degenViewUrl && (degenViewFeedback.copied
      ? <p className="notice" role="status">Feed copied. Add it as a web API in DegenView.</p>
      : <label className="notice">DegenView feed URL <input readOnly value={degenViewUrl}
        onFocus={event => event.currentTarget.select()}/></label>)}
    {ready ? <div ref={host} className="pool-chart" aria-label={label + ' candlestick and volume chart'}/> :
      <p className="chart-empty" role="status">{pool ? 'Waiting for candles for this pool.' : 'Waiting for pools on ' + chain.label + '.'}</p>}
  </ResizableCard>
}
