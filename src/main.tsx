import { StrictMode, useCallback, useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { Amplify } from 'aws-amplify'
import { generateClient } from 'aws-amplify/api'
import { Authenticator } from '@aws-amplify/ui-react'
import '@aws-amplify/ui-react/styles.css'
import './styles.css'
import { Button, ThemeSwitcher, Toast as ToastSurface, type ThemePreference } from './ui'
import { PoolChart, RiskPanel, WalletPanel, type ChartData, type Limits, type Risk } from './desk-tools'

import { ExecutionTicket, TradePanel, price, usd, time, readPreference, writePreference,
  type Activity, type Pending, type Pool, type Position, type TradeData } from './workspace'

type Snapshot = {
  mode: 'shadow' | 'live'
  stage: string
  issue: string | null
  updatedAt: string
  lastScanAt: string | null
  marketAt: string | null
  approvedPools: number
  liquidityFloor: number
  wallet?: string
  risk?: Omit<Risk, 'revision'>
  limits?: Limits
  chartData?: ChartData
  position: Position | null
  pending?: Pending | null
  tradeData?: TradeData
  telegram: { queued: number }
  pools: Pool[]
  activity: Activity[]
}

const endpoint = import.meta.env.VITE_DESK_GRAPHQL_URL
const userPoolId = import.meta.env.VITE_DESK_USER_POOL_ID
const userPoolClientId = import.meta.env.VITE_DESK_USER_POOL_CLIENT_ID
const configured = Boolean(endpoint && userPoolId && userPoolClientId)
if (configured) {
  Amplify.configure({
    Auth: { Cognito: { userPoolId, userPoolClientId, loginWith: { email: true } } },
    API: { GraphQL: { endpoint, region: 'eu-west-2', defaultAuthMode: 'userPool' } }
  })
}
const client = configured ? generateClient() : null
const riskFields = 'sizeBps liquidityUsd takeProfitBps paused revision'
const statusQuery = 'query RobinhoodStatus { robinhoodStatus robinhoodRisk { ' + riskFields + ' } }'
const riskMutation = 'mutation SaveRisk($settings: RiskUpdate!) { saveRobinhoodRisk(settings: $settings) { ' + riskFields + ' } }'
type Toast = { id: number; text: string }
const themeKey = 'overnight-theme'
const toastKey = 'overnight-live-toasts'

function initialTheme(): ThemePreference {
  const saved = readPreference(themeKey)
  return saved === 'light' || saved === 'system' ? saved : 'dark'
}

function useTheme() {
  const [preference, setPreference] = useState(initialTheme)
  const [systemDark, setSystemDark] = useState(() => matchMedia('(prefers-color-scheme: dark)').matches)
  useEffect(() => {
    const media = matchMedia('(prefers-color-scheme: dark)')
    const update = () => setSystemDark(media.matches)
    media.addEventListener('change', update)
    return () => media.removeEventListener('change', update)
  }, [])
  const theme = preference === 'system' ? (systemDark ? 'dark' : 'light') : preference
  useEffect(() => { document.documentElement.dataset.theme = theme }, [theme])
  return { preference, theme, choose: (next: ThemePreference) => { setPreference(next); writePreference(themeKey, next) } }
}

function ToastItem({ item, dismiss }: { item: Toast; dismiss: (id: number) => void }) {
  useEffect(() => {
    const timer = setTimeout(() => dismiss(item.id), 6500)
    return () => clearTimeout(timer)
  }, [item.id, dismiss])
  return <ToastSurface><p>{item.text}</p><Button aria-label="Dismiss notification" onClick={() => dismiss(item.id)}>×</Button></ToastSurface>
}

function Brand() {
  return <a className="brand" href="#"><span aria-hidden="true" className="brand-icon">◒</span><span>Overnight Desk <small>LIVE</small></span></a>
}

function Dashboard({ signOut }: { signOut: (() => void) | undefined }) {
  const { theme, preference, choose } = useTheme()
  const lockWallet = useRef<() => Promise<void>>()
  const registerWalletLock = useCallback((lock?: () => Promise<void>) => { lockWallet.current = lock }, [])
  const [toastsEnabled, setToastsEnabled] = useState(() => readPreference(toastKey) !== 'off')
  const [toasts, setToasts] = useState<Toast[]>([])
  const lastActivity = useRef<number | null>(null)
  const nextToastId = useRef(0)
  const dismiss = useCallback((id: number) => setToasts(previous => previous.filter(item => item.id !== id)), [])
  const notify = useCallback((text: string) => {
    if (!toastsEnabled) return
    const id = ++nextToastId.current
    setToasts(previous => [...previous.slice(-2), { id, text }])
  }, [toastsEnabled])
  const [data, setData] = useState<Snapshot | null>(null)
  const [risk, setRisk] = useState<Risk | null>(null)
  const [selectedPool, setSelectedPool] = useState('')
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  const [version, refresh] = useState(0)

  useEffect(() => {
    let stale = false
    let timer: ReturnType<typeof setTimeout>
    const poll = async () => {
      try {
        const result = await client!.graphql<{ robinhoodStatus: string | null; robinhoodRisk: Risk | null }>({
          query: statusQuery, authMode: 'userPool'
        })
        if (!('data' in result) || result.errors?.length) throw new Error('Unavailable')
        if (!stale) {
          setData(result.data?.robinhoodStatus ? JSON.parse(result.data.robinhoodStatus) : null)
          setRisk(result.data?.robinhoodRisk ?? null)
          setError('')
        }
      } catch {
        if (!stale) setError('Couldn’t load the latest snapshot. Check your operator access or try again.')
      } finally {
        if (!stale) {
          setLoading(false)
          timer = setTimeout(poll, 30_000)
        }
      }
    }
    void poll()
    return () => { stale = true; clearTimeout(timer) }
  }, [version])

  async function saveRisk(settings: Risk) {
    const result = await client!.graphql({ query: riskMutation, variables: { settings }, authMode: 'userPool' })
    if (!('data' in result) || result.errors?.length || !result.data?.saveRobinhoodRisk) throw new Error('Risk save failed')
    setRisk(result.data.saveRobinhoodRisk)
    refresh(v => v + 1)
  }

  useEffect(() => {
    if (!data) return
    const newest = data.activity[0]?.id ?? 0
    if (lastActivity.current !== null) {
      data.activity.filter(event => event.id > lastActivity.current! &&
        /^(?:SHADOW (?:BUY|SELL)|(?:BUY|SELL) confirmed|.*Execution halted)/i.test(event.text))
        .slice(0, 3).reverse().forEach(event => notify(event.text.split('\n')[0]))
    }
    lastActivity.current = newest
  }, [data, notify])

  const delayed = !!data && Date.now() - Date.parse(data.updatedAt) > 120_000
  const status = delayed ? 'Stale snapshot' : data?.stage ?? (loading ? 'Connecting' : 'No snapshot')
  const pool = data?.pools.find(row => row.pool === selectedPool) ?? data?.pools[0]
  const position = data?.position && (data.position.pool ? data.position.pool === pool?.pool : data.position.name === pool?.name)
    ? data.position : null
  const pending = data?.pending && data.pending.pool === pool?.pool ? data.pending : null

  return <>
    <header className="top"><div className="shell top-inner"><Brand/><div className="top-actions">
      <a href="#chart">Chart</a><a href="#activity">Trades</a><a href="#risk">Risk</a>
      <ThemeSwitcher value={preference} onChange={choose}/>
      <Button aria-pressed={toastsEnabled} onClick={() => {
        const enabled = !toastsEnabled
        setToastsEnabled(enabled); writePreference(toastKey, enabled ? 'on' : 'off')
        if (!enabled) setToasts([])
        else setToasts([{ id: ++nextToastId.current, text: 'Toast notifications turned on' }])
      }}>Toasts {toastsEnabled ? 'on' : 'off'}</Button>
      <Button onClick={() => void Promise.resolve(lockWallet.current?.()).finally(() => signOut?.()).catch(() => {})}>Sign out</Button>
    </div></div></header>
    <main className="shell">
      <section className="market-bar">
        <div><h1>{pool?.name ?? 'Robinhood Chain'}</h1><div className="market-meta">
          <span>Robinhood Chain</span>
          {pool && <><span>Price <b>{price.format(pool.price)}</b></span><span>Liquidity <b>{usd.format(pool.liquidity)}</b></span>
            <span>5m trades <b>{pool.buys ?? '—'} buys / {pool.sells ?? '—'} sells</b></span></>}
        </div></div>
        <div className="heading-actions"><span className={'pill ' + (status === 'running' ? 'good' : '')}>{status}</span>
          <Button onClick={() => refresh(v => v + 1)}>Refresh</Button></div>
      </section>
      {error && <p className="notice" role="status">{error}</p>}
      {!error && !data && <p className="notice" role="status">{loading ? 'Loading worker status…' : 'Waiting for the first worker snapshot.'}</p>}
      {data && <>
        {data.issue && <p className="notice" role="status">{data.issue}</p>}
        <div className="terminal-grid">
          <div className="terminal-market">
            <PoolChart pools={data.pools} selected={selectedPool} choose={setSelectedPool} charts={data.chartData} theme={theme}/>
            <TradePanel pool={pool} market={pool && data.tradeData?.[pool.pool]} position={position} pending={pending}
              activity={data.activity} mode={data.mode} wallet={data.wallet}/>
            <div className="updates"><span>Worker heartbeat <b>{time(data.updatedAt)}</b></span>
              <span>Market data <b>{time(data.marketAt)}</b></span><span>Telegram queue <b>{data.telegram.queued}</b></span></div>
          </div>
          <aside className="terminal-rail" aria-label="Execution and desk controls">
            <ExecutionTicket key={pool?.pool} pool={pool} position={position} mode={data.mode} wallet={data.wallet} notify={notify}/>
            <RiskPanel current={risk} applied={data.risk} limits={data.limits} shadow={data.mode === 'shadow'} save={saveRisk} notify={notify}/>
            <WalletPanel wallet={data.wallet} theme={theme} registerLock={registerWalletLock}/>
          </aside>
        </div>
      </>}
    </main>
    <div className="toast-stack" aria-live="polite" aria-atomic="false">
      {toasts.map(item => <ToastItem key={item.id} item={item} dismiss={dismiss}/>)}
    </div>
  </>
}

createRoot(document.getElementById('root')!).render(<StrictMode>
  {configured ? <Authenticator hideSignUp>{({ signOut }) => <Dashboard signOut={signOut}/>}</Authenticator> :
    <main className="shell offline"><Brand/><h1>Robinhood Chain</h1><p>Connect the Amplify backend to load desk status.</p></main>}
</StrictMode>)
