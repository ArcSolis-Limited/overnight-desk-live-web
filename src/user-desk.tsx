import { fetchAuthSession } from 'aws-amplify/auth'
import { useEffect, useState, type FormEvent } from 'react'
import { createWalletClient, custom } from 'viem'
import { chains } from './markets'
import { CoinIcon } from './terminal-controls'
import { Button } from './ui'
import type { WalletAddresses } from './desk-balances'
import './wallets.css'
import './user-desk.css'

const endpoint = import.meta.env.VITE_DESK_TENANT_URL
const networks = [
  { id: 1, label: 'Ethereum', market: 'eth' },
  { id: 4663, label: 'Robinhood', market: 'robinhood' },
  { id: 99901, label: 'Elysium', market: 'elysium' },
]
const sections = ['Positions', 'Orders', 'Transactions', 'Wallets', 'Portfolio'] as const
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

const fields: Record<Section, [string, string][]> = {
  Wallets: [['kind', 'Type'], ['address', 'Owner address'], ['signerAddress', 'Signer address'], ['state', 'Status']],
  Portfolio: [['recordedAt', 'Recorded'], ['totalUsd', 'Value (USD)']],
  Positions: [['token', 'Asset'], ['quantity', 'Quantity'], ['state', 'Status'], ['updatedAt', 'Updated']],
  Orders: [['side', 'Side'], ['token', 'Asset'], ['amount', 'Amount'], ['state', 'Status']],
  Transactions: [['hash', 'Transaction'], ['to', 'Recipient'], ['valueWei', 'Value (wei)'], ['state', 'Status']],
}

