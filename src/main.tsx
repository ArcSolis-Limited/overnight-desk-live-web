import { initializeDeskSigners, loadManagedAddresses, UserDesk } from './user-desk'
import { Wallets } from './wallets'
import { NotificationMenu, Notifications, clearNotificationHistory, useNotifications } from './notifications'
import { DeskAppearance, DeskPanes, resetDeskLayout } from './desk-layout-controls'
import { useGroupRef } from 'react-resizable-panels'
import { Amplify } from 'aws-amplify'
import { fetchAuthSession } from 'aws-amplify/auth'
import { OperatorLogin } from './operator-login'
import { StrictMode, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import './styles.css'
import {AccountMenu, AccountPage} from './account'
import { ThemeSwitcher, type ThemePreference } from './ui'
import { PoolChart, RiskPanel, WalletFloat, WorkerCard, type ChartData, type Limits, type Risk, type WorkerControl } from './desk-tools'

import { ExecutionTicket, TradePanel, time, readPreference, writePreference,
  type Activity, type Pending, type Pool, type Position, type TradeData } from './workspace'

import { ChainMenubar } from './terminal-controls'
import { chains, fetchPools, fetchPoolDetails, type Chain, type Measure } from './markets'
import { DeskFooter } from './desk-footer'
import { withdrawalWallets, type WalletAddresses } from './desk-balances'
import {
  withdrawalMutation,
  withdrawalReadQuery,
  type Withdrawal,
  type WithdrawalDraft,
  withdrawalEnum,
} from './withdrawal'

type Snapshot = {
  chainId?: number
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
  positions?: Position[]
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
const themeKey = 'overnight-theme'
const walletPanelKey = 'overnight-live-wallet-panel'
const authorityWallets = withdrawalWallets()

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

function Brand() {
  return <a className="brand" href="/" aria-label="Overnight Desk Live"><span aria-hidden="true" className="brand-icon">◒</span><span className="brand-label">Overnight Desk <small>LIVE</small></span></a>
}

function DeskHeader({ authenticated, onAuth, network, watchControl, theme }: {
  authenticated: boolean; onAuth: () => void; network?: React.ReactNode; watchControl?: React.ReactNode
  theme: ReturnType<typeof useTheme>
}) {
  return <header className="top"><div className="shell top-inner"><Brand/>{network}
    <div className="top-actions">
      {authenticated && import.meta.env.VITE_DESK_TENANT_URL && <a href="?page=desk">My desk</a>}
      {authenticated && <a href="?page=wallets">Wallets</a>}
      <NotificationMenu watchControl={watchControl}/>
      <ThemeSwitcher value={theme.preference} onChange={theme.choose}/>
      <AccountMenu authenticated={authenticated} onAuth={onAuth}/>
    </div>
  </div></header>
}

function DeskPage({ signOut, children }: { signOut: () => void; children: React.ReactNode }) {
  const theme = useTheme()
  const [wallets, setWallets] = useState<WalletAddresses>({})
  useEffect(() => {
    const controller = new AbortController()
    void loadManagedAddresses(controller.signal).then(value => {
      if (!controller.signal.aborted) setWallets(value)
    }).catch(() => {})
    return () => controller.abort()
  }, [])
  return <div className="desk-layout">
    <DeskHeader authenticated onAuth={signOut} theme={theme}/>
    <div className="desk-scroll desk-secondary">{children}</div>
    <DeskFooter walletAddresses={wallets} appearance={<DeskAppearance key={theme.theme} theme={theme.theme}/>}/>
  </div>
}

function Dashboard({ authenticated, onAuth }: { authenticated: boolean; onAuth: () => void }) {
  const { theme, preference, choose } = useTheme()
  const columnGroup = useGroupRef()
  const rowGroup = useGroupRef()
  const lockWallet = useRef<() => Promise<void>>()
  const registerWalletLock = useCallback((lock?: () => Promise<void>) => { lockWallet.current = lock }, [])
  const [walletOpen, setWalletOpen] = useState(() => readPreference(walletPanelKey) === 'open')
  const walletButton = useRef<HTMLButtonElement>(null)
  function showWallet(open: boolean) {
    setWalletOpen(open)
    writePreference(walletPanelKey, open ? 'open' : 'minimized')
    if (!open) walletButton.current?.focus()
  }
  const { notify: alert } = useNotifications()
  const lastActivity = useRef<{ chain: string; newest: number }>()
  const notify = useCallback((text: string) => alert('settings', text), [alert])
  const [watched, setWatched] = useState<string[]>(() => {
    try {
      const saved = JSON.parse(readPreference('overnight-watched-pools') ?? '[]')
      return Array.isArray(saved) ? saved.filter(item => typeof item === 'string') : []
    } catch { return [] }
  })
  const previousLiquidity = useRef(new Map<string, number>())
  const health = useRef(new Map<string, boolean>())
  const reportHealth = useCallback((id: string, label: string, healthy: boolean) => {
    const previous = health.current.get(id)
    health.current.set(id, healthy)
    if (previous === healthy || (previous === undefined && healthy)) return
    alert('live', healthy ? label + ' restored' : label + ' interrupted',
      { id, kind: healthy ? 'success' : 'info', description: healthy ? undefined : 'Retrying automatically.' })
  }, [alert])
  const [snapshot, setSnapshot] = useState<{ chain: string; data: Snapshot | null }>()
  const [risk, setRisk] = useState<Risk | null>(null)
  const [worker, setWorker] = useState<WorkerControl | null>(null)
  const [workerError, setWorkerError] = useState('')
  const [workerBusy, setWorkerBusy] = useState(false)
  const [selectedPool, setSelectedPool] = useState('')
  const [chain, setChain] = useState<Chain>(() => chains.find(item => item.id === readPreference('overnight-live-chain')) ?? chains[5])
  const [measure, setMeasure] = useState<Measure>(() => readPreference('overnight-live-measure') === 'price' ? 'price' : 'cap')
  const [publicPools, setPublicPools] = useState<{ chain: string; rows: Pool[]; failed?: boolean }>()
  const [publicDetails, setPublicDetails] = useState<{ key: string; data: Awaited<ReturnType<typeof fetchPoolDetails>> }>()
  const isRobinhood = chain.id === 'robinhood'
  const workerKey = chain.id === 'eth' ? 'ethereum' : chain.id
  const workerRiskKey = workerKey + '-risk'
  const data = snapshot?.chain === workerKey ? snapshot.data : null
  const ethereumData = chain.id === 'eth' && data?.chainId === 1 ? data : null
  const robinhoodData = isRobinhood && (data?.chainId === 4663 || data?.chainId === undefined) ? data : null
  const marketSnapshot = robinhoodData ?? ethereumData
  // The worker can still include manual-only markets in its regular snapshot.
  const scannedPools = useMemo(() => (data?.pools ?? []).filter(row => row.stage !== 'Manual route'), [data?.pools])
  const workerPools = ethereumData ? scannedPools : []
  const discoveredPools = publicPools?.chain === chain.id ? publicPools.rows : []
  const monitoredPools = workerPools.filter(row => row.pool === ethereumData?.pending?.pool ||
    row.pool === ethereumData?.position?.pool ||
    (!ethereumData?.position?.pool && row.name === ethereumData?.position?.name))
  const visiblePools = isRobinhood ? discoveredPools :
    chain.id === 'eth' && !discoveredPools.length ? workerPools : [
    ...monitoredPools.filter(row => !discoveredPools.some(pool => pool.pool === row.pool)),
    ...discoveredPools.map(row => {
      const worker = workerPools.find(pool => pool.pool === row.pool)
      return worker ? { ...row, stage: worker.stage, feeBps: worker.feeBps, tickSpacing: worker.tickSpacing } : row
    })
  ]
  const pool = visiblePools.find(row => row.pool === selectedPool) ?? visiblePools[0]
  const poolAddress = pool?.pool
  useEffect(() => {
    if (authenticated && poolAddress) {
      writePreference('overnight-last-chart-pool', JSON.stringify({ chain: chain.id, pool: poolAddress }))
    }
  }, [authenticated, chain.id, poolAddress])
  const detailsKey = chain.id + ':' + poolAddress
  const activity = data?.activity ?? []
  const [walletAddresses, setWalletAddresses] = useState<WalletAddresses>({})
  const currentDetails = publicDetails?.key === detailsKey ? publicDetails.data : undefined
  const workerCandles = poolAddress ? marketSnapshot?.chartData?.[poolAddress] : undefined
  const cachedCandles = workerCandles?.candles.length && Date.now() - Date.parse(workerCandles.checkedAt) < 180_000
    ? workerCandles : undefined
  const workerTrades = poolAddress ? marketSnapshot?.tradeData?.[poolAddress] : undefined
  const recentWorkerTrades = Boolean(workerTrades && Date.now() - Date.parse(workerTrades.checkedAt) < 180_000)
  const marketTrades = recentWorkerTrades ? workerTrades : currentDetails?.trades ?? workerTrades
  const displayCandles = cachedCandles ?? currentDetails?.candles ?? workerCandles
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  const [version, refresh] = useState(0)

  useEffect(() => {
    if (!authenticated) return
    let stale = false
    let timer: ReturnType<typeof setTimeout>
    const poll = async () => {
      try {
        const result = await graphqlRequest<{ getStatus: string | null; getRisk: Risk | null; worker: WorkerControl | null }>({
          query: statusQuery, variables: { key: workerKey, riskKey: workerRiskKey, chainKey: workerKey }
        })
        if (!('data' in result) || result.errors?.length) throw new Error('Unavailable')
        if (!stale) {
          setSnapshot({ chain: workerKey, data: result.data?.getStatus ? JSON.parse(result.data.getStatus) : null })
          setRisk(result.data?.getRisk ?? null)
          setWorker(result.data?.worker ?? null)
          setWorkerError('')
          setError('')
          reportHealth('desk:' + workerKey, chain.label + ' desk connection', true)
        }
      } catch {
        if (!stale) {
          setError('Couldn’t load the latest snapshot. Check the desk connection and try again.')
          reportHealth('desk:' + workerKey, chain.label + ' desk connection', false)
        }
      } finally {
        if (!stale) {
          setLoading(false)
          timer = setTimeout(poll, 30_000)
        }
      }
    }
    void poll()
    return () => { stale = true; clearTimeout(timer) }
  }, [authenticated, version, workerKey, chain.label, reportHealth])

  useEffect(() => {
    const controller = new AbortController()
    async function load() {
      try {
        const rows = await fetchPools(chain, controller.signal)
        if (!rows.length) throw new Error('No pools returned')
        if (!controller.signal.aborted) {
          setPublicPools({ chain: chain.id, rows })
          reportHealth('feed:' + chain.id, chain.label + ' pool feed', true)
        }
      } catch {
        if (!controller.signal.aborted) {
          setPublicPools(previous => ({
            chain: chain.id, rows: previous?.chain === chain.id ? previous.rows : [], failed: true
          }))
          reportHealth('feed:' + chain.id, chain.label + ' pool feed', false)
        }
      }
    }
    void load()
    const timer = setInterval(load, 120_000)
    return () => { controller.abort(); clearInterval(timer) }
  }, [chain, version, reportHealth])

  useEffect(() => {
    if (!poolAddress) return
    const controller = new AbortController()
    const address = poolAddress
    async function load() {
      if (cachedCandles && recentWorkerTrades) return
      const details = await fetchPoolDetails(chain, address, controller.signal)
      if (controller.signal.aborted) return
      if (!cachedCandles && (details.candles || details.candlesFailed)) {
        reportHealth('chart:' + detailsKey, chain.label + ' chart data', Boolean(details.candles))
      }
      setPublicDetails(previous => ({
        key: detailsKey,
        data: {
          candlesFailed: details.candlesFailed,
          candles: details.candles ?? (previous?.key === detailsKey ? previous.data.candles : undefined),
          trades: details.trades ?? (previous?.key === detailsKey ? previous.data.trades : undefined)
        }
      }))
    }
    void load()
    const timer = setInterval(load, 120_000)
    return () => { controller.abort(); clearInterval(timer) }
  }, [chain, detailsKey, poolAddress, isRobinhood, Boolean(cachedCandles), recentWorkerTrades, version, reportHealth])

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
      alert('bot', enabled ? `${chain.label} worker enabled` : `${chain.label} worker stopped`, { kind: 'success' })
      refresh(v => v + 1)
    } catch (error) {
      const message = error instanceof Error ? error.message : `Could not change ${chain.label} worker`
      setWorkerError(message)
      alert('bot', message, { kind: 'error', persistent: true, history: true })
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
    const previous = lastActivity.current
    const newest = data.activity[0]?.id ?? 0
    lastActivity.current = { chain: workerKey, newest }
    if (previous?.chain !== workerKey) return
    data.activity.filter(event => event.id > previous.newest &&
      /^(?:(?:BUY|SELL) confirmed|Transaction still pending|Confirmations need manual reconciliation|.*Execution halted|.*(?:session|permission).*expired)/i.test(event.text))
      .slice(0, 3).reverse().forEach(event => {
        const urgent = /reconciliation|halted|expired/i.test(event.text)
        alert('bot', event.text.split('\n')[0], { persistent: urgent, history: true,
          kind: urgent ? 'error' : 'info', action: urgent ? {
            label: 'Open worker', onClick: () => document.getElementById('desk-worker')?.scrollIntoView({ block: 'nearest' })
          } : undefined })
      })
  }, [data, workerKey, alert])

  const liquidityFloor = marketSnapshot?.liquidityFloor || 20_000
  useEffect(() => {
    if (publicPools?.chain === chain.id && publicPools.failed && !marketSnapshot) return
    for (const row of visiblePools) {
      const key = chain.id + ':' + row.pool
      if (!watched.includes(key)) continue
      const previous = previousLiquidity.current.get(key)
      previousLiquidity.current.set(key, row.liquidity)
      if (previous !== undefined && previous < liquidityFloor && row.liquidity >= liquidityFloor) {
        alert('watch', row.name + ' crossed your liquidity threshold', {
          description: '$' + liquidityFloor.toLocaleString() + ' minimum liquidity',
          action: { label: 'Open pool', onClick: () => {
            setChain(chain)
            writePreference('overnight-live-chain', chain.id)
            setSelectedPool(row.pool)
          } },
        })
      }
    }
  }, [visiblePools, watched, liquidityFloor, chain, marketSnapshot, publicPools, alert])

  useEffect(() => {
    if (!authenticated) return
    let disposed = false
    async function readWallets() {
      const states = await Promise.allSettled(chains.map(async network => {
        const key = network.id === 'eth' ? 'ethereum' : network.id
        const result = await graphqlRequest<{ getStatus: string | null }>({
          query: 'query WalletAddress($key: String!) { getStatus(key: $key) }', variables: { key },
        })
        const output = result.data?.getStatus ? JSON.parse(result.data.getStatus) as Snapshot : null
        return [network.id, output?.wallet] as const
      }))
      if (!disposed) setWalletAddresses(previous => {
        const next = { ...previous }
        for (const state of states) if (state.status === 'fulfilled') {
          const [network, address] = state.value
          next[network] = address
        }
        return next
      })
    }
    void readWallets()
    const timer = setInterval(readWallets, 120_000)
    return () => { disposed = true; clearInterval(timer) }
  }, [authenticated])

  const delayed = !!data && Date.now() - Date.parse(data.updatedAt) > 120_000
  const status = isRobinhood
    ? delayed ? 'Stale snapshot' : data?.mode === 'shadow' && data.stage === 'running' ? 'Awaiting live signer' : data?.stage ?? (loading ? 'Connecting' : 'No snapshot')
    : data ? (delayed ? 'Stale snapshot' : data.stage ?? 'Worker')
      : publicPools?.chain !== chain.id ? 'Connecting' : publicPools.failed ? 'Feed unavailable' : 'Market data'
  const position = data?.mode === 'live' && data?.position && (data.position.pool ? data.position.pool === pool?.pool : data.position.name === pool?.name)
    ? data.position : null
  const pending = data?.mode === 'live' && data?.pending && data.pending.pool === pool?.pool ? data.pending : null

  const poolFeedFailed = publicPools?.chain === chain.id && publicPools.failed
  const serviceDetails = [
    error, data?.issue,
    delayed ? 'The latest worker snapshot is stale.' : null,
    data?.stage === 'degraded' ? 'The worker reported degraded service.' : null,
    data?.stage === 'disconnected' ? 'The worker reported that it is disconnected.' : null,
    poolFeedFailed ? chain.label + ' pool feed unavailable.' + (visiblePools.length ? ' Showing the last available pools.' : '') : null,
    !cachedCandles && currentDetails?.candlesFailed ? 'Chart data is delayed.' : null,
  ].filter((message): message is string => Boolean(message))
  const disconnected = data?.stage === 'disconnected' || (Boolean(error) && !data) || (poolFeedFailed && !visiblePools.length && !data)
  const tone = disconnected ? 'disconnected' : serviceDetails.length ? 'degraded' : status === 'running' ? 'good' : undefined
  const activeWallets = { ...walletAddresses, ...(data?.wallet ? { [chain.id]: data.wallet } : {}), ...authorityWallets }

  return <div className="desk-layout">
    <DeskHeader authenticated={authenticated} onAuth={onAuth} theme={{ preference, theme, choose }}
      network={<ChainMenubar chain={chain} onChange={next => {
        if (next.id === chain.id) return
        setSelectedPool('')
        setChain(next)
        writePreference('overnight-live-chain', next.id)
      }}/>}
      watchControl={pool && <button type="button" onClick={() => {
        const next = watched.includes(detailsKey) ? watched.filter(key => key !== detailsKey) : [...watched, detailsKey]
        previousLiquidity.current.delete(detailsKey)
        setWatched(next)
        writePreference('overnight-watched-pools', JSON.stringify(next))
      }}>{watched.includes(detailsKey) ? 'Unwatch' : 'Watch'} {pool.name}</button>}/>
    <main className="desk-scroll desk-workspace"><div className="desk-workspace-inner">
      <DeskPanes columnGroup={columnGroup} rowGroup={rowGroup} chart={<PoolChart pools={pool ? visiblePools.map(row => row.pool === pool.pool ? pool : row) : visiblePools}
            selected={pool?.pool ?? selectedPool} choose={setSelectedPool}
            charts={pool && displayCandles ? { [pool.pool]: displayCandles } : undefined}
            trades={marketTrades?.trades}
            stale={Boolean(!cachedCandles && currentDetails?.candlesFailed)}
            theme={theme} measure={measure} setMeasure={next => { setMeasure(next); writePreference('overnight-live-measure', next) }}
            chain={chain} refresh={() => refresh(v => v + 1)}/>} activity={<TradePanel marketOnly={!authenticated} pool={pool} pools={visiblePools} market={marketTrades}
            positions={data?.mode === 'live' ? data.positions ?? (data.position ? [data.position] : []) : []} pending={pending} activity={activity}
            mode={data?.mode ?? 'unavailable'} wallet={data?.wallet}
            chain={chain} measure={measure} onSelectPool={setSelectedPool}/>} rail={authenticated && <>
          <ExecutionTicket key={chain.id + ':' + pool?.pool} pool={pool} position={position} mode={data?.mode ?? 'unavailable'}
            wallet={data?.wallet} notify={notify} chain={chain} measure={measure}/>
          {Boolean(risk || data) && <RiskPanel current={risk} applied={data?.risk} limits={data?.limits} shadow={data?.mode === 'shadow'} save={saveRisk} notify={notify}/>}
          <div id="desk-worker"><WorkerCard worker={worker} busy={workerBusy} error={workerError} onToggle={setWorkerState}
            available={['ethereum', 'robinhood', 'elysium'].includes(workerKey)} chainLabel={chain.label}/></div>
        </>}/>
    </div></main>
    <DeskFooter walletAddresses={authenticated ? activeWallets : undefined} tone={tone} details={serviceDetails}
      appearance={<DeskAppearance key={theme} theme={theme} resetLayout={() => resetDeskLayout(columnGroup, rowGroup)}/>} status={disconnected ? 'Disconnected' : tone === 'degraded' ? 'Degraded' : authenticated ? status : 'Public market data'} telemetry={isRobinhood && data && <div className="updates"><span>Worker heartbeat <b>{time(data.updatedAt)}</b></span>
            <span>Market data <b>{time(data.marketAt)}</b></span><span>Telegram queue <b>{data.telegram.queued}</b></span></div>}
      walletOpen={walletOpen} walletButton={walletButton} onWallet={authenticated ? () => showWallet(!walletOpen) : undefined}/>
    {authenticated && <WalletFloat theme={theme} registerLock={registerWalletLock}
      open={walletOpen} minimize={() => showWallet(false)}
      saveWithdrawal={saveWithdrawalDraft} readWithdrawal={readWithdrawal}
      maxWithdrawal={isRobinhood ? data?.limits?.maxWithdrawalEth : undefined} addresses={authorityWallets} notify={text => alert('wallet', text, { kind: 'success' })}/>}
  </div>
}

