import { CoinIcon } from './terminal-controls'
import { formatPortfolioUsd, type PortfolioRow } from './desk-balances'

const amount = new Intl.NumberFormat('en-US', { maximumFractionDigits: 8 })

function assetBalance(balance: string | undefined) {
  if (balance === undefined) return '—'
  const value = Number(balance)
  if (value > 0 && value < 0.00000001) return '<0.00000001'
  return amount.format(value)
}

export function PortfolioBalances({ rows }: { rows: PortfolioRow[] }) {
  return <>
    <table className="portfolio-balances">
      <thead><tr><th scope="col">Network</th><th scope="col">ETH</th><th scope="col">USDT</th><th scope="col">USD value</th></tr></thead>
      <tbody>{rows.map(({ chain, balance, usd, partial }) => <tr key={chain.id}>
        <th scope="row"><span className="desk-network-name"><CoinIcon image={chain.image} symbol={chain.ticker} name={chain.label} size="sm"/>{chain.label}</span></th>
        <td title={balance?.eth}>{assetBalance(balance?.eth)}</td><td title={balance?.usdt}>{assetBalance(balance?.usdt)}</td><td>{formatPortfolioUsd(usd, partial)}</td>
      </tr>)}</tbody>
    </table>
    <p className="tool-note">USD values include native assets and tracked USDT. Approximate totals may exclude unavailable balances or prices.</p>
  </>
}

export function ManagedWallets({ rows }: { rows: PortfolioRow[] }) {
  const wallets = rows.flatMap(({ chain, addresses }) => addresses.map(address => ({ chain, address })))
  return wallets.length ? <ul className="managed-wallets">{wallets.map(({ chain, address }) =>
    <li key={chain.id + ':' + address}>
      <span className="desk-network-name"><CoinIcon image={chain.image} symbol={chain.ticker} name={chain.label} size="sm"/>{chain.label}</span>
      <a href={chain.explorer + '/address/' + address} target="_blank" rel="noreferrer">{address}</a>
    </li>
  )}</ul> : <p className="tool-note">No managed wallet addresses available.</p>
}
