import { useId, useRef, useState, type ReactNode } from 'react'
import * as Popover from '@radix-ui/react-popover'
import { CircleHelp, Wallet } from 'lucide-react'
import { formatPortfolioUsd, summarizePortfolio, type PortfolioRow } from './desk-balances'
import { ManagedWallets, PortfolioBalances } from './desk-portfolio'
import { WalletFloat } from './desk-tools'
import { useNotifications } from './notifications'
import { WalletPanel } from './wallet-panel'
import { readPreference, writePreference } from './workspace'
import { Button } from './ui'

type FooterWithdrawal = Pick<React.ComponentProps<typeof WalletPanel>, 'saveWithdrawal' | 'readWithdrawal' | 'maxWithdrawal' | 'addresses'>

const walletPanelKey = 'overnight-live-wallet-panel'

export function DeskFooter({ portfolio, withdrawal, status, tone, details, telemetry, appearance }: {
  portfolio?: PortfolioRow[]; withdrawal?: FooterWithdrawal
  status?: string; tone?: 'good' | 'degraded' | 'disconnected'; details?: string[]
  telemetry?: ReactNode; appearance: ReactNode
}) {
  const [portfolioOpen, setPortfolioOpen] = useState(false)
  const [walletOpen, setWalletOpen] = useState(() => readPreference(walletPanelKey) === 'open')
  const walletButton = useRef<HTMLButtonElement>(null)
  const { notify } = useNotifications()
  const total = summarizePortfolio(portfolio ?? [])
  const totalLabel = formatPortfolioUsd(total.usd, total.partial)
  const tooltip = useId()

  function showWallet(open: boolean) {
    setWalletOpen(open)
    writePreference(walletPanelKey, open ? 'open' : 'minimized')
    if (!open) walletButton.current?.focus()
  }

  return <><footer className="desk-footer">
    <div className="shell desk-footer-inner">
      {portfolio && <>
        <Popover.Root open={portfolioOpen} onOpenChange={setPortfolioOpen}>
          <Popover.Trigger asChild><Button type="button" className="portfolio-pill" aria-label={'Portfolio balance ' + (total.usd === undefined ? 'unavailable' : totalLabel)}>
            <Wallet size={14} aria-hidden="true"/><span>{totalLabel}</span>
          </Button></Popover.Trigger>
          <Popover.Portal><Popover.Content className="portfolio-popover panel" side="top" align="start" sideOffset={8} aria-label="Portfolio balances">
            <div className="panel-head"><h2>Portfolio</h2><Popover.Close className="wallet-minimize" aria-label="Close portfolio">−</Popover.Close></div>
            <PortfolioBalances rows={portfolio}/>
          </Popover.Content></Popover.Portal>
        </Popover.Root>
        <Button ref={walletButton} type="button" className="wallet-launch" aria-expanded={walletOpen} aria-controls="wallet" onClick={() => showWallet(!walletOpen)}>
          Wallet
        </Button>
      </>}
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
  {portfolio && <WalletFloat open={walletOpen} minimize={() => showWallet(false)}>
    {withdrawal ? <WalletPanel {...withdrawal} visible={walletOpen} notify={text => notify('wallet', text, { kind: 'success' })}/>
      : <ManagedWallets rows={portfolio}/>}
  </WalletFloat>}
  </>
}
