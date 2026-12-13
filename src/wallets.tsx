import { useState } from 'react'
import { BaseError, createWalletClient, custom, formatEther, isAddress, parseEther, publicActions, type Address } from 'viem'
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

export function Wallets({ signOut }: { signOut: () => void }) {
  const [network, setNetwork] = useState(networks[0])
  const [address, setAddress] = useState<Address>()
  const [balance, setBalance] = useState<bigint>()
  const [destination, setDestination] = useState('')
  const [amount, setAmount] = useState('')
  const [review, setReview] = useState<Transfer>()
  const [status, setStatus] = useState('')
  const [busy, setBusy] = useState(false)
  const [history, setHistory] = useState<{ hash: string; network: string }[]>([])
  const [tab, setTab] = useState<'transfer' | 'history'>('transfer')

  async function run(action: () => Promise<void>) {
    setBusy(true)
    setStatus('')
    try {
      await action()
    } catch (error) {
      setStatus(error instanceof BaseError ? error.shortMessage : error instanceof Error ? error.message : 'Wallet request failed.')
    } finally {
      setBusy(false)
    }
  }

  async function connect() {
    const client = wallet()
    const [account] = await client.requestAddresses()
    if (!account) throw new Error('Select an account in your wallet.')
    if (await client.getChainId() !== network.id) await client.switchChain({ id: network.id })
    const value = await client.getBalance({ address: account })
    if (await client.getChainId() !== network.id) throw new Error('The wallet network changed. Connect again.')
    setAddress(account)
    setBalance(value)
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
    setHistory(previous => [{ hash, network: network.name }, ...previous])
    setAmount('')
    setBalance(undefined)
    setReview(undefined)
    setStatus('Submitted to your wallet network. Check your wallet for confirmation.')
  }

  return <main className="shell wallet-page">
    <header className="wallet-nav">
      <a href="/">← Trading desk</a><button type="button" onClick={signOut}>Sign out</button>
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
        {address && <button type="button" disabled={busy} onClick={() => void run(async () => { await navigator.clipboard.writeText(address); setStatus('Address copied.') })}>Copy address</button>}
      </section>
      <section className="wallet-panel" aria-label={tab === 'history' ? 'Transfer history' : 'Wallet transfer'}>
        {tab === 'history' ? <>
          <h2>Transfers this session</h2>
          {history.length ? <ul>{history.map(item => <li key={item.hash}>{item.network} · Submitted<br/><code>{item.hash}</code></li>)}</ul> : <p>No transfers submitted.</p>}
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
