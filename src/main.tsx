import { StrictMode, useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { Amplify, type ResourcesConfig } from 'aws-amplify'
import { generateClient } from 'aws-amplify/data'
import { Authenticator } from '@aws-amplify/ui-react'
import '@aws-amplify/ui-react/styles.css'
import './styles.css'
import type { Schema } from '../amplify/data/resource'

type Snapshot = {
  mode: 'shadow' | 'live'
  stage: string
  issue: string | null
  updatedAt: string
  lastScanAt: string | null
  marketAt: string | null
  approvedPools: number
  liquidityFloor: number
  position: { name: string; spent: string; openedAt: string } | null
  telegram: { queued: number }
  pools: { name: string; pool: string; price: number; liquidity: number; buys?: number; sells?: number }[]
  activity: { id: number; at: string; text: string }[]
}

const generated = import.meta.glob('../amplify_outputs.json', { eager: true, import: 'default' })
const config = generated['../amplify_outputs.json'] as ResourcesConfig | undefined
if (config) Amplify.configure(config)
const client = config ? generateClient<Schema>() : null
const usd = new Intl.NumberFormat('en', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 })
const price = new Intl.NumberFormat('en', { style: 'currency', currency: 'USD', maximumSignificantDigits: 4 })
const time = (value: string | null) => value ? new Date(value).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : '—'
const explorer = 'https://robinhoodchain.blockscout.com'

function Brand() {
  return <a className="brand" href="#"><span aria-hidden="true" className="brand-icon">◒</span><span>Overnight Desk <small>LIVE</small></span></a>
}

function Dashboard({ signOut }: { signOut: (() => void) | undefined }) {
  const [data, setData] = useState<Snapshot | null>(null)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  const [version, refresh] = useState(0)

  useEffect(() => {
    let stale = false
    let timer: ReturnType<typeof setTimeout>
    const poll = async () => {
      try {
        const result = await client!.queries.robinhoodStatus()
        if (result.errors?.length) throw new Error('Unavailable')
        if (!stale) {
          setData(result.data ? JSON.parse(result.data) : null)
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

  const delayed = !!data && Date.now() - Date.parse(data.updatedAt) > 120_000
  const status = delayed ? 'Stale snapshot' : data?.stage ?? (loading ? 'Connecting' : 'No snapshot')
  return <>
    <header className="top"><div className="shell top-inner"><Brand/><div className="top-actions">
      <a href="#pools">Pools</a><a href="#activity">Activity</a><button onClick={signOut}>Sign out</button>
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
            <thead><tr><th>Pool</th><th>Price</th><th>Liquidity</th><th>Buys / sells (5m)</th><th>Liquidity check</th></tr></thead>
            <tbody>{data.pools.map(pool => <tr key={pool.pool}><th scope="row">{pool.name}</th>
              <td>{price.format(pool.price)}</td><td>{usd.format(pool.liquidity)}</td>
              <td>{pool.buys ?? '—'} / {pool.sells ?? '—'}</td>
              <td><span className={'pill ' + (pool.liquidity >= data.liquidityFloor ? 'good' : '')}>{pool.liquidity >= data.liquidityFloor ? 'Floor met' : 'Below floor'}</span></td>
            </tr>)}</tbody>
          </table></div> : <p className="empty">No configured pools appeared in the latest market snapshot.</p>}
        </section>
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
  {config ? <Authenticator hideSignUp>{({ signOut }) => <Dashboard signOut={signOut}/>}</Authenticator> :
    <main className="shell offline"><Brand/><h1>Robinhood Chain</h1><p>Connect the Amplify backend to load desk status.</p></main>}
</StrictMode>)
