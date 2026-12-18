import { getAddress } from 'viem'
import { chainTicker } from './markets'

export type WithdrawalChain = 'arc' | 'base' | 'bsc' | 'eth' | 'elysium' | 'robinhood'

export type WithdrawalStatusType = 'pending' | 'processing' | 'completed' | 'failed' | 'unknown'

export type Withdrawal = {
  id: string
  chain: string
  status: string
  amount: string
  destination: string
  requestedAt: string
  updatedAt?: string | null
  txHash?: string | null
  error?: string | null
}

export type WithdrawalDraft = {
  chain: WithdrawalChain
  amount: string
  destination: string
}

export type WithdrawalNetwork = {
  value: WithdrawalChain
  label: string
  supported: boolean
  explorer: string
  explorerName: string
}

export const withdrawalNetworks: readonly WithdrawalNetwork[] = [
  { value: 'arc', label: 'Arc', supported: true, explorer: 'https://explorer.arc.io', explorerName: 'Arcscan' },
  { value: 'base', label: 'Base', supported: true, explorer: 'https://basescan.org', explorerName: 'Basescan' },
  { value: 'bsc', label: 'BNB', supported: true, explorer: 'https://bscscan.com', explorerName: 'Bscscan' },
  { value: 'eth', label: 'Ethereum', supported: true, explorer: 'https://etherscan.io', explorerName: 'Etherscan' },
  { value: 'elysium', label: 'Elysium', supported: true, explorer: 'https://elyscan.live', explorerName: 'Elysium Scan' },
  { value: 'robinhood', label: 'Robinhood', supported: true, explorer: 'https://robinhoodchain.blockscout.com', explorerName: 'Blockscout' },
]

// AppSync contract: chain enum, decimal-string amount, destination, per-request
// id, list/read queries, and a request mutation. The deployed API uses the
// overnight-desk-live-withdrawals table; the client supplies requestedAt.
export const withdrawalListQuery = `query ListWithdrawals {
  listWithdrawals {
    id
    chain
    status
    amount
    destination
    requestedAt
    updatedAt
    txHash
    error
  }
}`

export const withdrawalReadQuery = `query ReadWithdrawal($id: ID!) {
  readWithdrawal(id: $id) {
    id
    chain
    status
    amount
    destination
    requestedAt
    updatedAt
    txHash
    error
  }
}`

export const withdrawalMutation = `mutation RequestWithdrawal($withdrawal: WithdrawalRequest!) {
  requestWithdrawal(withdrawal: $withdrawal) {
    id
    chain
    status
    amount
    destination
    requestedAt
    updatedAt
    txHash
    error
  }
}`

const AMOUNT_PATTERN = /^(0|[1-9]\d{0,17})(\.\d{1,18})?$/

function decimalParts(value: string): { whole: bigint; fraction: string } | null {
  if (!AMOUNT_PATTERN.test(value)) return null
  const [whole, fraction = ''] = value.split('.')
  return { whole: BigInt(whole || '0'), fraction: fraction.padEnd(18, '0').slice(0, 18) }
}

export function compareAmounts(left: string, right: string): number {
  const a = decimalParts(left)
  const b = decimalParts(right)
  if (!a || !b) return 0
  const leftWei = a.whole * 10n ** 18n + BigInt(a.fraction)
  const rightWei = b.whole * 10n ** 18n + BigInt(b.fraction)
  return leftWei < rightWei ? -1 : leftWei > rightWei ? 1 : 0
}

export function amountError(value: string, max?: string, symbol = 'ETH'): string | null {
  const trimmed = value.trim()
  if (!trimmed) return 'Enter an amount.'
  if (!AMOUNT_PATTERN.test(trimmed)) return 'Enter a decimal amount without leading zeros, for example 0.001.'
  if (compareAmounts(trimmed, '0') <= 0) return 'Enter an amount greater than zero.'
  if (max) {
    const maxValue = max.trim()
    if (AMOUNT_PATTERN.test(maxValue) && compareAmounts(trimmed, maxValue) > 0) {
      return `Maximum withdrawal is ${maxValue} ${symbol}.`
    }
  }
  return null
}

export function normalizeDestination(value: string): { address: string; error?: string } {
  const trimmed = value.trim()
  if (!/^0x[a-f\d]{40}$/i.test(trimmed)) return { address: trimmed, error: 'Enter a valid 0x… EVM address.' }
  try {
    return { address: getAddress(trimmed) }
  } catch {
    return { address: trimmed, error: 'That address has an invalid checksum. Check it and try again.' }
  }
}

