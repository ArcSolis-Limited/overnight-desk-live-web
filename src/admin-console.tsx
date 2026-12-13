import { fetchAuthSession } from 'aws-amplify/auth'
import { useEffect, useState, type FormEvent } from 'react'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from './coss/table'
import './admin-console.css'

type Account = { id: string; email?: string; enabled: boolean; status: string; createdAt: string }
type Page = { users: Account[]; cursor?: string }
const endpoint = import.meta.env.VITE_DESK_ADMIN_URL

async function request<T>(cursor?: string, action?: object): Promise<T> {
  if (!endpoint) throw new Error('The administration API is not configured.')
  const token = (await fetchAuthSession()).tokens?.accessToken
  if (!token) throw new Error('Sign in again to continue.')
  const url = new URL('/accounts', endpoint)
  if (cursor) url.searchParams.set('cursor', cursor)
  const response = await fetch(url, {
    method: action ? 'POST' : 'GET',
    headers: { Authorization: 'Bearer ' + token.toString(), 'Content-Type': 'application/json' },
    body: action ? JSON.stringify(action) : undefined,
  })
  if (response.status === 403) throw new Error('This account does not have administrator access.')
  const body = await response.json()
  if (!response.ok) throw new Error(body.error ?? 'Administration request failed.')
  return body
}

export function AdminConsole({ close }: { close: () => void }) {
  const [page, setPage] = useState<Page>()
  const [light, setLight] = useState(() => document.documentElement.dataset.theme === 'light')
  const [email, setEmail] = useState('')
  const [filter, setFilter] = useState('')
  const [feedback, setFeedback] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  async function load(cursor?: string) {
    setBusy(true)
    setError('')
    try { setPage(await request<Page>(cursor)) }
    catch (failure) { setError(failure instanceof Error ? failure.message : 'Unable to load accounts.') }
    finally { setBusy(false) }
  }
  useEffect(() => { void load() }, [])

  async function mutate(action: object, success: string) {
    setBusy(true)
    setFeedback('')
    setError('')
    try {
      await request(undefined, action)
      setFeedback(success)
      await load()
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Unable to update the account.')
    } finally { setBusy(false) }
  }

  function invite(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    void mutate({ action: 'invite', email: email.trim() }, 'Invitation requested for ' + email.trim() + '.')
  }

  const users = page?.users ?? []
  const shown = users.filter(user => (user.email ?? user.id).toLowerCase().includes(filter.toLowerCase()))
  return <main className="desk-admin" data-admin-theme={light ? 'light' : 'dark'}>
    <aside>
      <strong>Overnight Desk</strong>
      <nav aria-label="Administration">
        <a href="#accounts">Accounts</a><a href="#wallets">Wallets & activity</a>
      </nav>
      <button onClick={close}>← Trading desk</button>
    </aside>
    <div className="admin-content">
      <header><div><small>Overnight Desk / Administration</small><h1>Admin console</h1></div>
        <button onClick={() => setLight(!light)}>{light ? 'Dark mode' : 'Light mode'}</button></header>
      {error && <p role="alert" className="admin-alert">{error}</p>}
      {feedback && <p role="status">{feedback}</p>}
      <section id="accounts">
        <div className="admin-metrics">
          {[['Accounts on this page', users.length], ['Enabled', users.filter(u => u.enabled).length], ['Pending setup', users.filter(u => u.status === 'FORCE_CHANGE_PASSWORD' || u.status === 'UNCONFIRMED').length]].map(([label, value]) =>
            <div key={label}><small>{label}</small><strong>{page ? value : '—'}</strong></div>)}
        </div>
        <div className="admin-panel">
          <div className="admin-toolbar"><h2>Accounts</h2>
            <input aria-label="Filter this page" placeholder="Filter this page…" value={filter} onChange={e => setFilter(e.target.value)}/>
            <button disabled={busy} onClick={() => void load()}>Refresh</button>
          </div>
          <Table>
            <TableHeader><TableRow>{['Email', 'Sign-in status', 'Access', 'Created', 'Action'].map(label => <TableHead key={label}>{label}</TableHead>)}</TableRow></TableHeader>
            <TableBody>{shown.map(user => <TableRow key={user.id}>
              <TableCell>{user.email ?? user.id}</TableCell>
              <TableCell>{user.status === 'FORCE_CHANGE_PASSWORD' ? 'Invited' : user.status.toLowerCase().replaceAll('_', ' ')}</TableCell>
              <TableCell><span className="admin-badge" data-enabled={user.enabled}>{user.enabled ? 'Enabled' : 'Disabled'}</span></TableCell>
              <TableCell>{new Date(user.createdAt).toLocaleDateString()}</TableCell>
              <TableCell><button disabled={busy} onClick={() => {
                if (user.enabled && !window.confirm('Disable this account’s sign-in?')) return
                void mutate({ action: user.enabled ? 'disable' : 'enable', id: user.id }, 'Account updated.')
              }}>{user.enabled ? 'Disable' : 'Enable'}</button></TableCell>
            </TableRow>)}
            {!shown.length && <TableRow><TableCell colSpan={5}>{busy ? 'Loading accounts…' : page ? 'No matching accounts.' : 'No account data available.'}</TableCell></TableRow>}</TableBody>
          </Table>
          <div className="admin-toolbar">
            <button disabled={busy || !page?.cursor} onClick={() => void load(page?.cursor)}>Next page →</button>
            <button disabled={busy} onClick={() => void load()}>First page</button>
          </div>
        </div>
        <form className="admin-toolbar admin-panel" onSubmit={invite}>
          <h2>Invite an account</h2>
          <input aria-label="Invite email" type="email" value={email} onChange={e => setEmail(e.target.value)} placeholder="name@example.com" required/>
          <button disabled={busy || !page || !email.trim()}>Send invitation</button>
        </form>
      </section>
      <section className="admin-panel admin-wallets" id="wallets"><h2>Wallets & activity</h2>
        <p>Per-account wallet generation, balances, and fills are unavailable. The trading worker uses a shared execution wallet.</p>
      </section>
    </div>
  </main>
}
