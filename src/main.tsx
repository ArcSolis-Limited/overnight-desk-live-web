import { initializeDeskSigners, loadManagedAddresses, UserDesk } from './user-desk'
import { NotificationMenu, Notifications, clearNotificationHistory, useNotifications } from './notifications'
import { DeskAppearance, DeskPanes, resetDeskLayout } from './desk-layout-controls'
import { useGroupRef } from 'react-resizable-panels'
import { Amplify } from 'aws-amplify'
import { fetchAuthSession } from 'aws-amplify/auth'
import { OperatorLogin } from './operator-login'
import { ErrorBoundary } from './error-boundary'
import { StrictMode, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import './styles.css'
import {AccountMenu, AccountPage} from './account'
import { ThemeSwitcher, type ThemePreference, Separator } from './ui'
import { PoolChart, RiskPanel, WorkerCard, type ChartData, type Limits, type Risk, type WorkerControl } from './desk-tools'

import { ExecutionTicket, TradePanel, time, readPreference, writePreference,
  type Activity, type Pending, type Pool, type Position, type TradeData } from './workspace'

import { ChainMenubar } from './terminal-controls'
import { chains, type Chain, type Measure } from './markets'
import { isPoolAddress, matchingWorkerHistory, type ChartInterval, type FeedIssue } from './market-data'
import { formatFeedIssue, recordMarketIssue } from './market-feed'
import { useMarketDiscovery, useMarketHistory, useMarketPair } from './use-market-data'
import { DeskFooter } from './desk-footer'
import { useDeskPortfolio, withdrawalWallets, type PortfolioRow, type WalletAddresses } from './desk-balances'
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
  marketFeedIssues?: Omit<FeedIssue, 'network'>[]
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
const riskFields = 'sizeBps liquidityUsd takeProfitBps paused revision ticketCap dailyLoss feeCap'
const statusQuery = 'query ChainStatus($key: String!, $chainKey: String!) { getStatus(key: $key) worker(chain: $chainKey) { enabled running updatedAt message } }'
const riskQuery = 'query ChainRisk($riskKey: String!) { getRisk(key: $riskKey) { ' + riskFields + ' } }'
const riskMutation = 'mutation SaveRisk($riskKey: String!, $settings: RiskUpdate!) { saveRisk(key: $riskKey, settings: $settings) { ' + riskFields + ' } }'
const themeKey = 'overnight-theme'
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
      <NotificationMenu watchControl={watchControl}/>
      <ThemeSwitcher value={theme.preference} onChange={theme.choose}/>
      <AccountMenu authenticated={authenticated} onAuth={onAuth}/>
    </div>
  </div></header>
}

async function readWithdrawal(id: string) {
  const result = await graphqlRequest<{ readWithdrawal: Withdrawal | null }>({
    query: withdrawalReadQuery,
    variables: { id },
  })
  return result.data?.readWithdrawal ?? null
}

async function saveWithdrawal(draft: WithdrawalDraft) {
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
  const created = result.data?.requestWithdrawal
  if (!created) throw new Error('Withdrawal request failed.')
  return created
}

const operatorWithdrawal = { saveWithdrawal, readWithdrawal, addresses: authorityWallets }

function useWalletDetails(operator: boolean | undefined, walletRevision: number) {
  const [addresses, setAddresses] = useState<WalletAddresses>({})
  const [robinhoodLimit, setRobinhoodLimit] = useState<string>()
  useEffect(() => {
    if (operator === undefined) return
    const controller = new AbortController()
    async function refresh() {
      if (!operator) {
        const managed = await loadManagedAddresses(controller.signal).catch(() => undefined)
        if (managed && !controller.signal.aborted) setAddresses(managed)
        return
      }
      const states = await Promise.allSettled(chains.map(async network => {
        const key = network.id === 'eth' ? 'ethereum' : network.id
        const result = await graphqlRequest<{ getStatus: string | null }>({
          query: 'query WalletAddress($key: String!) { getStatus(key: $key) }', variables: { key },
        })
        const output = result.data?.getStatus ? JSON.parse(result.data.getStatus) as Snapshot : null
        return { network: network.id, address: output?.wallet, limit: output?.limits?.maxWithdrawalEth, issues: output?.marketFeedIssues ?? [] }
      }))
      if (controller.signal.aborted) return
      const updates = states.flatMap(state => state.status === 'fulfilled' ? [state.value] : [])
      for (const { network, issues } of updates) {
        for (const issue of issues) recordMarketIssue({ ...issue, network, source: 'Worker' })
      }
      const robinhood = updates.find(update => update.network === 'robinhood')
      if (robinhood) setRobinhoodLimit(robinhood.limit)
      setAddresses(previous => {
        const next = { ...previous }
        for (const { network, address } of updates) {
          if (address) next[network] = address
          else delete next[network]
        }
        return next
      })
    }
    void refresh()
    const timer = setInterval(refresh, 120_000)
    return () => { controller.abort(); clearInterval(timer) }
  }, [operator, walletRevision])
  return { addresses, robinhoodLimit }
}

