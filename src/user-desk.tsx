import { AccountMenu } from './account'
import { fetchAuthSession } from 'aws-amplify/auth'
import { useEffect, useState, type FormEvent } from 'react'
import { createWalletClient, custom } from 'viem'
import { chains } from './markets'
import { NotificationMenu } from './notifications'
import './wallets.css'
import './user-desk.css'

const endpoint = import.meta.env.VITE_DESK_TENANT_URL
const networks = [
  { id: 1, label: 'Ethereum', market: 'eth' },
  { id: 4663, label: 'Robinhood', market: 'robinhood' },
  { id: 99901, label: 'Elysium', market: 'elysium' },
]
const sections = ['Wallets', 'Risk', 'Positions', 'Orders', 'Transactions', 'Portfolio'] as const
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
  Risk: [['sizeBps', 'Size (bps)'], ['liquidityUsd', 'Liquidity floor (USD)'], ['takeProfitBps', 'Take profit (bps)'], ['paused', 'Entry paused']],
  Portfolio: [['recordedAt', 'Recorded'], ['totalUsd', 'Value (USD)']],
  Positions: [['token', 'Asset'], ['quantity', 'Quantity'], ['state', 'Status'], ['updatedAt', 'Updated']],
  Orders: [['side', 'Side'], ['token', 'Asset'], ['amount', 'Amount'], ['state', 'Status']],
  Transactions: [['hash', 'Transaction'], ['to', 'Recipient'], ['valueWei', 'Value (wei)'], ['state', 'Status']],
}

function cell(field: string, value: unknown) {
  if (typeof value === 'boolean') return value ? 'Yes' : 'No'
  if (typeof value !== 'string' && typeof value !== 'number') return '—'
  if (field === 'state' && value === 'inactive') return 'Ready for delegation'
  if (field === 'kind') return value === 'delegation-signer' ? 'KMS delegation signer' : 'Verified owner wallet'
  if (field.endsWith('At') && typeof value === 'string') return new Date(value).toLocaleString()
  return value
}

export async function initializeDeskSigners() {
  if (!endpoint) return
  const result = await request<{ signers: { state: string }[] }>(undefined, { action: 'initialize-signers' })
  if (result.signers.some(signer => signer.state === 'retry')) {
    await request(undefined, { action: 'initialize-signers' })
  }
}

