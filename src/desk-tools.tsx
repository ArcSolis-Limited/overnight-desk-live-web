import { lazy, Suspense, useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { parseEther } from 'viem'
import { Button, ResizableCard, Input, Label, Switch } from './ui'

import { capMultiplier, type Chain, type Measure } from './markets'
import { CoinIcon } from './terminal-controls'
import { TradingViewChart } from './tradingview-chart'
import { compactUSD, price, time, type Pool, type Trade, formatPoolAge, deriveFeeFromName, formatFeeBps } from './workspace'

export type Risk = { sizeBps: number | null; liquidityUsd: number; takeProfitBps: number; paused: boolean; revision: string;
  ticketCap?: string | null; dailyLoss?: string | null; feeCap?: string | null }
export type Limits = { ticketCap: string; dailyLoss: string; feeCap: string; maxWithdrawalEth?: string }
import type { Candle, ChartInterval } from './market-data'
export type { Candle } from './market-data'
export type ChartData = Record<string, { candles: Candle[]; checkedAt: string; baseToken?: string }>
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
  const [notice, setNotice] = useState<{ text: string; error: boolean } | null>(null)
  async function update(next: Risk) {
    setSaving(true)
    setNotice(null)
    try { await save(next); setNotice({ text: 'Settings saved.', error: false }); notify?.('Risk settings saved') }
    catch { setNotice({ text: 'Settings could not be saved. Refresh to check for changes before trying again.', error: true }) }
    finally { setSaving(false) }
  }
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!current) return
    const data = new FormData(event.currentTarget)
    const size = data.get('size')
    const ticketCap = String(data.get('ticketCap'))
    const dailyLoss = String(data.get('dailyLoss'))
    const feeCap = String(data.get('feeCap'))
    if ([ticketCap, dailyLoss, feeCap].some(value => !/^[0-9]{1,18}([.][0-9]{1,18})?$/.test(value) || parseEther(value) <= 0n)) {
      setNotice({ text: 'Settings not saved. Enter positive ETH limits with up to 18 decimal places.', error: true })
      return
    }
    if (parseEther(dailyLoss) < parseEther(ticketCap)) {
      setNotice({ text: `Settings not saved. Daily loss limit (${dailyLoss} ETH) must be at least the ticket cap (${ticketCap} ETH).`, error: true })
      return
    }
    await update({ revision: current.revision, sizeBps: size ? Math.round(Number(size) * 100) : null,
      liquidityUsd: Number(data.get('liquidity')), takeProfitBps: Math.round(Number(data.get('target')) * 100),
      paused: data.get('paused') === 'on', ticketCap, dailyLoss, feeCap })
  }
  const active = current && applied && (
    current.sizeBps === applied.sizeBps && current.liquidityUsd === applied.liquidityUsd &&
    current.takeProfitBps === applied.takeProfitBps && current.paused === applied.paused &&
    (current.ticketCap ?? null) === (applied.ticketCap ?? null) &&
    (current.dailyLoss ?? null) === (applied.dailyLoss ?? null) &&
    (current.feeCap ?? null) === (applied.feeCap ?? null)
  )
  return <ResizableCard resizeId="risk" className="panel desk-tool" id="risk">
    <div className="panel-head"><div><h2>Risk settings</h2><p>Changes apply to new entries. Open positions keep their original exit settings.</p></div>
      {current && <span className={'pill ' + (active ? 'good' : '')}>{active ? 'Applied' : 'Awaiting worker'}</span>}</div>
    {current ? <form key={[current.revision, current.ticketCap ?? limits?.ticketCap, current.dailyLoss ?? limits?.dailyLoss, current.feeCap ?? limits?.feeCap].join(':')} onSubmit={submit} className="tool-body">
      {notice && <p className={notice.error ? 'risk-error' : 'tool-note'} role={notice.error ? 'alert' : 'status'}>{notice.text}</p>}
      <fieldset className="risk-fields" disabled={saving}>
        <Label>Position size (%)<Input name="size" type="number" min=".01" max="100" step=".01" placeholder="Use ticket cap"
          defaultValue={current.sizeBps === null ? '' : current.sizeBps / 100}/></Label>
        <Label>Liquidity floor (USD)<Input name="liquidity" type="number" required min="0" max="1000000000" step="1" defaultValue={current.liquidityUsd}/></Label>
        <Label>Take profit (%)<Input name="target" type="number" required min=".01" max="10000" step=".01" defaultValue={current.takeProfitBps / 100}/></Label>
        <Label>Ticket cap (ETH equivalent)<Input name="ticketCap" type="text" inputMode="decimal" required pattern="[0-9]+([.][0-9]{1,18})?" defaultValue={current.ticketCap ?? limits?.ticketCap ?? '0.001'}/></Label>
        <Label>Daily loss limit (ETH equivalent)<Input name="dailyLoss" type="text" inputMode="decimal" required pattern="[0-9]+([.][0-9]{1,18})?" defaultValue={current.dailyLoss ?? limits?.dailyLoss ?? '0.003'}/></Label>
        <Label>Gas fee cap (ETH per transaction)<Input name="feeCap" type="text" inputMode="decimal" required pattern="[0-9]+([.][0-9]{1,18})?" defaultValue={current.feeCap ?? limits?.feeCap ?? '0.0001'}/></Label>
        <Label className="check-field"><Input name="paused" type="checkbox" defaultChecked={current.paused}/> Pause new entries</Label>
      </fieldset>
      {limits && <p className="tool-note">Ticket cap {limits.ticketCap} ETH equivalent · Daily loss limit {limits.dailyLoss} ETH equivalent · Gas cap {limits.feeCap} ETH per transaction.</p>}
      <p className="tool-note">{shadow ? 'Shadow sizing uses the ticket cap as the simulated budget.' : 'Position sizing uses the available execution wallet balance, up to the ticket cap.'}</p>
      <div className="tool-actions"><Button type="submit" disabled={saving}>{saving ? 'Saving…' : 'Save settings'}</Button>
        <Button type="button" disabled={saving} onClick={() => void update({ ...current, ...defaultRisk, revision: current.revision, paused: current.paused })}>Restore sizing defaults</Button>
        <Button type="button" disabled={saving} onClick={() => void update({ ...current, ticketCap: null, dailyLoss: null, feeCap: null })}>Reset all three limits</Button>
      </div>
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

export function WalletFloat({ open, minimize, children }: {
  open: boolean; minimize: () => void; children: React.ReactNode
}) {
  return <section className="panel desk-tool wallet-float"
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
    <div className="tool-body">{children}</div>
  </section>
}

function aggregate(candles: Candle[], interval: number): Candle[] {
  if (interval === 1 || interval === 5) return candles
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

export function PoolChart({ pools, selected, choose, charts, theme, measure, setMeasure, chain, refresh, stale, trades, interval, setInterval, onEarlierRange }: {
  pools: Pool[]; selected: string; choose: (pool: string) => void; charts?: ChartData; theme: 'light' | 'dark'
  measure: Measure; setMeasure: (next: Measure) => void; chain: Chain; refresh: () => void; stale?: boolean; trades?: Trade[]
  interval: ChartInterval; setInterval: (interval: ChartInterval) => void; onEarlierRange?: () => Promise<void>
}) {
  const loadEarlier = useRef(onEarlierRange)
  loadEarlier.current = onEarlierRange
  const onVisibleRange = (from: number) => {
    if (from <= 12) void loadEarlier.current?.()
  }
  const host = useRef<HTMLDivElement>(null)
  const chart = useRef<Plot | null>(null)
  const pool = pools.find(item => item.pool === selected)
  const data = pool && charts?.[pool.pool]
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
  }, [ready, pool?.pool, measure, interval])
  useEffect(() => {
    if (!ready) return
    const close = candles.at(-1)!.close
    chart.current?.render({
      candles, onVisibleRange, timeframe: interval === 60 ? '1h' : interval + 'm', markers, theme, symbol: pool?.symbol || pool?.name,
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
        <select aria-label="Chart pool" title={pool?.name} value={selected} onChange={e => choose(e.target.value)}>
          {!pool && <option value={selected} disabled>{selected ? 'Selected pool unavailable' : 'No pools'}</option>}
          {pools.map(item => {
            const ageInfo = formatPoolAge(item.createdAt)
            return <option key={item.pool} value={item.pool}>{item.name}{!ageInfo.isReady ? ` (${ageInfo.text})` : ''}</option>
          })}
        </select>
      </div>
      <div className="chart-readouts chart-metrics" aria-label="Market metrics">
        <span><small>{label}</small><strong>{headline ? (measure === 'cap' ? compactUSD : price).format(headline) : '—'}</strong></span>
        {pool && <><span><small>Liquidity</small><strong>{compactUSD.format(pool.liquidity)}</strong></span>
          {pool.volumes?.h24 !== undefined && <span><small>24h volume</small><strong>{compactUSD.format(pool.volumes.h24)}</strong></span>}
          {pool.fdv != null && <span><small>FDV</small><strong>{compactUSD.format(pool.fdv)}</strong></span>}
          <span><small>5m buys / sells</small><strong>{pool.buys ?? '—'} / {pool.sells ?? '—'}</strong></span></>}
      </div>
      {pool && <PoolInfoPanel pool={pool}/>}
      <div className="chart-actions">
        <div className="chart-segments" role="group" aria-label="Candle interval">
          {([1, 5, 15, 30, 60] as const).map(minutes => <Button key={minutes} aria-pressed={minutes === interval} onClick={() => setInterval(minutes)}>
            {minutes === 60 ? '1h' : minutes + 'm'}</Button>)}
        </div>
        <div className="chart-segments" role="group" aria-label="Market display"
          title={measure === 'cap' ? 'Historical market cap estimated using current circulating supply, where available' : 'Token price in USD'}>
          <Button aria-pressed={measure === 'price'} onClick={() => setMeasure('price')}>Price</Button>
          <Button aria-pressed={measure === 'cap'} onClick={() => setMeasure('cap')}>Market cap</Button>
        </div>
        <Button type="button" className="chart-trades-toggle" aria-pressed={showTrades} onClick={() => setShowTrades(value => !value)}
          title="Show recent market buys and sells on the chart">Trades</Button>
        <Button type="button" className="chart-refresh" aria-label="Refresh market data" title="Refresh market data" onClick={refresh}>↻</Button>
      </div>
    </div>
    {pool ? <TradingViewChart key={chain.id + ':' + pool.pool} network={chain.id} pool={pool.pool}
      base={pool.baseToken?.address} symbol={pool.symbol || pool.name} theme={theme} measure={chartMeasure}
      multiplier={multiplier} interval={interval} onInterval={setInterval}
      cachedCandles={data?.candles} cachedResolution={interval === 1 ? 1 : 5}/> :
      <p className="chart-empty" role="status">{pool ? 'Waiting for candles for this pool.' : selected ? 'Market data for the selected pool is unavailable.' : 'Waiting for pools on ' + chain.label + '.'}</p>}
  </ResizableCard>
}
