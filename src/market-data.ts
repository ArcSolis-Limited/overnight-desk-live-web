import { createMarketRequest, MarketRequestError } from './market-request.mjs'

export type MarketNetwork = 'arc' | 'base' | 'bsc' | 'eth' | 'elysium' | 'robinhood'
const networks = {
  arc: { dex: 'arc', gecko: 'arc', seed: '0x3600000000000000000000000000000000000000' },
  base: { dex: 'base', gecko: 'base', seed: '0x4200000000000000000000000000000000000006' },
  bsc: { dex: 'bsc', gecko: 'bsc', seed: '0xbb4cdb9cbd36b01bd1cbaebf2de08d9173bc095c' },
  eth: { dex: 'ethereum', gecko: 'eth', seed: '0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2' },
  elysium: { dex: 'elysium', gecko: 'elysium', seed: '0xba876237b0f021a6c6d852d6c26e107997cc5e81' },
  robinhood: { dex: 'robinhood', gecko: 'robinhood', seed: '0x0bd7d308f8e1639fab988df18a8011f41eacad73' },
} satisfies Record<MarketNetwork, { dex: string; gecko: string; seed: string }>

type Token = { address: string; name?: string; symbol?: string; image?: string }
type Transactions = Record<string, { buys?: number; sells?: number }>
type Volumes = Record<string, number>
type Provider = 'DEX Screener' | 'GeckoTerminal'
export type Pool = {
  name: string; pool: string; price: number; liquidity: number; symbol?: string; image?: string
  marketCap?: number | null; fdv?: number | null; volumes?: Volumes; transactions?: Transactions
  baseToken?: Token; quoteToken?: Token; dex?: string; url?: string; labels?: string[]
  buys?: number; sells?: number; stage?: string; feeBps?: number; tickSpacing?: number; createdAt?: string; age?: number
  provider?: Provider
}
export const newPoolWindowMs = 24 * 60 * 60 * 1000
export function isNewPool(row: Pool, now = Date.now()) {
  const created = Date.parse(row.createdAt ?? '')
  return Number.isFinite(created) && created <= now && now - created <= newPoolWindowMs
}
export type CandleResolution = 1 | 5
export type ChartInterval = 1 | 5 | 15 | 30 | 60

export function recentPools(rows: Pool[]) {
  return [...rows].sort((a, b) => (Date.parse(b.createdAt ?? '') || 0) - (Date.parse(a.createdAt ?? '') || 0))
}

export function mergeWorkerPools(discovered: Pool[], workerRows: Pool[], marketAt?: string | null) {
  const observed = Date.parse(marketAt ?? '')
  const rows = new Map<string, Pool>()
  for (const row of workerRows) {
    if (row.stage === 'Manual route' || !isPoolAddress(row.pool)) continue
    const pool = row.pool.toLowerCase()
    const age = row.age
    const createdAt = row.createdAt ?? (age !== undefined && Number.isFinite(age) && age > 0 && Number.isFinite(observed) && observed - age * 1000 > 0
      ? new Date(observed - age * 1000).toISOString() : undefined)
    rows.set(pool, { ...row, pool, createdAt })
  }
  for (const row of discovered) {
    const worker = rows.get(row.pool)
    rows.set(row.pool, worker ? {
      ...worker, ...row, createdAt: row.createdAt ?? worker.createdAt,
      stage: worker.stage, feeBps: worker.feeBps ?? row.feeBps, tickSpacing: worker.tickSpacing ?? row.tickSpacing,
    } : row)
  }
  return recentPools([...rows.values()])
}

export type Candle = [number, number, number, number, number, number]
export const candleHistoryLimit = 2048

export function mergeCandleWindows(older: Candle[], newer: Candle[]): Candle[] {
  const rows = new Map<number, Candle>()
  for (const row of older) rows.set(row[0], row)
  for (const row of newer) rows.set(row[0], row)
  return [...rows.values()].sort((a, b) => a[0] - b[0]).slice(-candleHistoryLimit)
}

