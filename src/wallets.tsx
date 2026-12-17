import { AccountMenu } from './account'
import { NotificationMenu, useNotifications } from './notifications'
import { chains } from './markets'
import { useEffect, useRef, useState } from 'react'
import { BaseError, createWalletClient, custom, formatEther, isAddress, parseEther, publicActions, TransactionReceiptNotFoundError, UserRejectedRequestError, type Address, type Hash } from 'viem'
import './wallets.css'

const networks = [
  { id: 1, name: 'Ethereum', currency: 'ETH' },
  { id: 4663, name: 'Robinhood', currency: 'ETH' },
  { id: 99901, name: 'Elysium', currency: 'HYPE' },
]
type Provider = Parameters<typeof custom>[0]
type Transfer = { chain: number; from: Address; to: Address; value: bigint }

function wallet() {
  const provider = (window as Window & { ethereum?: Provider }).ethereum
  if (!provider) throw new Error('Open this page in a browser with an Ethereum wallet.')
  return createWalletClient({ transport: custom(provider, { retryCount: 0 }) }).extend(publicActions)
}

export function Wallets({ signOut, operator }: { signOut: () => void; operator: boolean }) {
  const { notify } = useNotifications()
  const lifetime = useRef<AbortController>()
  useEffect(() => {
    const controller = new AbortController()
    lifetime.current = controller
    return () => controller.abort()
  }, [])
  const [network, setNetwork] = useState(networks[0])
  const [address, setAddress] = useState<Address>()
  const [balance, setBalance] = useState<bigint>()
  const [destination, setDestination] = useState('')
  const [amount, setAmount] = useState('')
  const [review, setReview] = useState<Transfer>()
  const [status, setStatus] = useState('')
  const [busy, setBusy] = useState(false)
  const [history, setHistory] = useState<{ hash: Hash; network: string; state: string }[]>([])
  const [tab, setTab] = useState<'transfer' | 'history'>('transfer')

  async function run(action: () => Promise<void>) {
    setBusy(true)
    setStatus('')
    try {
      await action()
    } catch (error) {
      const declined = error instanceof BaseError && error.walk(cause => cause instanceof UserRejectedRequestError) instanceof UserRejectedRequestError
      const message = declined ? 'Wallet request declined.' :
        error instanceof BaseError ? error.shortMessage : error instanceof Error ? error.message : 'Wallet request failed.'
      setStatus(message)
      notify('wallet', message, { kind: declined ? 'info' : 'error' })
      if (declined) setReview(undefined)
    } finally {
      setBusy(false)
    }
  }

  async function connect() {
    const client = wallet()
    const [account] = await client.requestAddresses()
    if (!account) throw new Error('Select an account in your wallet.')
    const changedNetwork = await client.getChainId() !== network.id
    if (changedNetwork) await client.switchChain({ id: network.id })
    const value = await client.getBalance({ address: account })
    if (await client.getChainId() !== network.id) throw new Error('The wallet network changed. Connect again.')
    setAddress(account)
    setBalance(value)
    notify('wallet', changedNetwork ? 'Wallet switched to ' + network.name :
      address ? 'Wallet balance refreshed' : 'Wallet connected to ' + network.name, { kind: 'success' })
  }

  function prepare() {
    if (!address || !isAddress(destination)) throw new Error('Enter a valid recipient address.')
    if (!/^\d+(\.\d{1,18})?$/.test(amount)) throw new Error('Enter an amount with up to 18 decimal places.')
    const value = parseEther(amount)
    if (value <= 0n || balance === undefined || value >= balance) throw new Error('Enter a positive amount and leave enough balance for gas.')
    if (/^0x0{40}$/i.test(destination) || destination.toLowerCase() === address.toLowerCase()) throw new Error('Enter a different, nonzero recipient.')
    setReview({ chain: network.id, from: address, to: destination, value })
  }

  async function send(transfer: Transfer) {
    const signal = lifetime.current?.signal
    const client = wallet()
    const [account] = await client.getAddresses()
    if (account?.toLowerCase() !== transfer.from.toLowerCase() || await client.getChainId() !== transfer.chain) {
      setReview(undefined)
      throw new Error('The wallet account or network changed. Connect again before sending.')
    }
    const hash = await client.request({ method: 'eth_sendTransaction', params: [{
      chainId: `0x${transfer.chain.toString(16)}`, from: transfer.from, to: transfer.to,
      value: `0x${transfer.value.toString(16)}`,
    }] })
    if (signal?.aborted) return
    setHistory(previous => [{ hash, network: network.name, state: 'Submitted' }, ...previous])
    setAmount('')
    setBalance(undefined)
    setReview(undefined)
    setStatus('Transfer submitted. Follow its status in transfer history.')
    const explorer = chains.find(chain => chain.label === network.name)?.explorer
    const action = explorer ? { label: 'View transaction', onClick: () =>
      window.open(explorer + '/tx/' + hash, '_blank', 'noopener,noreferrer') } : undefined
    notify('wallet', 'Transfer submitted', { id: hash, kind: 'loading', persistent: true,
      description: 'Waiting for confirmation on ' + network.name + '.', action })

    async function track() {
      const deadline = Date.now() + 180_000
      let receipt
      while (!signal?.aborted && Date.now() < deadline) {
        try {
          if (await client.getChainId() !== transfer.chain) break
          const result = await client.getTransactionReceipt({ hash })
          if (await client.getChainId() !== transfer.chain) break
          receipt = result
          break
        } catch (error) {
          if (!(error instanceof TransactionReceiptNotFoundError)) break
        }
        await new Promise(resolve => setTimeout(resolve, 4_000))
      }
      if (signal?.aborted) return
      const state = receipt?.status === 'success' ? 'Confirmed' : receipt ? 'Reverted' : 'Unconfirmed'
      const message = state === 'Confirmed' ? 'Transfer confirmed' :
        state === 'Reverted' ? 'Transfer reverted' : 'Transfer confirmation unavailable'
      setHistory(previous => previous.map(item => item.hash === hash ? { ...item, state } : item))
      notify('wallet', message, { id: hash, description: state === 'Unconfirmed'
        ? 'Check the transaction in your wallet or the block explorer.' : network.name + ' · ' + hash,
        kind: state === 'Confirmed' ? 'success' : state === 'Reverted' ? 'error' : 'info',
        persistent: state === 'Reverted', history: true, action })
    }
    void track()
  }

  return <main className="shell wallet-page">
    <header className="wallet-nav">
      <a href={operator ? "/" : "?page=desk"}>← {operator ? "Trading desk" : "My desk"}</a><NotificationMenu/><AccountMenu authenticated onAuth={signOut}/>
    </header>
    <div className="wallet-title"><h1>Wallets</h1><button type="button" onClick={() => setTab(tab === 'history' ? 'transfer' : 'history')}>{tab === 'history' ? 'Transfer' : 'History'}</button></div>
    <div className="wallet-grid">
      <section className="wallet-panel" aria-label="Wallet accounts">
        <h2>Accounts</h2>
        <div className="wallet-networks" aria-label="Network">
          {networks.map(item => <button key={item.id} type="button" aria-pressed={network.id === item.id} disabled={busy} onClick={() => {
            if (network.id === item.id) return
            setNetwork(item); setAddress(undefined); setBalance(undefined); setReview(undefined); setStatus('')
          }}>{item.name}</button>)}
        </div>
        <div className="wallet-account">
          <div><small>Connected account</small><div>{address ?? 'Connect your wallet'}</div></div>
          <div><small>Native balance</small><div>{balance === undefined ? '—' : `${formatEther(balance)} ${network.currency}`}</div></div>
        </div>
        <button className="wallet-primary" type="button" disabled={busy} onClick={() => void run(connect)}>{address ? 'Refresh account' : 'Connect wallet'}</button>
        {address && <button type="button" disabled={busy} onClick={() => void run(async () => { await navigator.clipboard.writeText(address); setStatus('Address copied.'); notify('wallet', 'Address copied', { kind: 'success' }) })}>Copy address</button>}
      </section>
      <section className="wallet-panel" aria-label={tab === 'history' ? 'Transfer history' : 'Wallet transfer'}>
        {tab === 'history' ? <>
          <h2>Transfers this session</h2>
          {history.length ? <ul>{history.map(item => <li key={item.hash}>{item.network} · {item.state}<br/><code>{item.hash}</code></li>)}</ul> : <p>No transfers submitted.</p>}
        </> : <>
          <h2>Send {network.currency}</h2>
          <form onSubmit={event => { event.preventDefault(); void run(async () => prepare()) }}>
            <label>Source <output>{address ?? 'Connect an account first'}</output></label>
            <label>Destination <input value={destination} onChange={event => setDestination(event.target.value.trim())} placeholder="0x…" required disabled={busy || Boolean(review)} /></label>
            <label>Amount <input value={amount} inputMode="decimal" onChange={event => setAmount(event.target.value)} placeholder="0.00" required disabled={busy || Boolean(review)} /></label>
            {review ? <div className="wallet-review">
              <h3>Confirm transfer on {network.name}</h3>
              <p>{formatEther(review.value)} {network.currency} to <code>{review.to}</code></p>
              <p>Your wallet will show the network fee before signing.</p>
              <button type="button" disabled={busy} onClick={() => setReview(undefined)}>Cancel</button>
              <button className="wallet-primary" type="button" disabled={busy} onClick={() => void run(() => send(review))}>Open wallet to sign</button>
            </div> : <button className="wallet-primary" type="submit" disabled={busy || !address || balance === undefined}>Review transfer</button>}
          </form>
        </>}
      </section>
    </div>
    <p role="status">{busy ? 'Waiting for wallet…' : status}</p>
  </main>
}
