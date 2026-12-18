import { fetchAuthSession } from 'aws-amplify/auth'
import { useEffect, useState, type FormEvent } from 'react'
import { chains } from './markets'
import { formatFeedIssue, marketLogEvent, readMarketLog } from './market-feed'
import { CoinIcon } from './terminal-controls'
import { Button } from './ui'
import { formatPortfolioUsd, networkIds, summarizePortfolio, type Network, type PortfolioRow, type WalletAddresses } from './desk-balances'
import { ManagedWallets, PortfolioBalances } from './desk-portfolio'
import './user-desk.css'

const endpoint = import.meta.env.VITE_DESK_TENANT_URL
const sections = ['Positions', 'Orders', 'Transactions', 'Wallets', 'Portfolio', 'Market data log'] as const
type Section = typeof sections[number]
type DeskRow = Record<string, string | number | boolean | null> & { recordId: string }
type Page = { records: DeskRow[]; cursor?: string }

async function request<T>(query?: URLSearchParams, action?: object, signal?: AbortSignal): Promise<T> {
  if (!endpoint) throw new Error('Your personal desk is not configured in this environment.')
  const token = (await fetchAuthSession()).tokens?.accessToken
  if (!token) throw new Error('Sign in again to open your desk.')
  const url = new URL('/desk', endpoint)
  if (query) url.search = query.toString()
  const response = await fetch(url, {
    method: action ? 'POST' : 'GET', signal,
    headers: { Authorization: 'Bearer ' + token.toString(), 'Content-Type': 'application/json' },
    body: action ? JSON.stringify(action) : undefined,
  })
  const result = await response.json()
  if (!response.ok) throw new Error(result.error ?? 'Your desk request failed.')
  return result
}

type LedgerSection = Exclude<Section, 'Wallets' | 'Portfolio' | 'Market data log'>
const fields: Record<LedgerSection, [string, string][]> = {
  Positions: [['token', 'Asset'], ['quantity', 'Quantity'], ['state', 'Status'], ['updatedAt', 'Updated']],
  Orders: [['side', 'Side'], ['token', 'Asset'], ['amount', 'Amount'], ['state', 'Status']],
  Transactions: [['hash', 'Transaction'], ['to', 'Recipient'], ['valueWei', 'Value (wei)'], ['state', 'Status']],
}

function cell(field: string, value: unknown) {
  if (typeof value === 'boolean') return value ? 'Yes' : 'No'
  if (typeof value !== 'string' && typeof value !== 'number') return '—'
  if (field === 'state' && value === 'inactive') return 'Ready for delegation'
  if (field.endsWith('At') && typeof value === 'string') return new Date(value).toLocaleString()
  return value
}

async function loadSection(section: string, signal: AbortSignal): Promise<DeskRow[]> {
  const records: DeskRow[] = []
  const seen = new Set<string>()
  let cursor: string | undefined
  do {
    signal.throwIfAborted()
    const query = new URLSearchParams({ section })
    if (cursor) query.set('cursor', cursor)
    const result = await request<Page>(query, undefined, signal)
    records.push(...result.records)
    cursor = result.cursor
    if (cursor && seen.has(cursor)) throw new Error('Desk returned a repeated page cursor.')
    if (cursor) seen.add(cursor)
  } while (cursor)
  return records
}

export async function loadManagedAddresses(signal: AbortSignal): Promise<WalletAddresses> {
  const addresses: WalletAddresses = {}
  if (!endpoint) return addresses
  const wallets = await loadSection('wallets', signal)
  for (const row of wallets) {
    const network = chains.find(item => networkIds[item.id] === row.chainId)
    if (network && row.kind === 'managed-wallet' && row.state === 'ready' && typeof row.address === 'string') {
      addresses[network.id] = row.address
    }
  }
  return addresses
}

export async function initializeDeskSigners() {
  if (!endpoint) return
  const result = await request<{ signers: { state: string }[] }>(undefined, { action: 'initialize-signers' })
  if (result.signers.some(signer => signer.state === 'retry')) {
    await request(undefined, { action: 'initialize-signers' })
  }
}

