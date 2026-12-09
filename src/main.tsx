import { StrictMode, useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { Amplify } from 'aws-amplify'
import { generateClient } from 'aws-amplify/api'
import { Authenticator } from '@aws-amplify/ui-react'
import '@aws-amplify/ui-react/styles.css'
import './styles.css'
import { PoolChart, RiskPanel, WalletPanel, type ChartData, type Limits, type Risk } from './desk-tools'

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
  position: { name: string; spent: string; openedAt: string } | null
  telegram: { queued: number }
  pools: { name: string; pool: string; price: number; liquidity: number; buys?: number; sells?: number }[]
  activity: { id: number; at: string; text: string }[]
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
const usd = new Intl.NumberFormat('en', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 })
const price = new Intl.NumberFormat('en', { style: 'currency', currency: 'USD', maximumSignificantDigits: 4 })
const time = (value: string | null) => value ? new Date(value).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : '—'
const explorer = 'https://robinhoodchain.blockscout.com'

function Brand() {
  return <a className="brand" href="#"><span aria-hidden="true" className="brand-icon">◒</span><span>Overnight Desk <small>LIVE</small></span></a>
}

function Dashboard({ signOut }: { signOut: (() => void) | undefined }) {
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

  const delayed = !!data && Date.now() - Date.parse(data.updatedAt) > 120_000
  const status = delayed ? 'Stale snapshot' : data?.stage ?? (loading ? 'Connecting' : 'No snapshot')
  return <>
    <header className="top"><div className="shell top-inner"><Brand/><div className="top-actions">
      <a href="#pools">Pools</a><a href="#chart">Chart</a><a href="#risk">Risk</a><a href="#wallet">Wallets</a><button onClick={signOut}>Sign out</button>
    </div></div></header>
    <main className="shell">
      <section className="heading">
        <div><p className="eyebrow">EXECUTION DESK</p><h1>Robinhood Chain</h1><p className="lead">Monitor the worker, verified pools and execution activity.</p></div>
        <div className="heading-actions"><span className={'pill ' + (status === 'running' ? 'good' : '')}>{status}</span>
          <button onClick={() => refresh(v => v + 1)}>Refresh</button></div>
      </section>
      {error && <p className="notice" role="status">{error}</p>}
      {!error && !data && <p className="notice" role="status">{loading ? 'Loading worker status…' : 'Waiting for the first worker snapshot.'}</p>}
      {data && <>
        <section className="cards" aria-label="Desk overview">
          <article><p>Execution mode</p><strong>{data.mode === 'shadow' ? 'Shadow' : 'Live'}</strong><small>{data.mode === 'shadow' ? 'Real orders disabled' : 'Real orders enabled'}</small></article>
          <article><p>Approved pools</p><strong>{data.approvedPools}</strong><small>{usd.format(data.liquidityFloor)} entry liquidity floor</small></article>
          <article><p>Open position</p><strong>{data.position?.name ?? 'None'}</strong><small>{data.position ? `${data.position.spent} ETH equivalent · ${time(data.position.openedAt)}` : 'Awaiting a qualifying signal'}</small></article>
          <article><p>Telegram alerts</p><strong>{data.telegram.queued}</strong><small>Waiting for delivery</small></article>
        </section>
        {data.issue && <p className="notice" role="status">{data.issue}</p>}
        <div className="updates"><span>Worker heartbeat <b>{time(data.updatedAt)}</b></span>
          <span>Market data <b>{time(data.marketAt)}</b></span></div>
        <section className="panel" id="pools">
          <div className="panel-head"><div><h2>Verified pools</h2><p>Current market data for the worker’s configured pools.</p></div></div>
          {data.pools.length ? <div className="table-wrap"><table>
            <thead><tr><th>Pool</th><th>Price</th><th>Liquidity</th><th>Buys / sells (5m)</th><th>Liquidity check</th><th>Chart</th></tr></thead>
            <tbody>{data.pools.map(pool => <tr key={pool.pool}><th scope="row">{pool.name}</th>
              <td>{price.format(pool.price)}</td><td>{usd.format(pool.liquidity)}</td>
              <td>{pool.buys ?? '—'} / {pool.sells ?? '—'}</td>
              <td><span className={'pill ' + (pool.liquidity >= data.liquidityFloor ? 'good' : '')}>{pool.liquidity >= data.liquidityFloor ? 'Floor met' : 'Below floor'}</span></td>
              <td><a href="#chart" onClick={() => setSelectedPool(pool.pool)}>Open chart</a></td>
            </tr>)}</tbody>
          </table></div> : <p className="empty">No configured pools appeared in the latest market snapshot.</p>}
        </section>
        <PoolChart pools={data.pools} selected={selectedPool} choose={setSelectedPool} charts={data.chartData}/>
        <RiskPanel current={risk} applied={data.risk} limits={data.limits} shadow={data.mode === 'shadow'} save={saveRisk}/>
        <WalletPanel wallet={data.wallet}/>
        <section className="panel" id="activity"><div className="panel-head"><h2>Recent activity</h2></div>
          {data.activity.length ? <ol className="activity">{data.activity.map(event => {
            const hash = event.text.match(/https:\/\/robinhoodchain\.blockscout\.com\/tx\/(0x[a-fA-F0-9]{64})/)?.[1]
            return <li key={event.id}><time dateTime={event.at}>{time(event.at)}</time><div>
              <p>{hash ? event.text.replace(explorer + '/tx/' + hash, '').trim() : event.text}</p>
              {hash && <a href={explorer + '/tx/' + hash} target="_blank" rel="noreferrer">View transaction ↗</a>}
            </div></li>
          })}</ol> : <p className="empty">No worker events recorded yet.</p>}
        </section>
      </>}
    </main>
  </>
}

createRoot(document.getElementById('root')!).render(<StrictMode>
  {configured ? <Authenticator hideSignUp>{({ signOut }) => <Dashboard signOut={signOut}/>}</Authenticator> :
    <main className="shell offline"><Brand/><h1>Robinhood Chain</h1><p>Connect the Amplify backend to load desk status.</p></main>}
</StrictMode>)
