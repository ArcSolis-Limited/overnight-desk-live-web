import { lazy, Suspense, useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { Button, ResizableCard, Input, Label } from './ui'

import { capMultiplier, type Chain, type Measure } from './markets'
import { CoinIcon } from './terminal-controls'
import { compactUSD, price, type Pool } from './workspace'

export type Risk = { sizeBps: number | null; liquidityUsd: number; takeProfitBps: number; paused: boolean; revision: string }
export type Limits = { ticketCap: string; dailyLoss: string; feeCap: string }
export type Candle = [number, number, number, number, number, number]
export type ChartData = Record<string, { candles: Candle[]; checkedAt: string }>
type Provider = {
  request: (input: { method: string; params?: unknown[] }) => Promise<unknown>
  on?: (event: string, cb: () => void) => void
  removeListener?: (event: string, cb: () => void) => void
}
type Plot = { render: (options: object) => void; dispose: () => void }
declare global {
  interface Window {
    phantom?: { ethereum?: Provider }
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
    catch { setNotice('Couldn’t save settings. Refresh to check for changes before trying again.') }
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

const WalletSetup = lazy(() => import('./wallet-setup'))
const walletConfigured = Boolean(import.meta.env.VITE_TURNKEY_ORGANIZATION_ID && import.meta.env.VITE_TURNKEY_AUTH_PROXY_CONFIG_ID)

const robinhoodChain = '0x1237'
const isAddress = (v: unknown): v is string => typeof v === 'string' && /^0x[a-f\d]{40}$/i.test(v)

export function WalletPanel({ wallet, theme, registerLock, open, minimize }: {
  wallet?: string; theme: 'light' | 'dark'; registerLock: (lock?: () => Promise<void>) => void
  open: boolean; minimize: () => void
}) {
  const [connected, setConnected] = useState<{ address: string; chain: string; balance: string | null } | null>(null)
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)

  async function sync(provider: Provider, accounts: unknown) {
    const address = Array.isArray(accounts) ? accounts[0] : null
    if (!isAddress(address)) { setConnected(null); return }
    const chain = String(await provider.request({ method: 'eth_chainId' })).toLowerCase()
    let balance = null
    if (chain === robinhoodChain) {
      const raw = await provider.request({ method: 'eth_getBalance', params: [address, 'latest'] }).catch(() => null)
      if (typeof raw === 'string' && /^0x[a-f\d]+$/i.test(raw)) {
        const wei = BigInt(raw)
        const whole = wei / 10n ** 18n
        const fraction = (wei % 10n ** 18n).toString().padStart(18, '0').slice(0, 6).replace(/0+$/, '')
        balance = wei > 0n && !whole && !fraction ? '<0.000001' : whole + (fraction ? '.' + fraction : '')
      }
    }
    setConnected({ address, chain, balance })
  }

  useEffect(() => {
    const provider = window.phantom?.ethereum
    if (!provider) return
    const refresh = () => { void provider.request({ method: 'eth_accounts' }).then(accounts => sync(provider, accounts)).catch(() => setConnected(null)) }
    refresh()
    provider.on?.('accountsChanged', refresh)
    provider.on?.('chainChanged', refresh)
    provider.on?.('disconnect', refresh)
    return () => {
      provider.removeListener?.('accountsChanged', refresh)
      provider.removeListener?.('chainChanged', refresh)
      provider.removeListener?.('disconnect', refresh)
    }
  }, [])

  async function connect(switchNetwork = false) {
    const provider = window.phantom?.ethereum
    if (!provider) { setMessage('Install or unlock the Phantom extension in this browser and reload.'); return }
    setBusy(true)
    setMessage('')
    try {
      if (switchNetwork) await provider.request({ method: 'wallet_switchEthereumChain', params: [{ chainId: robinhoodChain }] })
      const accounts = await provider.request({ method: switchNetwork ? 'eth_accounts' : 'eth_requestAccounts' })
      await sync(provider, accounts)
    } catch {
      setMessage(switchNetwork ? 'Select Robinhood Chain in Phantom and try again.' : 'Phantom connection was cancelled or unavailable.')
    } finally { setBusy(false) }
  }

  return <ResizableCard resizeId="wallets" resizeFrom="top" className="panel desk-tool wallet-float"
    id="wallet" hidden={!open} aria-labelledby="wallet-heading">
    <div className="panel-head wallet-heading">
      <h2 id="wallet-heading">Wallets</h2>
      <Button type="button" className="wallet-minimize" onClick={minimize} aria-label="Minimize wallets" title="Minimize wallets">−</Button>
    </div>
    <div className="tool-body wallet-list">
      <div><strong>Phantom</strong>
        <p>Connect Phantom to check your Robinhood account and ETH balance.</p>
        <Button onClick={() => void connect()} disabled={busy}>{connected ? 'Refresh Phantom' : 'Connect Phantom'}</Button>
        {connected ? <><a className="wallet-address" href={'https://robinhoodchain.blockscout.com/address/' + connected.address}>{connected.address}</a>
          {connected.chain === robinhoodChain ? <p>{connected.balance === null ? 'Balance unavailable' : connected.balance + ' ETH'} · Robinhood Chain</p> :
            <Button disabled={busy} onClick={() => void connect(true)}>Switch to Robinhood Chain</Button>}</> : <p>Disconnected</p>}</div>
      <div><strong>Desk execution wallet</strong>{isAddress(wallet) ? <a className="wallet-address"
        href={'https://robinhoodchain.blockscout.com/address/' + wallet}>{wallet}</a> : <p>Waiting for worker address</p>}
        <p>Phantom shows your Robinhood address and balance. Live signing is configured separately.</p>
      </div>
      {walletConfigured
        ? <Suspense fallback={<p role="status">Loading wallet manager…</p>}><WalletSetup theme={theme} wallet={wallet} registerLock={registerLock}/></Suspense>
        : <p className="tool-note" role="status">Embedded wallet setup is awaiting Turnkey configuration.</p>}
      {message && <p className="tool-note" role="status">{message}</p>}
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

export function PoolChart({ pools, selected, choose, charts, theme, measure, setMeasure, chain, status, refresh }: {
  pools: Pool[]; selected: string; choose: (pool: string) => void; charts?: ChartData; theme: 'light' | 'dark'
  measure: Measure; setMeasure: (next: Measure) => void; chain: Chain; status: string; refresh: () => void
}) {
  const [interval, setInterval] = useState(5)
  const host = useRef<HTMLDivElement>(null)
  const chart = useRef<Plot | null>(null)
  const pool = pools.find(item => item.pool === selected) ?? pools[0]
  const data = pool && charts?.[pool.pool]
  const multiplier = measure === 'price' ? 1 : capMultiplier(pool)
  const candles = useMemo(() => multiplier === null ? [] : aggregate(data?.candles ?? [], interval).map(
    ([time, open, high, low, close, volume]) => ({
      time, open: open * multiplier, high: high * multiplier, low: low * multiplier, close: close * multiplier, volume
    })
  ), [data, interval, multiplier])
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
      candles, timeframe: interval === 60 ? '1h' : interval + 'm', markers: [], theme, symbol: pool?.symbol || pool?.name,
      pipDigits: measure === 'cap' ? 2 : Math.max(2, Math.min(19, 4 - Math.floor(Math.log10(close))))
    })
  }, [ready, candles, interval, pool, theme, measure])
  const headline = measure === 'cap' ? pool?.marketCap : pool?.price
  const label = measure === 'cap' ? 'Market cap' : 'Price'
  return <ResizableCard className="panel chart-card" id="chart" resizeId="chart" minHeight={245}>
    <div className="chart-summary">
      <div className="chart-identity">
        <CoinIcon image={pool?.image} symbol={pool?.symbol} name={pool?.name ?? chain.label}/>
        <div><h1>{pool?.symbol || pool?.name || chain.label}</h1>
          <span>{pool?.symbol && pool.name !== pool.symbol ? pool.name : chain.label}</span>
        </div>
      </div>
      <div className="chart-metrics">
        <span><small>{label}</small><strong>{headline ? (measure === 'cap' ? compactUSD : price).format(headline) : '—'}</strong></span>
        {pool && <><span><small>Liquidity</small><strong>{compactUSD.format(pool.liquidity)}</strong></span>
          <span><small>5m buys / sells</small><strong>{pool.buys ?? '—'} / {pool.sells ?? '—'}</strong></span></>}
      </div>
      <span className={'pill chart-status ' + (status === 'running' ? 'good' : '')}>{status}</span>
      <Button type="button" className="chart-refresh" aria-label="Refresh market data" title="Refresh market data" onClick={refresh}>↻</Button>
    </div>
    <div className="chart-toolbar">
      <select aria-label="Chart pool" value={pool?.pool ?? ''} onChange={e => choose(e.target.value)}>
        {pools.length ? pools.map(item => <option key={item.pool} value={item.pool}>{item.name}</option>) : <option value="">No pools</option>}
      </select>
      <div role="group" aria-label="Candle interval">
        {[5, 15, 30, 60].map(minutes => <Button key={minutes} aria-pressed={minutes === interval} onClick={() => setInterval(minutes)}>
          {minutes === 60 ? '1h' : minutes + 'm'}</Button>)}
      </div>
      <div role="group" aria-label="Market display" className="measure-control"
        title={measure === 'cap' ? 'Historical market cap estimated using current circulating supply, where available' : 'Token price in USD'}>
        <Button aria-pressed={measure === 'price'} onClick={() => setMeasure('price')}>Price</Button>
        <Button aria-pressed={measure === 'cap'} onClick={() => setMeasure('cap')}>Market cap</Button>
      </div>
    </div>
    {ready ? <div ref={host} className="pool-chart" aria-label={label + ' candlestick and volume chart'}/> :
      <p className="chart-empty" role="status">{pool && measure === 'cap' && multiplier === null
        ? 'Circulating market cap is unavailable for this pool.' : 'Waiting for candles for this pool.'}</p>}
  </ResizableCard>
}