function DeskPage({ signOut, portfolio, withdrawal, children }: {
  signOut: () => void; portfolio: PortfolioRow[]; withdrawal?: React.ComponentProps<typeof DeskFooter>['withdrawal']; children: React.ReactNode
}) {
  const theme = useTheme()
  return <div className="desk-layout">
    <DeskHeader authenticated onAuth={signOut} theme={theme}/>
    <div className="desk-scroll desk-secondary">{children}</div>
    <DeskFooter portfolio={portfolio} withdrawal={withdrawal}
      appearance={<DeskAppearance key={theme.theme} theme={theme.theme}/>}/>
  </div>
}

function Dashboard({ authenticated, onAuth, portfolio, withdrawal }: {
  authenticated: boolean; onAuth: () => void; portfolio?: PortfolioRow[]; withdrawal?: React.ComponentProps<typeof DeskFooter>['withdrawal']
}) {
  const { theme, preference, choose } = useTheme()
  const columnGroup = useGroupRef()
  const rowGroup = useGroupRef()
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
  const [riskSnapshot, setRisk] = useState<{ chain: string; data: Risk | null }>()
  const [worker, setWorker] = useState<WorkerControl | null>(null)
  const [workerError, setWorkerError] = useState('')
  const [workerBusy, setWorkerBusy] = useState(false)
  const [chain, setChain] = useState<Chain>(() => chains.find(item => item.id === readPreference('overnight-live-chain')) ?? chains[5])
  const [selection, setSelection] = useState<Partial<Record<Chain['id'], string>>>({})
  const [measure, setMeasure] = useState<Measure>(() => readPreference('overnight-live-measure') === 'price' ? 'price' : 'cap')
  const [version, refresh] = useState(0)
  const isRobinhood = chain.id === 'robinhood'
  const workerKey = chain.id === 'eth' ? 'ethereum' : chain.id
  const workerRiskKey = workerKey + '-risk'
  const risk = riskSnapshot?.chain === workerKey ? riskSnapshot.data : null
  const data = snapshot?.chain === workerKey ? snapshot.data : null
  const ethereumData = chain.id === 'eth' && data?.chainId === 1 ? data : null
  const robinhoodData = isRobinhood && (data?.chainId === 4663 || data?.chainId === undefined) ? data : null
  const marketSnapshot = robinhoodData ?? ethereumData
  const publicPools = useMarketDiscovery(chain.id, version)
  const discoveredPools = publicPools?.rows ?? []
  const workerPools = (marketSnapshot?.pools ?? []).filter(row => row.stage !== 'Manual route')
  const openPool = data?.mode === 'live' ? data.position?.pool ?? data.positions?.[0]?.pool : undefined
  const openWorkerPool = workerPools.find(row => row.pool === openPool)
  const pools = openWorkerPool && !discoveredPools.some(row => row.pool === openPool)
    ? [openWorkerPool, ...discoveredPools] : discoveredPools
  const visible = new Map(pools.map(row => [row.pool, row]))
  const selectedAddress = selection[chain.id]
  const poolAddress = selectedAddress && visible.has(selectedAddress) ? selectedAddress
    : openPool && isPoolAddress(openPool) ? openPool : visible.keys().next().value
  const previousPool = useRef<{ network: string; row: Pool }>()
  const discovered = poolAddress ? visible.get(poolAddress) : undefined
  const lastSelected = previousPool.current?.network === chain.id && previousPool.current.row.pool === poolAddress ? previousPool.current.row : undefined
  const pair = useMarketPair(chain.id, poolAddress, version, lastSelected?.baseToken?.address ?? discovered?.baseToken?.address)
  const matchingDiscovery = !lastSelected?.baseToken || discovered?.baseToken?.address === lastSelected.baseToken.address ? discovered : undefined
  const snapshotRow = pair?.failed ? undefined : pair?.row
  const current = snapshotRow && matchingDiscovery ? {
    ...snapshotRow, name: matchingDiscovery.name, symbol: matchingDiscovery.symbol ?? snapshotRow.symbol,
    baseToken: matchingDiscovery.baseToken, quoteToken: matchingDiscovery.quoteToken,
    createdAt: matchingDiscovery.createdAt, image: snapshotRow.image ?? matchingDiscovery.image,
  } : pair?.failed ? matchingDiscovery ?? pair.row ?? lastSelected : snapshotRow ?? matchingDiscovery ?? lastSelected
  useEffect(() => {
    if (current) previousPool.current = { network: chain.id, row: current }
  }, [chain.id, current])
  if (current) visible.set(current.pool, current)
  const visiblePools = [...visible.values()].map(row => {
    const worker = workerPools.find(item => item.pool === row.pool)
    return worker ? { ...row, stage: worker.stage, feeBps: worker.feeBps ?? row.feeBps, tickSpacing: worker.tickSpacing ?? row.tickSpacing } : row
  })
  const pool = visiblePools.find(row => row.pool === poolAddress)
  const baseToken = pool?.baseToken?.address
  const [chartInterval, setChartInterval] = useState<ChartInterval>(5)
  const resolution = chartInterval === 1 ? 1 : 5
  const history = useMarketHistory(chain.id, poolAddress, baseToken, version, resolution)
  const detailsKey = chain.id + ':' + poolAddress
  const activity = data?.activity ?? []
  const workerCandles = resolution === 5 && pool ? matchingWorkerHistory(marketSnapshot?.chartData?.[pool.pool], baseToken) : undefined
  const workerTrades = pool && matchingWorkerHistory(marketSnapshot?.tradeData?.[pool.pool], baseToken)
  const marketTrades = pool ? history.details?.trades ?? workerTrades : undefined
  const displayCandles = history.candles ?? workerCandles

  function setSelectedPool(address: string) {
    if (isPoolAddress(address)) {
      setSelection(previous => ({ ...previous, [chain.id]: address }))
    }
  }

  useEffect(() => {
    if (publicPools) reportHealth('feed:' + chain.id, chain.label + ' pool feed', !publicPools.failed)
  }, [publicPools, chain.id, chain.label, reportHealth])

  useEffect(() => {
    if (history.details) reportHealth('chart:' + detailsKey, chain.label + ' chart data', !history.details.candlesFailed)
  }, [history.details, detailsKey, chain.label, reportHealth])

  useEffect(() => {
    for (const issue of data?.marketFeedIssues ?? []) recordMarketIssue({ ...issue, network: chain.id, source: 'Worker' })
  }, [data, chain.id])

  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    if (!authenticated) return
    let stale = false
    let timer: ReturnType<typeof setTimeout>
    const poll = async () => {
      try {
        const riskRequest = graphqlRequest<{ getRisk: Risk | null }>({
          query: riskQuery, variables: { riskKey: workerRiskKey }
        }).then(result => {
          if (!stale) {
            setRisk({ chain: workerKey, data: result.data?.getRisk ?? null })
            reportHealth('risk:' + workerKey, chain.label + ' risk settings', Boolean(result.data?.getRisk))
          }
        }).catch(() => {
          if (!stale) {
            setRisk({ chain: workerKey, data: null })
            reportHealth('risk:' + workerKey, chain.label + ' risk settings', false)
          }
        })
        const result = await graphqlRequest<{ getStatus: string | null; worker: WorkerControl | null }>({
          query: statusQuery, variables: { key: workerKey, chainKey: workerKey }
        })
        if (!('data' in result) || result.errors?.length) throw new Error('Unavailable')
        if (!stale) {
          setSnapshot({ chain: workerKey, data: result.data?.getStatus ? JSON.parse(result.data.getStatus) : null })
          setWorker(result.data?.worker ?? null)
          setWorkerError('')
          setError('')
          reportHealth('desk:' + workerKey, chain.label + ' desk connection', true)
        }
        await riskRequest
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

  async function saveRisk(settings: Risk) {
    const result = await graphqlRequest<{ saveRisk: Risk | null }>({
      query: riskMutation, variables: { riskKey: workerRiskKey, settings }
    })
    if (!('data' in result) || result.errors?.length || !result.data?.saveRisk) throw new Error('Risk save failed')
    setRisk({ chain: workerKey, data: result.data.saveRisk })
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
    if (publicPools?.failed && !marketSnapshot) return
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

  const delayed = !!data && Date.now() - Date.parse(data.updatedAt) > 120_000
  const status = isRobinhood
    ? delayed ? 'Stale snapshot' : data?.mode === 'shadow' && data.stage === 'running' ? 'Awaiting live signer' : data?.stage ?? (loading ? 'Connecting' : 'No snapshot')
    : data ? (delayed ? 'Stale snapshot' : data.stage ?? 'Worker')
      : !publicPools ? 'Connecting' : publicPools.failed ? 'Feed unavailable' : 'Market data'
  const position = data?.mode === 'live' && data?.position && (data.position.pool ? data.position.pool === pool?.pool : data.position.name === pool?.name)
    ? data.position : null
  const pending = data?.mode === 'live' ? data.pending : null

  const poolFeedFailed = publicPools?.failed
  const serviceDetails = [
    error, data?.issue,
    delayed ? 'The latest worker snapshot is stale.' : null,
    data?.stage === 'degraded' ? 'The worker reported degraded service.' : null,
    data?.stage === 'disconnected' ? 'The worker reported that it is disconnected.' : null,
    poolFeedFailed ? chain.label + ' pool feed unavailable.' + (visiblePools.length ? ' Showing the last available pools.' : '') : null,
    pair?.failed ? 'Current pair data is unavailable.' : null,
    history.details?.candlesFailed ? 'Chart data is delayed.' : null,
    history.details?.tradesFailed ? 'Swap history is delayed.' : null,
    ...[...(publicPools?.issues ?? []), ...(pair?.issues ?? []), ...(history.details?.issues ?? []),
      ...(history.older?.issues ?? [])].map(formatFeedIssue),
    ...(data?.marketFeedIssues ?? []).map(issue => formatFeedIssue({ ...issue, network: chain.id })),
  ].filter((message): message is string => Boolean(message))
  const disconnected = data?.stage === 'disconnected' || (Boolean(error) && !data) || (poolFeedFailed && !visiblePools.length && !data)
  const tone = disconnected ? 'disconnected' : serviceDetails.length ? 'degraded' : status === 'running' ? 'good' : undefined

  return <div className="desk-layout">
    <DeskHeader authenticated={authenticated} onAuth={onAuth} theme={{ preference, theme, choose }}
      network={<ChainMenubar chain={chain} onChange={next => {
        if (next.id === chain.id) return
        setChain(next)
        setSelection({})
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
            selected={poolAddress ?? ''} choose={setSelectedPool}
            charts={pool && displayCandles ? { [pool.pool]: displayCandles } : undefined}
            trades={marketTrades?.trades}
            stale={history.details?.candlesFailed}
            onEarlierRange={pool && history.candles ? history.loadEarlier : undefined}
            interval={chartInterval} setInterval={setChartInterval}
            theme={theme} measure={measure} setMeasure={next => { setMeasure(next); writePreference('overnight-live-measure', next) }}
            chain={chain} refresh={() => refresh(v => v + 1)}/>} activity={<TradePanel marketOnly={!authenticated} pool={pool} pools={visiblePools} market={marketTrades}
            positions={data?.mode === 'live' ? data.positions ?? (data.position ? [data.position] : []) : []} pending={pending} activity={activity}
            mode={data?.mode ?? 'unavailable'} wallet={data?.wallet}
            chain={chain} measure={measure} onSelectPool={setSelectedPool}/>} rail={authenticated && <>
          <ExecutionTicket key={chain.id + ':' + pool?.pool} pool={pool} position={position} mode={data?.mode ?? 'unavailable'}
            wallet={data?.wallet} notify={notify} chain={chain} measure={measure}/>
          {Boolean(risk || data) && <RiskPanel key={workerKey} current={risk} applied={data?.risk} limits={data?.limits} shadow={data?.mode === 'shadow'} save={saveRisk} notify={notify}/>}
          <div id="desk-worker"><WorkerCard worker={worker} busy={workerBusy} error={workerError} onToggle={setWorkerState}
            available={['ethereum', 'robinhood', 'elysium'].includes(workerKey)} chainLabel={chain.label}/></div>
        </>}/>
    </div></main>
    <DeskFooter portfolio={portfolio} tone={tone} details={[...new Set(serviceDetails)]}
      withdrawal={withdrawal}
      appearance={<DeskAppearance key={theme} theme={theme} resetLayout={() => resetDeskLayout(columnGroup, rowGroup)}/>} status={disconnected ? 'Disconnected' : tone === 'degraded' ? 'Degraded' : authenticated ? status : 'Public market data'} telemetry={isRobinhood && data && <div className="updates"><span>Charting provided by <a href="https://tradingview.com" target="_blank" rel="noopener noreferrer">TradingView</a></span>
            <Separator orientation="vertical" className="footer-telemetry-separator"/>
            <span className="heartbeat"><span className="pulse-heart" aria-hidden="true"/> <b>{time(data.updatedAt)}</b></span>
            <span>Market data <b>{time(data.marketAt)}</b></span><span>Telegram queue <b>{data.telegram.queued}</b></span></div>}/>
  </div>
}

function SignedInDesk({ signOut }: { signOut: () => void }) {
  const [operator, setOperator] = useState<boolean>()
  const [walletRevision, setWalletRevision] = useState(0)
  const [error, setError] = useState('')
  useEffect(() => {
    let active = true
    fetchAuthSession().then(session => {
      if (!active) return
      const token = session.tokens?.accessToken
      if (!token) { setError('Sign in again to continue.'); return }
      const groups = token.payload['cognito:groups']
      const isOperator = Array.isArray(groups) && groups.includes('SuperUsers')
      setOperator(isOperator)
      if (isOperator || !import.meta.env.VITE_DESK_TENANT_URL) return
      void initializeDeskSigners().then(() => {
        if (active) setWalletRevision(value => value + 1)
      }).catch(() => {
        // The desk remains available. A later sign-in retries recoverable provisioning.
      })
    }).catch(() => { if (active) setError('Unable to verify your session.') })
    return () => { active = false }
  }, [])
  const { addresses, robinhoodLimit } = useWalletDetails(operator, walletRevision)
  const portfolio = useDeskPortfolio(operator === undefined ? undefined : addresses, operator ? authorityWallets : undefined)
  const withdrawal = operator ? { ...operatorWithdrawal, maxWithdrawal: robinhoodLimit } : undefined
  const page = new URLSearchParams(location.search).get('page')
  if (operator === undefined) return <main className="shell offline">
    <p role="status">{error || 'Opening your desk…'}</p>{error && <button onClick={signOut}>Sign out</button>}
  </main>
  const settings = ['security','profile','account','billing','api','settings'].includes(page ?? '')
  if (settings || !operator || page === 'desk') return <DeskPage signOut={signOut} portfolio={portfolio} withdrawal={withdrawal}>
    {settings ? <AccountPage logout={signOut}/> : <UserDesk portfolio={portfolio} managedAddresses={operator ? {} : addresses}/>}
  </DeskPage>
  return <Dashboard authenticated onAuth={signOut} portfolio={portfolio} withdrawal={withdrawal}/>
}

createRoot(document.getElementById('root')!).render(<StrictMode>
  <ErrorBoundary>
    {configured ? <OperatorLogin guest={signIn => <Notifications><Dashboard authenticated={false} onAuth={signIn}/></Notifications>}>{signOut => {
      const endSession = () => { clearNotificationHistory(); signOut() }
      return <Notifications><SignedInDesk signOut={endSession}/></Notifications>
    }}</OperatorLogin> :
      <main className="shell offline"><Brand/><h1>Robinhood Chain</h1><p>Connect the Desk API to load status.</p></main>}
  </ErrorBoundary>
</StrictMode>)