export function UserDesk({ portfolio, managedAddresses }: { portfolio: PortfolioRow[]; managedAddresses: WalletAddresses }) {
  const [section, setSection] = useState<Section>('Positions')
  const [page, setPage] = useState<Page>()
  const [revision, setRevision] = useState(0)
  const [transactions, setTransactions] = useState<DeskRow[]>()
  const [error, setError] = useState('')
  const [feedback, setFeedback] = useState('')
  const [busy, setBusy] = useState(false)
  const [network, setNetwork] = useState<Network | 'all'>('all')
  const [marketLog, setMarketLog] = useState(readMarketLog)
  const ledgerSection = section === 'Wallets' || section === 'Portfolio' || section === 'Market data log' ? undefined : section
  const providerIssues = marketLog.filter(issue => network === 'all' || issue.network === network)
  useEffect(() => {
    const refresh = () => setMarketLog(readMarketLog())
    window.addEventListener(marketLogEvent, refresh)
    return () => window.removeEventListener(marketLogEvent, refresh)
  }, [])
  const chainId = network === 'all' ? undefined : networkIds[network]
  const address = network === 'all' ? undefined : managedAddresses[network]
  const filteredPortfolio = portfolio.filter(row => network === 'all' || row.chain.id === network)
  const total = summarizePortfolio(filteredPortfolio)

  useEffect(() => {
    if (!ledgerSection) return
    const abort = new AbortController()
    setPage(undefined)
    setError('')
    loadSection(ledgerSection.toLowerCase(), abort.signal).then(records => {
      if (!abort.signal.aborted) setPage({ records })
    }).catch(failure => { if (!abort.signal.aborted) setError(failure.message) })
    return () => abort.abort()
  }, [ledgerSection, revision])

  useEffect(() => {
    const abort = new AbortController()
    void loadSection('transactions', abort.signal).then(records => {
      if (!abort.signal.aborted) setTransactions(records)
    }).catch(() => {})
    return () => abort.abort()
  }, [revision])

  async function run(action: () => Promise<void>, success: string) {
    setBusy(true); setError(''); setFeedback('')
    try { await action(); setFeedback(success); setRevision(value => value + 1) }
    catch (failure) { setError(failure instanceof Error ? failure.message : 'Request failed.') }
    finally { setBusy(false) }
  }

  async function exportPortfolio() {
    setBusy(true); setError(''); setFeedback('')
    try {
      const rows: { time: string; totalUsd: number }[] = []
      let next: string | undefined
      do {
        const query = new URLSearchParams({ section: 'portfolio' })
        if (next) query.set('cursor', next)
        const result = await request<Page>(query)
        for (const { recordedAt, totalUsd } of result.records) {
          if (typeof recordedAt !== 'string' || typeof totalUsd !== 'number' ||
              !Number.isFinite(Date.parse(recordedAt)) || !Number.isFinite(totalUsd) || totalUsd < 0) continue
          rows.push({ time: new Date(recordedAt).toISOString(), totalUsd })
        }
        next = result.cursor
      } while (next)
      if (!rows.length) throw new Error('There are no recorded portfolio values to export.')
      rows.sort((a, b) => a.time.localeCompare(b.time))
      const csv = ['time,totalUsd', ...rows.map(row => row.time + ',' + row.totalUsd)].join('\n') + '\n'
      const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }))
      const link = document.createElement('a')
      link.href = url
      link.download = 'overnight-desk-portfolio.csv'
      link.click()
      window.setTimeout(() => URL.revokeObjectURL(url), 30_000)
      setFeedback('Import the CSV as a file data source in DegenView to chart recorded portfolio value.')
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Portfolio export failed.')
    } finally {
      setBusy(false)
    }
  }

  function submit(event: FormEvent<HTMLFormElement>, action: string, success: string) {
    event.preventDefault()
    const values = new FormData(event.currentTarget)
    void run(async () => {
      const payload = action === 'save-draft'
        ? { address, token: values.get('token'), side: values.get('side'), amount: values.get('amount') }
        : { address, hash: values.get('hash') }
      await request(undefined, { ...payload, action, chainId })
    }, success)
  }

  const rows = page?.records.filter(row => (chainId === undefined || chainId === row.chainId) &&
    (section !== 'Positions' || ['open', 'active', 'partially-closed'].includes(String(row.state))))
  const visibleTrades = transactions?.filter(row => chainId === undefined || chainId === row.chainId)
  const networkDetails = (row: DeskRow) => chains.find(item => networkIds[item.id] === row.chainId)
  return <main className="shell user-desk">
    <div className="user-desk-heading"><h1>My desk</h1>
      <div className="desk-network-filter" role="group" aria-label="Filter My desk by network">
        <Button type="button" aria-pressed={network === 'all'} disabled={busy} onClick={() => setNetwork('all')}>All</Button>
        {chains.map(item => <Button key={item.id} type="button" aria-pressed={network === item.id} disabled={busy}
          title={item.label} aria-label={item.label} onClick={() => setNetwork(item.id)}>
          <CoinIcon image={item.image} symbol={item.ticker} name={item.label} size="sm"/>
        </Button>)}
      </div>
    </div>
    <div className="user-desk-summary">
      <div><span>Wallet balance</span><strong>{formatPortfolioUsd(total.usd, total.partial)}</strong></div>
      <div><span>Open positions</span><strong>{section === 'Positions' && rows ? rows.length : '—'}</strong></div>
      <div><span>Recorded transactions</span><strong>{visibleTrades?.length ?? '—'}</strong></div>
    </div>
    <nav className="user-desk-tabs" aria-label="Desk sections">{sections.map(name =>
      <button key={name} disabled={busy} aria-pressed={name === section} onClick={() => {
        if (section !== name) setPage(undefined)
        setSection(name); setFeedback(''); setError('')
      }}>{name}</button>)}</nav>
    {feedback && <p role="status">{feedback}</p>}
    {error && <p role="alert">{error}</p>}
    <div className={section === 'Positions' ? 'user-desk-columns' : undefined}><section className="wallet-panel">
      <h2>{section === 'Positions' ? 'Open positions' : section}</h2>
      {section === 'Portfolio' && <>
        <PortfolioBalances rows={filteredPortfolio}/>
        {endpoint && network === 'all' && <div className="user-desk-actions">
          <button type="button" disabled={busy} onClick={() => void exportPortfolio()}>Export recorded history</button>
        </div>}
      </>}
      {section === 'Market data log' && (providerIssues.length ? <div className="user-desk-table"><table>
        <thead><tr><th>Time</th><th>Network</th><th>Source</th><th>Provider event</th></tr></thead>
        <tbody>{providerIssues.map(issue => <tr key={[issue.at, issue.network, issue.provider, issue.endpoint, issue.source].join(':')}>
          <td><time dateTime={issue.at}>{new Date(issue.at).toLocaleString()}</time></td>
          <td>{chains.find(item => item.id === issue.network)?.label}</td>
          <td>{issue.source ?? 'Dashboard'}</td><td>{formatFeedIssue(issue)}</td>
        </tr>)}</tbody>
      </table></div> : <p>No market data failures recorded for the selected networks.</p>)}
      {section === 'Wallets' && <ManagedWallets rows={filteredPortfolio}/>}
      {section === 'Orders' && address && <form className="user-desk-form" onSubmit={event => submit(event, 'save-draft', 'Draft saved for review.')}>
        <label>Side<select name="side"><option value="buy">Buy</option><option value="sell">Sell</option></select></label>
        <label>Token address<input name="token" required placeholder="0x…"/></label>
        <label>Amount<input name="amount" inputMode="decimal" required/></label>
        <button disabled={busy}>Save order draft</button>
      </form>}
      {section === 'Transactions' && address && <form className="user-desk-form"
        onSubmit={event => submit(event, 'record-transaction', 'Transaction verified and saved.')}>
        <label>Transaction hash<input name="hash" required placeholder="0x…"/></label>
        <button disabled={busy}>Verify and add to history</button>
      </form>}
      {ledgerSection && (page ? rows?.length ? <div className="user-desk-table"><table>
        <thead><tr><th>Network</th>{fields[ledgerSection].map(([key, title]) => <th key={key}>{title}</th>)}</tr></thead>
        <tbody>{rows.map(row => {
          const network = networkDetails(row)
          const hash = typeof row.hash === 'string' && /^0x[a-f\d]{64}$/i.test(row.hash) ? row.hash : undefined
          return <tr key={row.recordId}>
            <td>{network ? <span className="desk-network-name">
              <CoinIcon image={network.image} symbol={network.ticker} name={network.label} size="sm"/>
              {network.label}</span> : '—'}</td>
            {fields[ledgerSection].map(([key]) => <td key={key}>{key === 'hash' && network && hash
              ? <a href={network.explorer + '/tx/' + hash} target="_blank" rel="noreferrer">{hash}</a> : cell(key, row[key])}</td>)}
          </tr>
        })}</tbody>
      </table></div> : <p>No {section.toLowerCase()} recorded yet.</p> : !error && <p role="status">Loading…</p>)}
      </section>
    {section === 'Positions' && <section className="wallet-panel">
      <h2>Activity</h2>
      {visibleTrades?.length ? <ul className="desk-personal-activity">{visibleTrades.slice(0, 12).map(row => {
        const network = networkDetails(row)
        return <li key={row.recordId}>{network && <CoinIcon image={network.image} name={network.label} symbol={network.ticker} size="sm"/>}
          <span>{network?.label ?? 'Network'} · {row.state ?? 'Recorded'}</span>
          {network && typeof row.hash === 'string' && /^0x[a-f\d]{64}$/i.test(row.hash) &&
            <a href={network.explorer + '/tx/' + row.hash} target="_blank" rel="noreferrer">View transaction ↗</a>}
        </li>
      })}</ul> : <p>{visibleTrades ? 'No activity on the selected networks.' : 'Activity unavailable.'}</p>}
    </section>}
    </div>
  </main>
}
