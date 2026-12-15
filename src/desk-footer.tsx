import { useEffect, useState, type ReactNode, type RefObject } from 'react'
import { createPublicClient, erc20Abi, formatEther, formatUnits, http, isAddress, type Address } from 'viem'
import { fetchRobinhoodPositionToken, fetchRobinhoodTokenPrice } from './markets'
import { Button } from './ui'
import type { Position } from './workspace'

const wrappedEther = '0x0bd7d308f8e1639fab988df18a8011f41eacad73'
const usd = new Intl.NumberFormat('en', { style: 'currency', currency: 'USD' })
const portfolioLabel = 'Robinhood desk portfolio'

async function valuePortfolio(address: Address, positionPool: string | null | undefined, signal: AbortSignal) {
  const client = createPublicClient({
    transport: http('https://rpc.mainnet.chain.robinhood.com', { fetchOptions: { signal }, retryCount: 0 }),
  })
  const balanceOf = (token: Address) => client.readContract({
    address: token, abi: erc20Abi, functionName: 'balanceOf', args: [address],
  })
  const positionToken = positionPool ? fetchRobinhoodPositionToken(positionPool, signal).catch(() => null) : null
  const [eth, weth] = await Promise.all([client.getBalance({ address }), balanceOf(wrappedEther)])
  const ethEquivalent = eth + weth
  const etherPrice = ethEquivalent > 0n ? await fetchRobinhoodTokenPrice(wrappedEther, signal) : null
  if (ethEquivalent > 0n && etherPrice === null) throw new Error('Ether pricing unavailable')
  const cash = Number(formatEther(ethEquivalent)) * (etherPrice ?? 0)
  if (!Number.isFinite(cash)) throw new Error('Wallet value out of range')
  if (positionPool === null) return { total: cash, partial: false }

  try {
    const token = await positionToken
    if (!token || token.address.toLowerCase() === wrappedEther) return { total: cash, partial: true }
    const [balance, decimals] = await Promise.all([
      balanceOf(token.address),
      client.readContract({ address: token.address, abi: erc20Abi, functionName: 'decimals' }),
    ])
    const total = cash + Number(formatUnits(balance, decimals)) * token.price
    return Number.isFinite(total) ? { total, partial: false } : { total: cash, partial: true }
  } catch {
    return { total: cash, partial: true }
  }
}

function usePortfolio(wallet: string | undefined, position: Position | null) {
  const address = wallet && isAddress(wallet, { strict: false }) ? wallet.toLowerCase() as Address : undefined
  const positionPool = position ? position.pool : null
  const [quote, setQuote] = useState<{
    address: Address; positionPool: string | null | undefined; value: Awaited<ReturnType<typeof valuePortfolio>> | null
  }>()

  useEffect(() => {
    if (!address) return
    const controller = new AbortController()
    let timer: ReturnType<typeof setTimeout>
    async function refresh(account: Address) {
      const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(12_000)])
      const value = await valuePortfolio(account, positionPool, signal).catch(() => null)
      if (controller.signal.aborted) return
      setQuote({ address: account, positionPool, value })
      timer = setTimeout(() => void refresh(account), 60_000)
    }
    void refresh(address)
    return () => { controller.abort(); clearTimeout(timer) }
  }, [address, positionPool])

  return quote && quote.address === address && quote.positionPool === positionPool ? quote.value : undefined
}

export function DeskFooter({ marketOnly, wallet, position, walletOpen, walletButton, openWallet, status, telemetry, appearance }: {
  marketOnly?: boolean; wallet?: string; position: Position | null; walletOpen: boolean
  status: string; telemetry: ReactNode; appearance: ReactNode
  walletButton: RefObject<HTMLButtonElement>; openWallet: () => void
}) {
  const quote = usePortfolio(wallet, position)
  const value = quote ? (quote.partial ? '≈' : '') + usd.format(quote.total) : '—'
  const description = quote?.partial ? 'ETH and WETH only · position value unavailable'
    : quote ? 'ETH, WETH and tracked open position' : 'Value unavailable'

  return <footer className="desk-footer">
    <div className="shell desk-footer-inner">
      {!marketOnly && <><div className="pill portfolio-pill" title={portfolioLabel + ' · ' + description}>
        <span>Portfolio</span><output aria-label={portfolioLabel + ' · ' + description}>{value}</output>
      </div>
      <Button ref={walletButton} type="button" className="wallet-launch" aria-expanded={walletOpen}
        aria-controls="wallet" onClick={openWallet}>
        <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor"
          strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
          <path d="M20 8V6a2 2 0 0 0-2-2H5a2 2 0 0 0 0 4h15a2 2 0 0 1 2 2v2m0 4v2a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6m19 6h-5a2 2 0 1 0 0 4h5v-4Z"/>
        </svg>
        Wallets
      </Button></>}
      {appearance}
      <div className="footer-health">
        {telemetry}
        <span className={'pill ' + (status === 'running' ? 'good' : '')} role="status">{status}</span>
      </div>
    </div>
  </footer>
}
