import { isAddress } from 'viem'
import type { Candle } from './desk-tools'
import type { Pool, Trade } from './workspace'

const chainCoinImages = {
  // CoinMarketCap chain icons (128×128): Arc 40977, Base 27716, BNB 1839,
  // Ethereum 1027, HyperEVM 32196, Robinhood Chain 40670.
  ethereum: 'https://s2.coinmarketcap.com/static/img/coins/128x128/1027.png',
  usdc: 'https://s2.coinmarketcap.com/static/img/coins/128x128/40977.png',
  bnb: 'https://s2.coinmarketcap.com/static/img/coins/128x128/1839.png',
  hype: 'https://s2.coinmarketcap.com/static/img/coins/128x128/32196.png',
  base: 'https://s2.coinmarketcap.com/static/img/coins/128x128/27716.png',
  robinhood: 'https://s2.coinmarketcap.com/static/img/coins/128x128/40670.png',
} as const

export const chains = [
  { id: 'arc', label: 'Arc', ticker: 'USDC', explorer: 'https://explorer.arc.io', image: chainCoinImages.usdc },
  { id: 'base', label: 'Base', ticker: 'ETH', explorer: 'https://basescan.org', image: chainCoinImages.base },
  { id: 'bsc', label: 'BNB', ticker: 'BNB', explorer: 'https://bscscan.com', image: chainCoinImages.bnb },
  { id: 'eth', label: 'Ethereum', ticker: 'ETH', explorer: 'https://etherscan.io', image: chainCoinImages.ethereum },
  { id: 'elysium', label: 'Elysium', ticker: 'HYPE', explorer: 'https://elysium.kinetiq.xyz', image: chainCoinImages.hype },
  { id: 'robinhood', label: 'Robinhood', ticker: 'ETH', explorer: 'https://robinhoodchain.blockscout.com', image: chainCoinImages.robinhood },
] as const
export type Chain = (typeof chains)[number]
export type Measure = 'cap' | 'price'

export function chainImage(id: string) {
  return chains.find(item => item.id === id)?.image
}

export function chainTicker(id: string) {
  return chains.find(item => item.id === id)?.ticker ?? id.toUpperCase()
}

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
const marketCache = new Map<string, { expires: number; value: Promise<any> }>()
let marketCooldown = 0

async function readMarket(path: string, signal: AbortSignal) {
  signal.throwIfAborted()
  const cached = marketCache.get(path)
  if (cached && cached.expires > Date.now()) return cached.value
  if (Date.now() < marketCooldown) throw new Error('Market feed is rate limited')
  if (marketCache.size >= 120) marketCache.delete(marketCache.keys().next().value!)
  const value = fetch(api + path, { signal: AbortSignal.timeout(12_000), headers: { Accept: 'application/json' } }).then(response => {
    if (response.status === 429) {
      const retry = response.headers.get('Retry-After')
      const delay = retry && Number.isFinite(Number(retry)) ? Number(retry)*1000 : retry ? Date.parse(retry)-Date.now() : 0
      marketCooldown = Math.max(marketCooldown, Date.now() + Math.max(120_000, delay || 0))
    }
    if (!response.ok) throw new Error('Market feed unavailable')
    return response.json()
  }).catch(error => {
    marketCache.delete(path)
    throw error
  })
  marketCache.set(path, { expires: Date.now() + 120_000, value })
  return value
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
    address?: string; base_token_price_usd?: string; reserve_in_usd?: string; market_cap_usd?: string; name?: string; pool_created_at?: string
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

const dexImageCache = new Map<string, string>()

async function fetchDexImage(chainId: string, pool: string, signal: AbortSignal) {
  const key = chainId + ':' + pool
  const cached = dexImageCache.get(key)
  if (cached) return cached
  try {
    const response = await fetch('https://api.dexscreener.com/latest/dex/pairs/'
      + encodeURIComponent(chainId) + '/' + encodeURIComponent(pool), {
      signal: AbortSignal.any([signal, AbortSignal.timeout(8_000)]),
      headers: { Accept: 'application/json', 'User-Agent': 'overnight-desk/1.0' },
    })
    if (!response.ok) return undefined
    const body = await response.json() as { pair?: { info?: { imageUrl?: string } } }
    const image = body?.pair?.info?.imageUrl
    if (typeof image === 'string' && image) {
      dexImageCache.set(key, image)
      return image
    }
  } catch { /* DexScreener is only a fallback; GeckoTerminal remains primary. */ }
  return undefined
}

type PoolFeed = { data?: PoolResponse | PoolResponse[]; included?: { id: string; attributes: Record<string, unknown> }[] }

// The worker also publishes this Robinhood v4 pool as a manual-only route.
const manualRobinhoodPool = '0xa791e5169faf703c0b63fd9552c33ec1128a773a00f5dc33a640da62a022cd35'

function readPools(body: PoolFeed): Pool[] {
  const includes = new Map<string, Record<string, unknown>>(
    (Array.isArray(body.included) ? body.included : []).map((entry: { id: string; attributes: Record<string, unknown> }) => [entry.id, entry.attributes])
  )
  return (Array.isArray(body.data) ? body.data : [body.data]).flatMap(row => {
    const a = row?.attributes
    const token = includes.get(row?.relationships?.base_token?.data?.id ?? '')
    const price = positive(a?.base_token_price_usd)
    if (!a?.address || !/^0x[\da-f]{40}(?:[\da-f]{24})?$/i.test(a.address) || !price) return []
    return [{ pool: String(a.address).toLowerCase(), name: String(a.name ?? 'Unknown pool').slice(0, 100), price,
      liquidity: positive(a.reserve_in_usd) ?? 0, marketCap: positive(a.market_cap_usd),
      symbol: typeof token?.symbol === 'string' ? token.symbol.slice(0, 16) : undefined,
      image: imageURL(token?.image_url), createdAt: a.pool_created_at, buys: a.transactions?.m5?.buys, sells: a.transactions?.m5?.sells }]
  })
}

export async function fetchPools(chain: Chain, signal: AbortSignal, address?: string): Promise<Pool[]> {
  const recent = chain.id === 'eth' && !address
  const prefix = chain.id + '/'
  const candidates = address ? ['pools/' + encodeURIComponent(address)] :
    recent ? ['new_pools', 'pools'] : chain.id === 'robinhood' ? ['new_pools'] : ['trending_pools']
  let rows: Pool[] = []
  for (const [index, path] of candidates.entries()) {
    try {
      rows = readPools(await readMarket(prefix + path + '?include=base_token', signal))
    } catch (error) {
      signal.throwIfAborted()
      if (index === candidates.length - 1) throw error
      continue
    }
    if (chain.id === 'robinhood' && !address) rows = rows.filter(row => row.pool !== manualRobinhoodPool)
    if (!rows.length) continue
    if ((recent || (chain.id === 'robinhood' && !address)) && index === 0) rows.sort((a, b) => (Date.parse(b.createdAt ?? '') || 0) - (Date.parse(a.createdAt ?? '') || 0))
    break
  }
  if (!address) return rows.slice(0, 12)
  const [pool] = rows
  return pool && !pool.image ? [{ ...pool, image: await fetchDexImage(chain.id, pool.pool, signal) }] : rows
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
  return { candlesFailed: candles.status === 'rejected', candles: rows.length ? { candles: rows, checkedAt } : undefined,
    trades: Array.isArray(tradeRows) ? { trades: parsed, checkedAt } : undefined }
}
