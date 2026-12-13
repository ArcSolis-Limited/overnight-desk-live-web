import { Amplify } from 'aws-amplify'
import { fetchAuthSession } from 'aws-amplify/auth'
import { Wallets } from './wallets'
import { OperatorLogin } from './operator-login'
import { StrictMode, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import './styles.css'
import { Button, ThemeSwitcher, Toast as ToastSurface, type ThemePreference } from './ui'
import { PoolChart, RiskPanel, WalletFloat, WorkerCard, type ChartData, type Limits, type Risk, type WorkerControl } from './desk-tools'

import { ExecutionTicket, TradePanel, time, readPreference, writePreference,
  type Activity, type Pending, type Pool, type Position, type TradeData } from './workspace'

import { AlertBell, ChainMenubar } from './terminal-controls'
import { chains, fetchPools, fetchPoolDetails, type Chain, type Measure } from './markets'
import { DeskFooter } from './desk-footer'
import {
  withdrawalMutation,
  withdrawalReadQuery,
  type Withdrawal,
  type WithdrawalDraft,
  withdrawalEnum,
} from './withdrawal'

type Snapshot = {
  chainId?: number
  manualExecution?: boolean
  manualPools?: string[]
  manualMarkets?: Pool[]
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
if (configured) Amplify.configure({ Auth: { Cognito: { userPoolId, userPoolClientId, loginWith: { email: true } } } })

type GraphQLResult<T> = { data?: T; errors?: { message: string }[] }

async function graphqlRequest<T>(options: {
  query: string
  variables?: Record<string, unknown>
}): Promise<GraphQLResult<T>> {
  if (!configured) throw new Error('Desk API is not configured.')
  const token = (await fetchAuthSession()).tokens?.accessToken
  if (!token) throw new Error('Sign in to access the desk.')
  const response = await fetch(endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: token.toString(),
    },
    body: JSON.stringify({ query: options.query, variables: options.variables }),
  })
  if (!response.ok) throw new Error(`GraphQL request failed (${response.status}).`)
  const payload = await response.json() as GraphQLResult<T>
  if (payload.errors?.length) throw new Error(payload.errors[0]?.message ?? 'GraphQL error.')
  return payload
}
const riskFields = 'sizeBps liquidityUsd takeProfitBps paused revision'
const statusQuery = 'query ChainStatus($key: String!, $riskKey: String!, $chainKey: String!) { getStatus(key: $key) getRisk(key: $riskKey) { ' + riskFields + ' } worker(chain: $chainKey) { enabled running updatedAt message } }'
const riskMutation = 'mutation SaveRisk($riskKey: String!, $settings: RiskUpdate!) { saveRisk(key: $riskKey, settings: $settings) { ' + riskFields + ' } }'
type Toast = { id: number; text: string }
const themeKey = 'overnight-theme'
const toastKey = 'overnight-live-toasts'
const walletPanelKey = 'overnight-live-wallet-panel'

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