export function UserDesk({ signOut, operator }: { signOut: () => void; operator: boolean }) {
  const [section, setSection] = useState<Section>('Wallets')
  const [page, setPage] = useState<Page>()
  const [wallets, setWallets] = useState<DeskRow[]>([])
  const [revision, setRevision] = useState(0)
  const [cursor, setCursor] = useState<string>()
  const [error, setError] = useState('')
  const [feedback, setFeedback] = useState('')
  const [busy, setBusy] = useState(false)
  const [network, setNetwork] = useState(networks[0])
  const [selectedAddress, setSelectedAddress] = useState('')
  const chainWallets = wallets.filter(row => row.kind === 'connected-owner' && row.chainId === network.id)
  const address = chainWallets.find(row => row.address === selectedAddress)?.address ?? chainWallets[0]?.address

  useEffect(() => {
    const abort = new AbortController()
    const query = new URLSearchParams({ section: section.toLowerCase() })
    if (cursor) query.set('cursor', cursor)
    setPage(undefined)
    setError('')
    request<Page>(query, undefined, abort.signal).then(result => {
      if (!abort.signal.aborted) setPage(result)
    }).catch(failure => { if (!abort.signal.aborted) setError(failure.message) })
    return () => abort.abort()
  }, [section, cursor, revision])

  useEffect(() => {
    const abort = new AbortController()
    async function load() {
      let next: string | undefined
      const records: DeskRow[] = []
      do {
        const query = new URLSearchParams({ section: 'wallets' })
        if (next) query.set('cursor', next)
        const result = await request<Page>(query, undefined, abort.signal)
        records.push(...result.records)
        next = result.cursor
      } while (next && !abort.signal.aborted)
      if (!abort.signal.aborted) setWallets(records)
    }
    void load().catch(() => { if (!abort.signal.aborted) setWallets([]) })
    return () => abort.abort()
  }, [revision])

  async function run(action: () => Promise<void>, success: string) {
    setBusy(true); setError(''); setFeedback('')
    try { await action(); setFeedback(success); setCursor(undefined); setRevision(value => value + 1) }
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
    const browser = (window as Window & { ethereum?: Parameters<typeof custom>[0] }).ethereum
    if (!browser) throw new Error('Open your wallet extension to verify an owner address.')
    const client = createWalletClient({ transport: custom(browser, { retryCount: 0 }) })
    const [account] = await client.requestAddresses()
    if (!account) throw new Error('Choose a wallet account.')
    const info = { chainId: network.id, address: account }
    const challenge = await request<{ nonce: string; message: string }>(undefined, { ...info, action: 'wallet-challenge' })
    const signature = await client.signMessage({ account, message: challenge.message })
    await request(undefined, { ...info, action: 'verify-wallet', nonce: challenge.nonce, signature })
    setSelectedAddress(account)
  }

  function submit(event: FormEvent<HTMLFormElement>, action: string, success: string) {
    event.preventDefault()
    const values = new FormData(event.currentTarget)
    void run(async () => {
      let payload: object
      switch (action) {
        case 'save-risk':
          payload = { sizeBps: Number(values.get('size')), liquidityUsd: Number(values.get('liquidity')),
            takeProfitBps: Number(values.get('target')), paused: values.has('paused') }
          break
        case 'save-draft':
          payload = { address, token: values.get('token'), side: values.get('side'), amount: values.get('amount') }
          break
        default:
          payload = { address, hash: values.get('hash') }
      }
      await request(undefined, { ...payload, action, chainId: network.id })
    }, success)
  }

  const risk = page?.records.find(row => row.chainId === network.id)
  return <main className="shell wallet-page user-desk">
    <header className="wallet-nav">
      {operator && <a href="/">Operator desk</a>}
      <a href="?page=wallets">Wallet transfers</a><NotificationMenu/><AccountMenu authenticated onAuth={signOut}/>
    </header>
    <div className="wallet-title"><h1>My desk</h1>
      <label>Network <select value={network.id} disabled={busy} onChange={event => {
        const next = networks.find(item => item.id === Number(event.target.value))
        if (next) setNetwork(next)
      }}>{networks.map(item => <option value={item.id} key={item.id}>{item.label}</option>)}</select></label>
    </div>
    <nav className="user-desk-tabs" aria-label="Desk sections">{sections.map(name =>
      <button key={name} disabled={busy} aria-pressed={name === section} onClick={() => {
        if (section !== name) setPage(undefined)
        setSection(name); setCursor(undefined); setFeedback('')
      }}>{name}</button>)}</nav>
    {feedback && <p role="status">{feedback}</p>}
    {error && <p role="alert">{error}</p>}
    <section className="wallet-panel">
      <h2>{section}</h2>
      {section === 'Portfolio' && <div className="user-desk-actions">
        <button type="button" disabled={busy} onClick={() => void run(async () => {
          const { state } = await request<{ state: string }>(undefined, { action: 'capture-portfolio' })
          if (state !== 'recorded') throw new Error('No wallets are available for portfolio valuation.')
        }, 'Today’s portfolio snapshot is ready.')}>Record today’s value</button>
        <button type="button" disabled={busy} onClick={() => void exportPortfolio()}>Export portfolio value</button>
      </div>}
      {section === 'Wallets' && <div className="user-desk-actions">
        <button disabled={busy || !endpoint} onClick={() => void run(linkWallet, 'Wallet ownership verified.')}>Verify wallet ownership</button>
        <small>Delegation signers are prepared automatically. Your wallet retains control of your funds.</small>
      </div>}
      {(section === 'Orders' || section === 'Transactions') && <label>Verified wallet <select value={String(address ?? '')}
        disabled={busy || !address} onChange={event => setSelectedAddress(event.target.value)}>
        {!address && <option value="">Verify a wallet on this network first</option>}
        {chainWallets.map(row => <option key={row.recordId} value={String(row.address)}>{row.address}</option>)}
      </select></label>}
      {section === 'Risk' && page && <form key={network.id + ':' + (risk?.updatedAt ?? '')} className="user-desk-form"
        onSubmit={event => submit(event, 'save-risk', 'Personal risk settings saved.')}>
        <label>Size (bps)<input name="size" type="number" min="1" max="10000" defaultValue={String(risk?.sizeBps ?? 100)} required/></label>
        <label>Liquidity floor (USD)<input name="liquidity" type="number" min="0" max="1000000000" defaultValue={String(risk?.liquidityUsd ?? 20000)} required/></label>
        <label>Take profit (bps)<input name="target" type="number" min="1" max="100000" defaultValue={String(risk?.takeProfitBps ?? 1500)} required/></label>
        <label className="user-desk-check"><input name="paused" type="checkbox" defaultChecked={risk?.paused !== false}/> Pause new entries</label>
        <button disabled={busy}>Save settings</button>
      </form>}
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
      {page ? page.records.length ? <div className="user-desk-table"><table>
        <thead><tr><th>Network</th>{fields[section].map(([key, title]) => <th key={key}>{title}</th>)}</tr></thead>
        <tbody>{page.records.map(row => <tr key={row.recordId}>
          <td>{networks.find(item => item.id === row.chainId)?.label ?? '—'}</td>
          {fields[section].map(([key]) => <td key={key}>{key === 'hash' && row.hash
            ? <a href={chains.find(chain => chain.id === networks.find(item => item.id === row.chainId)?.market)?.explorer + '/tx/' + row.hash}
              target="_blank" rel="noreferrer">{row.hash}</a> : cell(key, row[key])}</td>)}
        </tr>)}</tbody>
      </table></div> : <p>No {section.toLowerCase()} recorded yet.</p> : !error && <p role="status">Loading…</p>}
      {section === 'Positions' && <small>Positions appear when an execution service records them for your account.</small>}
      {page?.cursor && <button onClick={() => setCursor(page.cursor)}>Next page</button>}
      {cursor && <button onClick={() => setCursor(undefined)}>First page</button>}
    </section>
  </main>
}