export function matchingWorkerHistory<T extends { baseToken?: string }>(data: T | undefined, baseToken?: string) {
  return !baseToken || (typeof data?.baseToken === 'string' && data.baseToken.toLowerCase() === baseToken.toLowerCase()) ? data : undefined
}
export type Trade = {
  id: string; at: string; side: 'buy' | 'sell'; hash: string; amount: number | null
  usd: number | null; tokenPrice?: number | null; maker: string | null
}
export type FeedIssue = {
  network: MarketNetwork; provider: Provider; endpoint: string; message: string; at: string; retryAt?: number
}
type Result<T> = { data: T; issues: FeedIssue[] }
type Candles = { candles: Candle[]; checkedAt: string }
type Trades = { trades: Trade[]; checkedAt: string }
export type PoolDetails = { candles?: Candles; trades?: Trades; candlesFailed: boolean; tradesFailed: boolean; issues: FeedIssue[] }

type DexToken = { address?: string; name?: string; symbol?: string }
type DexPair = {
  chainId?: string; pairAddress?: string; dexId?: string; url?: string; labels?: string[]; baseToken?: DexToken; quoteToken?: DexToken
  priceUsd?: string; liquidity?: { usd?: number }; marketCap?: number; fdv?: number; volume?: Volumes
  txns?: Transactions; pairCreatedAt?: number; info?: { imageUrl?: string }
}
type DexResponse = { pair?: DexPair | null; pairs?: DexPair[] | null }
type Profile = { chainId?: string; tokenAddress?: string; icon?: string }
type Resource<A> = { id?: string; attributes?: A; relationships?: {
  base_token?: { data?: { id?: string } }; quote_token?: { data?: { id?: string } }; dex?: { data?: { id?: string } }
} }
type GeckoPool = {
  address?: string; name?: string; base_token_price_usd?: string; reserve_in_usd?: string; market_cap_usd?: string
  fdv_usd?: string; pool_created_at?: string; transactions?: Transactions; volume_usd?: Record<string, string>; image_url?: string
}
type GeckoToken = { address?: string; name?: string; symbol?: string; image_url?: string }
type GeckoPools = { data?: Resource<GeckoPool> | Resource<GeckoPool>[]; included?: Resource<GeckoToken>[] }
type GeckoTrade = {
  kind?: string; tx_hash?: string; block_timestamp?: string; tx_from_address?: string; volume_in_usd?: string
  from_token_address?: string; from_token_amount?: string; price_from_in_usd?: string
  to_token_address?: string; to_token_amount?: string; price_to_in_usd?: string
}

export const positive = (value: unknown) => {
  const number = nonnegative(value)
  return number !== null && number > 0 ? number : null
}
function nonnegative(value: unknown) {
  const number = (typeof value === 'string' && value.trim() !== '') || typeof value === 'number' ? Number(value) : NaN
  return Number.isFinite(number) && number >= 0 ? number : null
}

const addressPattern = /^0x[\da-f]{40}$/i
const hashPattern = /^0x[\da-f]{64}$/i
export const isPoolAddress = (value: string) => addressPattern.test(value) || hashPattern.test(value)
const manualRobinhoodPool = '0xa791e5169faf703c0b63fd9552c33ec1128a773a00f5dc33a640da62a022cd35'