function SignedInDesk({ signOut }: { signOut: () => void }) {
  const [operator, setOperator] = useState<boolean>()
  const [error, setError] = useState('')
  useEffect(() => {
    let active = true
    fetchAuthSession().then(session => {
      if (!active) return
      const token = session.tokens?.accessToken
      if (!token) { setError('Sign in again to continue.'); return }
      const groups = token.payload['cognito:groups']
      const isOperator = Array.isArray(groups) && groups.includes('SuperUsers')
      if (isOperator || !import.meta.env.VITE_DESK_TENANT_URL) {
        setOperator(isOperator)
        return
      }
      void initializeDeskSigners().catch(() => {
        // The desk remains available. A later sign-in retries recoverable provisioning.
      }).finally(() => { if (active) setOperator(false) })
    }).catch(() => { if (active) setError('Unable to verify your session.') })
    return () => { active = false }
  }, [])
  const page = new URLSearchParams(location.search).get('page')
  if (operator === undefined) return <main className="shell offline">
    <p role="status">{error || 'Opening your desk…'}</p>{error && <button onClick={signOut}>Sign out</button>}
  </main>
  if (page === 'wallets') return <DeskPage signOut={signOut}><Wallets/></DeskPage>
  if (!operator || page === 'desk') return <DeskPage signOut={signOut}><UserDesk/></DeskPage>
  return <Dashboard authenticated onAuth={signOut}/>
}

createRoot(document.getElementById('root')!).render(<StrictMode>
  {configured ? <OperatorLogin guest={signIn => <Notifications><Dashboard authenticated={false} onAuth={signIn}/></Notifications>}>{signOut => {
    const endSession = () => { clearNotificationHistory(); signOut() }
    if (['security','profile','account','billing','api','settings'].includes(new URLSearchParams(location.search).get('page') || '')) return <Notifications><DeskPage signOut={endSession}><AccountPage logout={endSession}/></DeskPage></Notifications>
    return <Notifications><SignedInDesk signOut={endSession}/></Notifications>
  }}</OperatorLogin> :
    <main className="shell offline"><Brand/><h1>Robinhood Chain</h1><p>Connect the Desk API to load status.</p></main>}
</StrictMode>)
