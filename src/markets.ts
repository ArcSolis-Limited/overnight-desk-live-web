import { isAddress } from 'viem'
import type { Candle } from './desk-tools'
import type { Pool, Trade } from './workspace'

export const chains = [
  { id: 'arc', label: 'Arc', ticker: 'USDC', explorer: 'https://explorer.arc.io' },
  { id: 'base', label: 'Base', ticker: 'ETH', explorer: 'https://basescan.org' },
  { id: 'bsc', label: 'BNB', ticker: 'BNB', explorer: 'https://bscscan.com' },
  { id: 'eth', label: 'Ethereum', ticker: 'ETH', explorer: 'https://etherscan.io' },
  { id: 'elysium', label: 'Elysium', ticker: 'HYPE', explorer: 'https://elysium.kinetiq.xyz' },
  { id: 'robinhood', label: 'Robinhood', ticker: 'ETH', explorer: 'https://robinhoodchain.blockscout.com' },
] as const
export type Chain = (typeof chains)[number]
export type Measure = 'cap' | 'price'

export const positive = (value: unknown) => {
  const n = typeof value === 'string' || typeof value === 'number' ? Number(value) : NaN
  return Number.isFinite(n) && n > 0 ? n : null
}

export function capMultiplier(pool?: Pool) {
  if (!pool) return null
  const cap = positive(pool.marketCap)
  const price = positive(pool.price)
  return cap && price ? positive(cap / price) : null
}

const api = 'https://api.geckoterminal.com/api/v2/networks/'
async function readMarket(path: string, signal: AbortSignal) {
  const response = await fetch(api + path, { signal: AbortSignal.any([signal, AbortSignal.timeout(12_000)]), headers: { Accept: 'application/json' } })
  if (!response.ok) throw new Error('Market feed unavailable')
  return response.json()
}

function imageURL(value: unknown) {
  if (typeof value !== 'string') return undefined
  try {
    const url = new URL(value)
    return url.protocol === 'https:' && !url.username && !url.password ? url.href : undefined
  } catch { return undefined }
}

type PoolResponse = {
  attributes?: {
    address?: string; base_token_price_usd?: string; reserve_in_usd?: string; market_cap_usd?: string; name?: string
    transactions?: { m5?: { buys?: number; sells?: number } }
  }
  relationships?: { base_token?: { data?: { id?: string } } }
}

export async function fetchRobinhoodTokenPrice(token: string, signal: AbortSignal) {
  const body = await readMarket('robinhood/tokens/' + token, signal)
  return positive(body.data?.attributes?.price_usd)
}

export async function fetchRobinhoodPositionToken(pool: string, signal: AbortSignal) {
  if (!/^0x[\da-f]{64}$/i.test(pool)) return null
  const body = await readMarket('robinhood/pools/' + pool, signal)
  const id = body.data?.relationships?.base_token?.data?.id
  const address = typeof id === 'string' && id.startsWith('robinhood_') ? id.slice('robinhood_'.length) : ''
  const price = positive(body.data?.attributes?.base_token_price_usd)
  return isAddress(address, { strict: false }) && price ? { address, price } : null
}

export async function fetchPools(chain: Chain, signal: AbortSignal, address?: string): Promise<Pool[]> {
  const path = address ? 'pools/' + encodeURIComponent(address) : 'trending_pools'
  const body = await readMarket(chain.id + '/' + path + '?include=base_token', signal)
  const includes = new Map<string, Record<string, unknown>>(
    (Array.isArray(body.included) ? body.included : []).map((entry: { id: string; attributes: Record<string, unknown> }) => [entry.id, entry.attributes])
  )
  return (Array.isArray(body.data) ? body.data : [body.data]).slice(0, 12).flatMap((row: PoolResponse | null) => {
    const a = row?.attributes
    const token = includes.get(row?.relationships?.base_token?.data?.id ?? '')
    const price = positive(a?.base_token_price_usd)
    if (!a?.address || !/^0x[\da-f]{40}(?:[\da-f]{24})?$/i.test(a.address) || !price) return []
    return [{ pool: String(a.address).toLowerCase(), name: String(a.name ?? 'Unknown pool').slice(0, 100), price,
      liquidity: positive(a.reserve_in_usd) ?? 0, marketCap: positive(a.market_cap_usd),
      symbol: typeof token?.symbol === 'string' ? token.symbol.slice(0, 16) : undefined,
      image: imageURL(token?.image_url), buys: a.transactions?.m5?.buys, sells: a.transactions?.m5?.sells }]
  })
}

export async function fetchPoolDetails(chain: Chain, pool: string, signal: AbortSignal) {
  const path = chain.id + '/pools/' + encodeURIComponent(pool)
  const [candles, trades] = await Promise.allSettled([
    readMarket(path + '/ohlcv/minute?aggregate=5&limit=96&currency=usd&token=base', signal),
    readMarket(path + '/trades', signal),
  ])
  const checkedAt = new Date().toISOString()
  const list = candles.status === 'fulfilled' ? candles.value.data?.attributes?.ohlcv_list : null
  const rows = Array.isArray(list) ? list.filter((row): row is Candle =>
    Array.isArray(row) && row.length === 6 && row.every(Number.isFinite) &&
    row[0] > 0 && row.slice(1, 5).every(n => n > 0) && row[5] >= 0).sort((a, b) => a[0] - b[0]) : []
  const tradeRows = trades.status === 'fulfilled' ? trades.value.data : null
  const parsed: Trade[] = Array.isArray(tradeRows) ? tradeRows.slice(0, 30).flatMap(({ id, attributes: a }) => {
    if (!['buy', 'sell'].includes(a?.kind) || !/^0x[\da-f]{64}$/i.test(a?.tx_hash) || !Number.isFinite(Date.parse(a?.block_timestamp))) return []
    const amount = positive(a.kind === 'buy' ? a.to_token_amount : a.from_token_amount)
    const usd = positive(a.volume_in_usd)
    const tokenPrice = positive(a.kind === 'buy' ? a.price_to_in_usd : a.price_from_in_usd)
    return [{ id: String(id), at: a.block_timestamp, side: a.kind, amount, usd, tokenPrice,
      maker: /^0x[\da-f]{40}$/i.test(a.tx_from_address) ? a.tx_from_address : null, hash: a.tx_hash }]
  }) : []
  return { candles: rows.length ? { candles: rows, checkedAt } : undefined,
    trades: Array.isArray(tradeRows) ? { trades: parsed, checkedAt } : undefined }
}