function webURL(value: unknown) {
  if (typeof value !== 'string') return undefined
  try {
    const url = new URL(value)
    return url.protocol === 'https:' && !url.username && !url.password ? url.href : undefined
  } catch { return undefined }
}
function token(value?: DexToken, image?: string): Token | undefined {
  if (!value?.address || !addressPattern.test(value.address)) return undefined
  return { address: value.address.toLowerCase(), name: value.name, symbol: value.symbol, image }
}
function dated(value: unknown) {
  return typeof value === 'string' && Number.isFinite(Date.parse(value)) ? value : undefined
}
function numbers(values?: Record<string, unknown>) {
  return values && Object.fromEntries(Object.entries(values).flatMap(([key, value]) => {
    const number = nonnegative(value)
    return number === null ? [] : [[key, number]]
  }))
}
function transactionCounts(values?: Transactions) {
  return values && Object.fromEntries(Object.entries(values).flatMap(([key, count]) => {
    const buys = nonnegative(count?.buys)
    const sells = nonnegative(count?.sells)
    return Number.isInteger(buys) && Number.isInteger(sells) ? [[key, { buys: buys!, sells: sells! }]] : []
  }))
}
function dexPools(rows: DexPair[], network: string): Pool[] {
  return rows.flatMap(row => {
    if (row?.chainId !== network || !row.pairAddress || !isPoolAddress(row.pairAddress)) return []
    const price = positive(row.priceUsd)
    const liquidity = nonnegative(row.liquidity?.usd)
    if (price === null || liquidity === null) return []
    const image = webURL(row.info?.imageUrl)
    const baseToken = token(row.baseToken, image)
    const quoteToken = token(row.quoteToken)
    const created = positive(row.pairCreatedAt)
    const transactions = transactionCounts(row.txns)
    return [{
      pool: row.pairAddress.toLowerCase(), name: [baseToken?.symbol, quoteToken?.symbol].filter(Boolean).join(' / ') || 'Unknown pool',
      symbol: baseToken?.symbol, baseToken, quoteToken, price, liquidity, provider: 'DEX Screener',
      marketCap: positive(row.marketCap), fdv: positive(row.fdv), image, dex: row.dexId, url: webURL(row.url),
      labels: Array.isArray(row.labels) ? row.labels.filter(label => typeof label === 'string') : undefined,
      volumes: numbers(row.volume), transactions, buys: transactions?.m5?.buys, sells: transactions?.m5?.sells,
      createdAt: created && created <= 8.64e15 ? new Date(created).toISOString() : undefined,
    }]
  })
}
function pairs(body: DexResponse): DexPair[] {
  return Array.isArray(body?.pairs) && body.pairs.length ? body.pairs : body?.pair ? [body.pair] : []
}
function geckoPools(body: GeckoPools, network: string): Pool[] {
  const includes = new Map((Array.isArray(body?.included) ? body.included : []).map(row => [row.id, row.attributes]))
  function related(id?: string) {
    if (!id?.startsWith(network + '_')) return undefined
    const a = includes.get(id)
    return token({ ...a, address: a?.address ?? id.slice(network.length + 1) }, webURL(a?.image_url))
  }
  return (Array.isArray(body?.data) ? body.data : [body?.data]).flatMap(row => {
    const a = row?.attributes
    const price = positive(a?.base_token_price_usd)
    const liquidity = nonnegative(a?.reserve_in_usd)
    if (!a?.address || !isPoolAddress(a.address) || price === null || liquidity === null) return []
    const baseToken = related(row?.relationships?.base_token?.data?.id)
    const quoteToken = related(row?.relationships?.quote_token?.data?.id)
    const transactions = transactionCounts(a.transactions)
    return [{
      pool: a.address.toLowerCase(), name: String(a.name ?? 'Unknown pool').slice(0, 100), price, liquidity,
      marketCap: positive(a.market_cap_usd), fdv: positive(a.fdv_usd), image: baseToken?.image ?? webURL(a.image_url),
      symbol: baseToken?.symbol, baseToken, quoteToken, createdAt: dated(a.pool_created_at), provider: 'GeckoTerminal',
      dex: row?.relationships?.dex?.data?.id, volumes: numbers(a.volume_usd),
      transactions, buys: transactions?.m5?.buys, sells: transactions?.m5?.sells,
    }]
  })
}
export function parseCandles(list: unknown, now: number, before?: number): Candle[] {
  if (!Array.isArray(list)) throw new Error('Missing OHLCV rows')
  const candles = new Map<number, Candle>()
  for (const row of list) {
    if (!Array.isArray(row) || row.length !== 6 || !row.every(Number.isFinite)) continue
    const [time, open, high, low, close, volume] = row
    if (!Number.isSafeInteger(time) || time <= 0 || time > now || (before !== undefined && time > before) ||
        low <= 0 || low > Math.min(open, close) || high < Math.max(open, close) || volume < 0) continue
    candles.set(time, [time, open, high, low, close, volume])
  }
  if (list.length && !candles.size && before === undefined) throw new Error('Invalid OHLCV rows')
  return [...candles.values()].sort((a, b) => a[0] - b[0])
}
function parseTrades(rows: Resource<GeckoTrade>[], base?: string): Trade[] {
  if (!Array.isArray(rows)) throw new Error('Missing swap rows')
  return rows.flatMap((row): Trade[] => {
    const a = row?.attributes
    if (!row?.id || !a?.tx_hash || !hashPattern.test(a.tx_hash) || !a.block_timestamp || !dated(a.block_timestamp)) return []
    const side = base ? a.to_token_address?.toLowerCase() === base ? 'buy' : a.from_token_address?.toLowerCase() === base ? 'sell' : undefined : a.kind
    if (side !== 'buy' && side !== 'sell') return []
    return [{ id: row.id, at: a.block_timestamp, side, hash: a.tx_hash,
      amount: positive(side === 'buy' ? a.to_token_amount : a.from_token_amount),
      tokenPrice: positive(side === 'buy' ? a.price_to_in_usd : a.price_from_in_usd), usd: positive(a.volume_in_usd),
      maker: a.tx_from_address && addressPattern.test(a.tx_from_address) ? a.tx_from_address : null }]
  }).sort((a, b) => Date.parse(b.at) - Date.parse(a.at)).slice(0, 30)
}