function Dashboard({ signOut }: { signOut: () => void }) {
  const { theme, preference, choose } = useTheme()
  const lockWallet = useRef<() => Promise<void>>()
  const registerWalletLock = useCallback((lock?: () => Promise<void>) => { lockWallet.current = lock }, [])
  const [walletOpen, setWalletOpen] = useState(() => readPreference(walletPanelKey) === 'open')
  const walletButton = useRef<HTMLButtonElement>(null)
  function showWallet(open: boolean) {
    setWalletOpen(open)
    writePreference(walletPanelKey, open ? 'open' : 'minimized')
    if (!open) walletButton.current?.focus()
  }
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
  const [worker, setWorker] = useState<WorkerControl | null>(null)
  const [workerError, setWorkerError] = useState('')
  const [workerBusy, setWorkerBusy] = useState(false)
  const [selectedPool, setSelectedPool] = useState('')
  const [chain, setChain] = useState<Chain>(() => chains.find(item => item.id === readPreference('overnight-live-chain')) ?? chains[5])
  const [measure, setMeasure] = useState<Measure>(() => readPreference('overnight-live-measure') === 'price' ? 'price' : 'cap')
  const [publicPools, setPublicPools] = useState<{ chain: string; rows: Pool[]; failed?: boolean }>()
  const [publicDetails, setPublicDetails] = useState<{ key: string; data: Awaited<ReturnType<typeof fetchPoolDetails>> }>()
  const [metadata, setMetadata] = useState<Pool>()
  const isRobinhood = chain.id === 'robinhood'
  const workerKey = chain.id === 'eth' ? 'ethereum' : chain.id
  const workerRiskKey = workerKey + '-risk'
  const ethereumData = chain.id === 'eth' && data?.chainId === 1 ? data : null
  const workerPools = [...(ethereumData?.pools ?? []), ...(ethereumData?.manualMarkets ?? [])]
  const discoveredPools = publicPools?.chain === chain.id ? publicPools.rows : []
  const monitoredPools = workerPools.filter(row => ethereumData?.manualPools?.includes(row.pool) || row.pool === ethereumData?.pending?.pool ||
    row.pool === ethereumData?.position?.pool ||
    (!ethereumData?.position?.pool && row.name === ethereumData?.position?.name))
  const visiblePools = isRobinhood ? data?.pools ?? [] : [
    ...monitoredPools.filter(row => !discoveredPools.some(pool => pool.pool === row.pool)),
    ...discoveredPools.map(row => {
      const worker = workerPools.find(pool => pool.pool === row.pool)
      return worker ? { ...row, stage: worker.stage, feeBps: worker.feeBps, tickSpacing: worker.tickSpacing } : row
    })
  ]
  const basePool = visiblePools.find(row => row.pool === selectedPool) ?? visiblePools[0]
  const preferredPool = useMemo(() => {
    const rows = data?.pools ?? []
    return rows.find(row => /discovered/i.test(row.stage ?? '')) ?? rows[rows.length - 1] ?? rows[0]
  }, [data?.pools])
  useEffect(() => {
    if (!isRobinhood || !preferredPool) return
    setSelectedPool(current => {
      if (current && (data?.pools ?? []).some(row => row.pool === current)) return current
      return preferredPool.pool
    })
  }, [isRobinhood, preferredPool?.pool, data?.pools])
  const reversePool = isRobinhood && basePool?.pool === '0xa791e5169faf703c0b63fd9552c33ec1128a773a00f5dc33a640da62a022cd35'
  const pool = basePool && metadata?.pool === basePool.pool && isRobinhood && !reversePool
    ? { ...basePool, marketCap: basePool.marketCap ?? metadata.marketCap, symbol: metadata.symbol, image: metadata.image }
    : basePool
  const poolAddress = basePool?.pool
  const detailsKey = chain.id + ':' + poolAddress
  const activity = isRobinhood ? data?.activity ?? [] : []
  const currentDetails = publicDetails?.key === detailsKey ? publicDetails.data : undefined
  const workerCandles = poolAddress ? data?.chartData?.[poolAddress] : undefined
  const cachedCandles = workerCandles?.candles.length && Date.now() - Date.parse(workerCandles.checkedAt) < 180_000
    ? workerCandles : undefined
  const displayCandles = cachedCandles ?? currentDetails?.candles ?? workerCandles
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  const [version, refresh] = useState(0)

  useEffect(() => {
    let stale = false
    let timer: ReturnType<typeof setTimeout>
    const poll = async () => {
      try {
        const result = await graphqlRequest<{ getStatus: string | null; getRisk: Risk | null; worker: WorkerControl | null }>({
          query: statusQuery, variables: { key: workerKey, riskKey: workerRiskKey, chainKey: workerKey }
        })
        if (!('data' in result) || result.errors?.length) throw new Error('Unavailable')
        if (!stale) {
          setData(result.data?.getStatus ? JSON.parse(result.data.getStatus) : null)
          setRisk(result.data?.getRisk ?? null)
          setWorker(result.data?.worker ?? null)
          setWorkerError('')
          setError('')
        }
      } catch {
        if (!stale) setError('Couldn’t load the latest snapshot. Check the desk connection and try again.')
      } finally {
        if (!stale) {
          setLoading(false)
          timer = setTimeout(poll, 30_000)
        }
      }
    }
    void poll()
    return () => { stale = true; clearTimeout(timer) }
  }, [version, workerKey])

  useEffect(() => {
    if (isRobinhood) return
    const controller = new AbortController()
    async function load() {
      try {
        const rows = await fetchPools(chain, controller.signal)
        if (!controller.signal.aborted) setPublicPools({ chain: chain.id, rows })
      } catch {
        if (!controller.signal.aborted) setPublicPools(previous => ({
          chain: chain.id, rows: previous?.chain === chain.id ? previous.rows : [], failed: true
        }))
      }
    }
    void load()
    const timer = setInterval(load, 120_000)
    return () => { controller.abort(); clearInterval(timer) }
  }, [chain, isRobinhood, version])

  useEffect(() => {
    if (!poolAddress) return
    const controller = new AbortController()
    const address = poolAddress
    async function load() {
      if (isRobinhood && !reversePool) {
        try {
          const [found] = await fetchPools(chain, controller.signal, address)
          if (!controller.signal.aborted) setMetadata(found)
        } catch { /* Keep the last metadata on provider errors. */ }
      }
      if (cachedCandles) return
      const details = await fetchPoolDetails(chain, address, controller.signal, reversePool)
      if (!controller.signal.aborted) setPublicDetails(previous => ({
        key: detailsKey,
        data: {
          candles: details.candles ?? (previous?.key === detailsKey ? previous.data.candles : undefined),
          trades: details.trades ?? (previous?.key === detailsKey ? previous.data.trades : undefined)
        }
      }))
    }
    void load()
    const timer = setInterval(load, 120_000)
    return () => { controller.abort(); clearInterval(timer) }
  }, [chain, detailsKey, poolAddress, isRobinhood, reversePool, Boolean(cachedCandles), version])

  async function saveRisk(settings: Risk) {
    const result = await graphqlRequest<{ saveRisk: Risk | null }>({
      query: riskMutation, variables: { riskKey: workerRiskKey, settings }
    })
    if (!('data' in result) || result.errors?.length || !result.data?.saveRisk) throw new Error('Risk save failed')
    setRisk(result.data.saveRisk)
    refresh(v => v + 1)
  }

  async function setWorkerState(enabled: boolean) {
    setWorkerBusy(true)
    setWorkerError('')
    try {
      const result = await graphqlRequest<{ setWorker: WorkerControl }>({
        query: 'mutation SetWorker($chain: String!, $enabled: Boolean!) { setWorker(chain: $chain, enabled: $enabled) { enabled running updatedAt message } }',
        variables: { chain: workerKey, enabled }
      })
      if (!('data' in result) || result.errors?.length || !result.data?.setWorker) throw new Error(`Could not change ${chain.label} worker`)
      setWorker(result.data.setWorker)
      notify?.(enabled ? `${chain.label} worker enabled` : `${chain.label} worker stopped`)
      refresh(v => v + 1)
    } catch (error) {
      setWorkerError(error instanceof Error ? error.message : `Could not change ${chain.label} worker`)
    } finally {
      setWorkerBusy(false)
    }
  }
  
  const readWithdrawal = useCallback(async (id: string) => {
    const result = await graphqlRequest<{ readWithdrawal: Withdrawal | null }>({
      query: withdrawalReadQuery,
      variables: { id },
    })
    if (result.errors?.length) {
      throw new Error(result.errors[0]?.message ?? "Couldn't read withdrawal status.")
    }
    return result.data?.readWithdrawal ?? null
  }, [])

  const saveWithdrawalDraft = useCallback(async (draft: WithdrawalDraft) => {
    const result = await graphqlRequest<{ requestWithdrawal: Withdrawal }>({
      query: withdrawalMutation,
      variables: {
        withdrawal: {
          chain: withdrawalEnum(draft.chain),
          amount: draft.amount,
          destination: draft.destination,
          requestedAt: new Date().toISOString(),
        },
      },
    })
    if (result.errors?.length) {
      throw new Error(result.errors[0]?.message ?? 'Withdrawal request failed.')
    }
    const created = result.data?.requestWithdrawal
    if (!created) throw new Error('Withdrawal request failed.')
    return created
  }, [])

  useEffect(() => {
    if (!data) return
    const newest = data.activity[0]?.id ?? 0
    if (lastActivity.current !== null) {
      data.activity.filter(event => event.id > lastActivity.current! &&
        /^(?:(?:BUY|SELL) confirmed|Transaction still pending|Confirmations need manual reconciliation|.*Execution halted)/i.test(event.text))
        .slice(0, 3).reverse().forEach(event => notify(event.text.split('\n')[0]))
    }
    lastActivity.current = newest
  }, [data, notify])
  
  const delayed = !!data && Date.now() - Date.parse(data.updatedAt) > 120_000
  const status = isRobinhood
    ? delayed ? 'Stale snapshot' : data?.mode === 'shadow' && data.stage === 'running' ? 'Awaiting live signer' : data?.stage ?? (loading ? 'Connecting' : 'No snapshot')
    : data ? (delayed ? 'Stale snapshot' : data.stage ?? 'Worker')
      : publicPools?.chain !== chain.id ? 'Connecting' : publicPools.failed ? 'Feed unavailable' : 'Market data'
  const position = data?.mode === 'live' && data?.position && (data.position.pool ? data.position.pool === pool?.pool : data.position.name === pool?.name)
    ? data.position : null
  const pending = data?.mode === 'live' && data?.pending && data.pending.pool === pool?.pool ? data.pending : null

  return <div className="desk-layout">
    <header className="top"><div className="shell top-inner"><Brand/>
      <ChainMenubar chain={chain} onChange={next => {
        if (next.id === chain.id) return
        setSelectedPool('')
        setChain(next)
        writePreference('overnight-live-chain', next.id)
      }}/>
      <div className="top-actions">
      <a href="?page=wallets">Wallets</a>
      <button onClick={signOut}>Sign out</button>
      <ThemeSwitcher value={preference} onChange={choose}/>
      <AlertBell enabled={toastsEnabled} toggle={() => {
        const enabled = !toastsEnabled
        setToastsEnabled(enabled); writePreference(toastKey, enabled ? 'on' : 'off')
        if (!enabled) setToasts([])
        else setToasts([{ id: ++nextToastId.current, text: 'Toast notifications turned on' }])
      }}/>
    </div></div></header>
    <main className="desk-scroll"><div className="shell">
      {error && <p className="notice" role="status">{error}</p>}
      {data?.issue && <p className="notice" role="status">{data.issue}</p>}
      {chain.id === 'eth' && publicPools?.chain === 'eth' && publicPools.failed &&
        <p className="notice" role="status">Ethereum pool feed unavailable. Showing the last available list.</p>}
      <div className="terminal-grid">
        <div className="terminal-market">
          <PoolChart pools={pool ? visiblePools.map(row => row.pool === pool.pool ? pool : row) : visiblePools}
            selected={selectedPool} choose={setSelectedPool}
            charts={pool && displayCandles ? { [pool.pool]: displayCandles } : undefined}
            theme={theme} measure={measure} setMeasure={next => { setMeasure(next); writePreference('overnight-live-measure', next) }}
            chain={chain} refresh={() => refresh(v => v + 1)}/>
          <TradePanel pool={pool} pools={visiblePools} market={(pool && data?.tradeData?.[pool.pool]) ?? currentDetails?.trades}
            position={position} pending={pending} activity={activity}
            mode={data?.mode ?? 'unavailable'} wallet={data?.wallet}
            chain={chain} measure={measure} onSelectPool={setSelectedPool}/>
        </div>
        <aside className="terminal-rail" aria-label="Execution and desk controls">
          <ExecutionTicket key={chain.id + ':' + pool?.pool} pool={pool} position={position} mode={data && data.chainId === ({ eth: 1, elysium: 99901, robinhood: 4663 } as Record<string, number>)[chain.id] ? data.mode : 'unavailable'}
            wallet={data?.wallet} notify={notify} chain={chain} measure={measure}
            manualReady={Boolean(data?.manualExecution && !delayed)} manualBuyApproved={Boolean(pool && data?.manualPools?.includes(pool.pool))}/>
          {Boolean(risk || data) && <RiskPanel current={risk} applied={data?.risk} limits={data?.limits} shadow={data?.mode === 'shadow'} save={saveRisk} notify={notify}/>}
          <WorkerCard worker={worker} busy={workerBusy} error={workerError} onToggle={setWorkerState}
            available={['ethereum', 'robinhood', 'elysium'].includes(workerKey)} chainLabel={chain.label}/>
        </aside>
      </div>
    </div></main>
    <DeskFooter wallet={data?.wallet} position={data?.mode === 'live' ? data.position : null}
      status={status} telemetry={isRobinhood && data && <div className="updates"><span>Worker heartbeat <b>{time(data.updatedAt)}</b></span>
            <span>Market data <b>{time(data.marketAt)}</b></span><span>Telegram queue <b>{data.telegram.queued}</b></span></div>}
      walletOpen={walletOpen} walletButton={walletButton} openWallet={() => showWallet(true)}/>
    <WalletFloat theme={theme} registerLock={registerWalletLock}
      open={walletOpen} minimize={() => showWallet(false)}
      saveWithdrawal={saveWithdrawalDraft} readWithdrawal={readWithdrawal}
      maxWithdrawal={data?.limits?.maxWithdrawalEth} notify={notify}/>
    <div className="toast-stack" aria-live="polite" aria-atomic="false">
      {toasts.map(item => <ToastItem key={item.id} item={item} dismiss={dismiss}/>)}
    </div>
  </div>
}

createRoot(document.getElementById('root')!).render(<StrictMode>
  {configured ? <OperatorLogin>{signOut => new URLSearchParams(location.search).get('page') === 'wallets'
    ? <Wallets signOut={signOut}/>
    : <Dashboard signOut={signOut}/>}</OperatorLogin> :
    <main className="shell offline"><Brand/><h1>Robinhood Chain</h1><p>Connect the Desk API to load status.</p></main>}
</StrictMode>)