export function normalizeChain(value: string): WithdrawalChain | string {
  const chain = value.toLowerCase()
  if (chain === 'robinhood' || chain === 'robinhood_chain' || chain === 'robinhoodchain') return 'robinhood'
  if (chain === 'ethereum' || chain === 'eth' || chain === 'ethereum_mainnet') return 'eth'
  if (chain === 'bsc' || chain === 'bnb') return 'bsc'
  if (chain === 'arc' || chain === 'arc_network') return 'arc'
  if (chain === 'base') return 'base'
  if (chain === 'elysium') return 'elysium'
  return value
}

export function chainLabel(value: string): string {
  switch (normalizeChain(value)) {
    case 'robinhood': return 'Robinhood'
    case 'eth': return 'Ethereum'
    case 'arc': return 'Arc'
    case 'base': return 'Base'
    case 'bsc': return 'BNB'
    case 'elysium': return 'Elysium'
    default: return value ? value.charAt(0).toUpperCase() + value.slice(1) : 'Unknown chain'
  }
}

export function explorerFor(value: string): { url: string; name: string } {
  switch (normalizeChain(value)) {
    case 'robinhood': return { url: 'https://robinhoodchain.blockscout.com', name: 'Blockscout' }
    case 'eth': return { url: 'https://etherscan.io', name: 'Etherscan' }
    case 'arc': return { url: 'https://explorer.arc.io', name: 'Arcscan' }
    case 'base': return { url: 'https://basescan.org', name: 'Basescan' }
    case 'bsc': return { url: 'https://bscscan.com', name: 'Bscscan' }
    case 'elysium': return { url: 'https://elysium.kinetiq.xyz', name: 'Kinetiq' }
    default: return { url: 'https://etherscan.io', name: 'Etherscan' }
  }
}

const withdrawalEnumValues = {
  robinhood: 'ROBINHOOD', eth: 'ETHEREUM', elysium: 'ELYSIUM',
  arc: 'ARC', base: 'BASE', bsc: 'BSC',
} as const satisfies Record<WithdrawalChain, string>

export function withdrawalEnum(value: WithdrawalChain) {
  return withdrawalEnumValues[value]
}

export function txUrl(chain: string, txHash: string): string | null {
  if (!/^0x[a-f\d]{64}$/i.test(txHash)) return null
  return explorerFor(chain).url + '/tx/' + txHash
}

export function normalizeStatus(value: string): WithdrawalStatusType {
  const status = value.toLowerCase()
  if (status === 'pending') return 'pending'
  if (status === 'processing' || status === 'pending_confirmation' || status === 'pending-confirmation') return 'processing'
  if (status === 'completed') return 'completed'
  if (status === 'failed') return 'failed'
  return 'unknown'
}

export function statusLabel(value: string): string {
  switch (normalizeStatus(value)) {
    case 'pending': return 'Pending'
    case 'processing': return 'Processing'
    case 'completed': return 'Completed'
    case 'failed': return 'Failed'
    default: return 'Unknown'
  }
}

export function statusClass(value: string): string {
  return 'status-pill ' + normalizeStatus(value)
}

export function isActive(value: string): boolean {
  const status = normalizeStatus(value)
  return status === 'pending' || status === 'processing'
}

export function formatAmount(withdrawal: Withdrawal): string {
  return withdrawal.amount ? `${withdrawal.amount} ${chainTicker(normalizeChain(withdrawal.chain))}` : 'Unknown amount'
}

const timeFormatter = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' })

export function formatTime(value?: string | null): string {
  if (!value) return 'Unknown time'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return 'Unknown time'
  return timeFormatter.format(date)
}

export function compareWithdrawals(left: Withdrawal, right: Withdrawal): number {
  const leftTime = Date.parse(left.requestedAt)
  const rightTime = Date.parse(right.requestedAt)
  const leftValue = Number.isNaN(leftTime) ? 0 : leftTime
  const rightValue = Number.isNaN(rightTime) ? 0 : rightTime
  if (leftValue !== rightValue) return rightValue - leftValue
  return left.id.localeCompare(right.id)
}

export function errorMessage(error: unknown): string {
  if (error && typeof error === 'object' && 'message' in error) {
    const message = (error as { message?: unknown }).message
    if (typeof message === 'string' && message.trim()) return message.trim()
  }
  return 'Something went wrong. Try again.'
}