type MarketOptions = {
  fetcher?: typeof fetch; now?: () => number; sleep?: (ms: number) => Promise<void>; jitter?: () => number
  onIssue?: (issue: FeedIssue) => void
}
export function createMarketData({ fetcher, now = Date.now, sleep, jitter, onIssue }: MarketOptions = {}) {
  // The pair/search/token group shares a conservative budget across endpoints.
  const dex = createMarketRequest({ provider: 'DEX Screener', origin: 'https://api.dexscreener.com',
    limits: { pairs: 300, profiles: 60 }, fetcher, now, sleep, jitter })
  const gecko = createMarketRequest({ provider: 'GeckoTerminal', origin: 'https://api.geckoterminal.com/api/v2/networks/',
    limits: { markets: 30 }, fetcher, now, sleep, jitter })
  const ttl = { pair: 25_000, discovery: 90_000, profiles: 300_000, history: 90_000, backfill: 900_000 }

  async function attempt<T>(network: MarketNetwork, provider: Provider, endpoint: string, signal: AbortSignal | undefined,
    issues: FeedIssue[], read: () => Promise<T>): Promise<T | undefined> {
    try { return await read() }
    catch (error) {
      signal?.throwIfAborted()
      if (error instanceof MarketRequestError && error.status === 404 &&
          ['pair lookup', 'pool lookup', 'token pairs', 'token images'].includes(endpoint)) return undefined
      const issue = {
        network, provider, endpoint,
        message: error instanceof MarketRequestError ? error.message : provider + ': invalid response',
        retryAt: error instanceof MarketRequestError ? error.retryAt : undefined,
        at: new Date(now()).toISOString(),
      }
      issues.push(issue)
      onIssue?.(issue)
      return undefined
    }
  }

  async function discover(network: MarketNetwork, signal?: AbortSignal): Promise<Result<Pool[]>> {
    const { dex: id, gecko: geckoId, seed } = networks[network]
    const issues: FeedIssue[] = []
    const accept = (rows: Pool[]) => network === 'robinhood' ? rows.filter(row => row.pool !== manualRobinhoodPool) : rows
    const readDex = (path: string) => dex<DexPair[] | DexResponse>(path, { group: 'pairs', ttl: ttl.discovery, signal })
      .then(({ body }) => accept(dexPools(Array.isArray(body) ? body : pairs(body), id)))
    const wantsRecent = true
    const geckoDiscovery = async (endpoint: string) => attempt(network, 'GeckoTerminal', endpoint, signal, issues, async () =>
      accept(geckoPools((await gecko<GeckoPools>(geckoId + '/' + endpoint + '?include=base_token,quote_token',
        { group: 'markets', ttl: ttl.discovery, signal })).body, geckoId)))

    const [primary, newPools] = await Promise.all([
      attempt(network, 'DEX Screener', 'token pairs', signal, issues,
        () => readDex('/token-pairs/v1/' + id + '/' + seed)),
      wantsRecent ? geckoDiscovery('new_pools') : Promise.resolve(undefined),
    ])
    let rows = primary
    if (!rows?.length && !issues.some(issue => issue.provider === 'DEX Screener')) rows = await attempt(network, 'DEX Screener', 'pair search', signal, issues,
      () => readDex('/latest/dex/search?q=' + seed))
    const recent = newPools ?? []

    const byPool = new Map((rows ?? []).map(row => [row.pool, row]))
    // The token-pairs endpoint returns a bounded list rather than a network-wide
    // new-pool index. Look up newly indexed base tokens in the official batch
    // token endpoint, and retain GeckoTerminal rows that Dex has not indexed yet.
    const candidates = recentPools(recent).slice(0, 12)
    const uncovered = candidates.filter(row => !byPool.has(row.pool))
    const tokenAddresses = [...new Set(uncovered.flatMap(row => row.baseToken?.address ? [row.baseToken.address] : []))].sort()
    if (tokenAddresses.length && !issues.some(issue => issue.provider === 'DEX Screener')) {
      const enriched = await attempt(network, 'DEX Screener', 'new pool snapshots', signal, issues,
        () => readDex('/tokens/v1/' + id + '/' + tokenAddresses.join(',')))
      for (const row of enriched ?? []) {
        if (uncovered.some(candidate => candidate.pool === row.pool)) byPool.set(row.pool, row)
      }
    }
    for (const fresh of recent) {
      const dexRow = byPool.get(fresh.pool)
      // The base-token price and chart must describe the same asset.
      byPool.set(fresh.pool, dexRow && dexRow.baseToken?.address === fresh.baseToken?.address
        ? { ...dexRow, createdAt: dexRow.createdAt ?? fresh.createdAt, image: dexRow.image ?? fresh.image }
        : fresh)
    }
    const unique = [...byPool.values()].filter(row => isNewPool(row, now()))
    return { data: recentPools(unique).slice(0, 12), issues }
  }

  async function pair(network: MarketNetwork, address: string, signal?: AbortSignal, preferredBase?: string): Promise<Result<Pool | undefined>> {
    const issues: FeedIssue[] = []
    const pool = address.toLowerCase()
    if (!isPoolAddress(pool)) return { data: undefined, issues }
    const { dex: id, gecko: geckoId } = networks[network]
    const dexRow = await attempt(network, 'DEX Screener', 'pair lookup', signal, issues, async () => {
      const response = await dex<DexResponse>('/latest/dex/pairs/' + id + '/' + pool, { group: 'pairs', ttl: ttl.pair, signal })
      const data = pairs(response.body)
      return { row: dexPools(data, id).find(row => row.pool === pool),
        image: webURL(data.find(row => row?.chainId === id && row.pairAddress?.toLowerCase() === pool)?.info?.imageUrl) }
    })
    const primary = dexRow?.row && (!preferredBase || dexRow.row.baseToken?.address === preferredBase) ? dexRow.row : undefined
    const geckoRow = primary?.image ? undefined : await attempt(network, 'GeckoTerminal', 'pool lookup', signal, issues, async () =>
      geckoPools((await gecko<GeckoPools>(geckoId + '/pools/' + pool + '?include=base_token,quote_token',
        { group: 'markets', ttl: ttl.pair, signal })).body, geckoId).find(row => row.pool === pool))
    const row = primary ?? (geckoRow && (!preferredBase || geckoRow.baseToken?.address === preferredBase) ? geckoRow : undefined)
    if (!row) return { data: undefined, issues }
    const matchingImage = geckoRow?.baseToken?.address === row.baseToken?.address ? geckoRow?.image : undefined
    let image = row.image ?? matchingImage ?? (!preferredBase || dexRow?.row?.baseToken?.address === row.baseToken?.address ? dexRow?.image : undefined)
    if (!image && row.baseToken) {
      const address = row.baseToken.address
      image = await attempt(network, 'DEX Screener', 'token images', signal, issues, async () => {
        const { body } = await dex<DexPair[]>('/tokens/v1/' + id + '/' + address, { group: 'pairs', ttl: ttl.profiles, signal })
        return Array.isArray(body) ? body.filter(item => item?.chainId === id && item.baseToken?.address?.toLowerCase() === address)
          .map(item => webURL(item.info?.imageUrl)).find(Boolean) : undefined
      })
      image ??= await attempt(network, 'DEX Screener', 'token profiles', signal, issues, async () => {
        const { body } = await dex<Profile[]>('/token-profiles/latest/v1', { group: 'profiles', ttl: ttl.profiles, signal })
        return webURL(Array.isArray(body) ? body.find(profile => profile?.chainId === id && profile.tokenAddress?.toLowerCase() === address)?.icon : undefined)
      })
    }
    return { data: { ...row, image }, issues }
  }

  async function candles(network: MarketNetwork, pool: string, options: { base?: string; before?: number; signal?: AbortSignal; resolution?: CandleResolution } = {}): Promise<Result<Candles | undefined>> {
    const { base, before, signal, resolution = 5 } = options
    const issues: FeedIssue[] = []
    if (!isPoolAddress(pool)) return { data: undefined, issues }
    const data = await attempt(network, 'GeckoTerminal', before === undefined ? 'OHLCV' : 'OHLCV backfill', signal, issues, async () => {
      const query = new URLSearchParams({ aggregate: String(resolution), limit: '96', currency: 'usd',
        token: base && addressPattern.test(base) ? base.toLowerCase() : 'base' })
      if (before !== undefined) {
        if (!Number.isSafeInteger(before) || before <= 0) throw new Error('Invalid backfill timestamp')
        query.set('before_timestamp', String(before))
      }
      const { body, receivedAt } = await gecko<{ data?: Resource<{ ohlcv_list?: unknown }> }>(
        networks[network].gecko + '/pools/' + pool.toLowerCase() + '/ohlcv/minute?' + query,
        { group: 'markets', ttl: before === undefined ? (resolution === 1 ? 45_000 : ttl.history) : ttl.backfill, signal })
      return { candles: parseCandles(body?.data?.attributes?.ohlcv_list, Math.floor(now() / 1000), before),
        checkedAt: new Date(receivedAt).toISOString() }
    })
    return { data, issues }
  }

  async function history(network: MarketNetwork, pool: string, base?: string, signal?: AbortSignal, resolution: CandleResolution = 5): Promise<PoolDetails> {
    if (!isPoolAddress(pool)) return { candlesFailed: false, tradesFailed: false, issues: [] }
    const issues: FeedIssue[] = []
    const [ohlcv, trades] = await Promise.all([
      candles(network, pool, { base, signal, resolution }),
      attempt(network, 'GeckoTerminal', 'pool swaps', signal, issues, async () => {
        const { body, receivedAt } = await gecko<{ data: Resource<GeckoTrade>[] }>(
          networks[network].gecko + '/pools/' + pool.toLowerCase() + '/trades',
          { group: 'markets', ttl: ttl.history, signal })
        return { trades: parseTrades(body?.data, base?.toLowerCase()), checkedAt: new Date(receivedAt).toISOString() }
      }),
    ])
    return { candles: ohlcv.data, trades, candlesFailed: !ohlcv.data, tradesFailed: !trades, issues: [...ohlcv.issues, ...issues] }
  }

  return { discover, pair, history, candles }
}