function cell(field: string, value: unknown) {
  if (typeof value === 'boolean') return value ? 'Yes' : 'No'
  if (typeof value !== 'string' && typeof value !== 'number') return '—'
  if (field === 'state' && value === 'inactive') return 'Ready for delegation'
  if (field === 'kind') return value === 'delegation-signer' ? 'Delegation signer' : value === 'managed-wallet' ? 'Managed wallet' : 'Verified owner wallet'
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
    const network = networks.find(item => item.id === row.chainId)
    if (network && row.kind === 'managed-wallet' && row.state === 'ready' && typeof row.address === 'string') {
      addresses[network.market as keyof WalletAddresses] = row.address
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

export function UserDesk() {
  const [section, setSection] = useState<Section>('Positions')
  const [page, setPage] = useState<Page>()
  const [wallets, setWallets] = useState<DeskRow[]>([])
  const [revision, setRevision] = useState(0)
  const [transactions, setTransactions] = useState<DeskRow[]>()
  const [error, setError] = useState('')
  const [feedback, setFeedback] = useState('')
  const [busy, setBusy] = useState(false)
  const [network, setNetwork] = useState<(typeof chains)[number]['id'] | 'all'>('all')
  const [selectedAddress, setSelectedAddress] = useState('')
  const selectedNetwork = networks.find(item => item.market === network)
  const chainWallets = wallets.filter(row => row.kind === 'connected-owner' && row.chainId === selectedNetwork?.id)
  const address = chainWallets.find(row => row.address === selectedAddress)?.address ?? chainWallets[0]?.address

  useEffect(() => {
    const abort = new AbortController()
    setPage(undefined)
    setError('')
    loadSection(section.toLowerCase(), abort.signal).then(records => {
      if (!abort.signal.aborted) setPage({ records })
    }).catch(failure => { if (!abort.signal.aborted) setError(failure.message) })
    return () => abort.abort()
  }, [section, revision])

  useEffect(() => {
    const abort = new AbortController()
    void loadSection('wallets', abort.signal).then(records => {
      if (!abort.signal.aborted) setWallets(records)
    }).catch(() => { if (!abort.signal.aborted) setWallets([]) })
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

  async function linkWallet() {
    if (!selectedNetwork) throw new Error('Choose a supported network first.')
    const browser = (window as Window & { ethereum?: Parameters<typeof custom>[0] }).ethereum
    if (!browser) throw new Error('Open your wallet extension to verify an owner address.')
    const client = createWalletClient({ transport: custom(browser, { retryCount: 0 }) })
    const [account] = await client.requestAddresses()
    if (!account) throw new Error('Choose a wallet account.')
    const info = { chainId: selectedNetwork?.id, address: account }
    const challenge = await request<{ nonce: string; message: string }>(undefined, { ...info, action: 'wallet-challenge' })
    const signature = await client.signMessage({ account, message: challenge.message })
    await request(undefined, { ...info, action: 'verify-wallet', nonce: challenge.nonce, signature })
    setSelectedAddress(account)
  }

  function submit(event: FormEvent<HTMLFormElement>, action: string, success: string) {
    event.preventDefault()
    const values = new FormData(event.currentTarget)
    void run(async () => {
      const payload = action === 'save-draft'
        ? { address, token: values.get('token'), side: values.get('side'), amount: values.get('amount') }
        : { address, hash: values.get('hash') }
      await request(undefined, { ...payload, action, chainId: selectedNetwork?.id })
    }, success)
  }

  const rows = page?.records.filter(row => (network === 'all' || selectedNetwork?.id === row.chainId) &&
    (section !== 'Positions' || ['open', 'active', 'partially-closed'].includes(String(row.state))))
  const visibleWallets = wallets.filter(row => network === 'all' || row.chainId === selectedNetwork?.id)
  const visibleTrades = transactions?.filter(row => network === 'all' || row.chainId === selectedNetwork?.id)
  const networkDetails = (row: DeskRow) => chains.find(item => item.id === networks.find(net => net.id === row.chainId)?.market)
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
      <div><span>Wallets</span><strong>{visibleWallets.filter(row => Boolean(row.address)).length}</strong></div>
      <div><span>Open positions</span><strong>{section === 'Positions' && rows ? rows.length : '—'}</strong></div>
      <div><span>Recorded transactions</span><strong>{visibleTrades?.length ?? '—'}</strong></div>
    </div>
    <nav className="user-desk-tabs" aria-label="Desk sections">{sections.map(name =>
      <button key={name} disabled={busy} aria-pressed={name === section} onClick={() => {
        if (section !== name) setPage(undefined)
        setSection(name); setFeedback('')
      }}>{name}</button>)}</nav>
    {feedback && <p role="status">{feedback}</p>}
    {error && <p role="alert">{error}</p>}
    <div className={section === 'Positions' ? 'user-desk-columns' : undefined}><section className="wallet-panel">
      <h2>{section === 'Positions' ? 'Open positions' : section}</h2>
      {section === 'Portfolio' && network === 'all' && <div className="user-desk-actions">
        <button type="button" disabled={busy} onClick={() => void run(async () => {
          const { state } = await request<{ state: string }>(undefined, { action: 'capture-portfolio' })
          if (state !== 'recorded') throw new Error('No wallets are available for portfolio valuation.')
        }, 'Today’s portfolio snapshot is ready.')}>Record today’s value</button>
        <button type="button" disabled={busy} onClick={() => void exportPortfolio()}>Export portfolio value</button>
      </div>}
      {section === 'Wallets' && <div className="user-desk-actions">
        <button disabled={busy || !endpoint || !selectedNetwork} onClick={() => void run(linkWallet, 'Wallet ownership verified.')}>Verify wallet ownership</button>
      </div>}
      {selectedNetwork && (section === 'Orders' || section === 'Transactions') && <label>Verified wallet <select value={String(address ?? '')}
        disabled={busy || !address} onChange={event => setSelectedAddress(event.target.value)}>
        {!address && <option value="">Verify a wallet on this network first</option>}
        {chainWallets.map(row => <option key={row.recordId} value={String(row.address)}>{row.address}</option>)}
      </select></label>}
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
      {page ? rows?.length ? <div className="user-desk-table"><table>
        <thead><tr><th>Network</th>{fields[section].map(([key, title]) => <th key={key}>{title}</th>)}</tr></thead>
        <tbody>{rows.map(row => {
          const network = networkDetails(row)
          const hash = typeof row.hash === 'string' && /^0x[a-f\d]{64}$/i.test(row.hash) ? row.hash : undefined
          return <tr key={row.recordId}>
            <td>{network ? <span className="desk-network-name">
              <CoinIcon image={network.image} symbol={network.ticker} name={network.label} size="sm"/>
              {network.label}</span> : '—'}</td>
            {fields[section].map(([key]) => <td key={key}>{key === 'hash' && network && hash
              ? <a href={network.explorer + '/tx/' + hash} target="_blank" rel="noreferrer">{hash}</a> : cell(key, row[key])}</td>)}
          </tr>
        })}</tbody>
      </table></div> : <p>No {section.toLowerCase()} recorded yet.</p> : !error && <p role="status">Loading…</p>}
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
