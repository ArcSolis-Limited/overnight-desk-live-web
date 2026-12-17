import { useId, useState, type ReactNode, type RefObject } from 'react'
import * as Popover from '@radix-ui/react-popover'
import { CircleHelp, Wallet } from 'lucide-react'
import { chains } from './markets'
import { CoinIcon } from './terminal-controls'
import { useDeskBalances, type WalletAddresses } from './desk-balances'
import { Button } from './ui'

export function DeskFooter({ walletAddresses, onWallet, walletOpen, walletButton, status, tone, details, telemetry, appearance }: {
  walletAddresses?: WalletAddresses; onWallet?: () => void; walletOpen?: boolean; walletButton?: RefObject<HTMLButtonElement>
  status?: string; tone?: 'good' | 'degraded' | 'disconnected'; details?: string[]
  telemetry?: ReactNode; appearance: ReactNode
}) {
  const [portfolioOpen, setPortfolioOpen] = useState(false)
  const balances = useDeskBalances(walletAddresses ?? {}, portfolioOpen)
  const tooltip = useId()

  return <footer className="desk-footer">
    <div className="shell desk-footer-inner">
      {walletAddresses && <Popover.Root open={portfolioOpen} onOpenChange={setPortfolioOpen}>
        <Popover.Trigger asChild><Button type="button" className="wallet-launch">Portfolio</Button></Popover.Trigger>
        <Popover.Portal><Popover.Content className="portfolio-popover panel" side="top" align="start" sideOffset={8} aria-label="Portfolio balances">
          <div className="panel-head"><h2>Portfolio</h2><Popover.Close className="wallet-minimize" aria-label="Close portfolio">−</Popover.Close></div>
          <table className="portfolio-balances">
            <thead><tr><th>Network</th><th>ETH</th><th>USDT</th></tr></thead>
            <tbody>{chains.map(chain => <tr key={chain.id}>
              <th scope="row"><span className="desk-network-name"><CoinIcon image={chain.image} symbol={chain.ticker} name={chain.label} size="sm"/>{chain.label}</span></th>
              <td>{balances?.[chain.id]?.eth ?? '—'}</td><td>{balances?.[chain.id]?.usdt ?? '—'}</td>
            </tr>)}</tbody>
          </table>
          <p className="tool-note">A dash means the asset balance is unavailable.</p>
        </Popover.Content></Popover.Portal>
      </Popover.Root>}
      {onWallet ? <Button ref={walletButton} type="button" className="wallet-launch" aria-expanded={walletOpen} aria-controls="wallet" onClick={onWallet}>
        <Wallet size={14} aria-hidden="true"/> Wallets
      </Button> : <a className="wallet-launch" href="?page=wallets"><Wallet size={14} aria-hidden="true"/> Wallets</a>}
      {appearance}
      <div className="footer-health">
        {telemetry}
        {status && <div className="network-health">
          <button type="button" className={`pill network-indicator ${tone ?? ''}`} aria-describedby={details?.length ? tooltip : undefined}>
            <span className="network-dot" aria-hidden="true"/>{status}
          </button>
          {Boolean(details?.length) && <div id={tooltip} role="tooltip" className="network-status-context">
            <CircleHelp aria-hidden="true" size={14}/><ul>{details?.map(detail => <li key={detail}>{detail}</li>)}</ul>
          </div>}
        </div>}
      </div>
    </div>
  </footer>
}
