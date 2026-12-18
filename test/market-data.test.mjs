import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createMarketData, isNewPool, matchingWorkerHistory, mergeCandleWindows, mergeWorkerPools, parseCandles } from '../src/market-data.ts'
import { createMarketRequest } from '../src/market-request.mjs'

const pool = '0x' + '12'.repeat(20)
const base = '0x' + '23'.repeat(20)
const quote = '0x' + '34'.repeat(20)
const now = 1_800_000_000_000
const time = now / 1000
const dexPair = {
  chainId: 'ethereum', pairAddress: pool, priceUsd: '12.5', liquidity: { usd: 7000 },
  baseToken: { address: base, symbol: 'ABC' }, quoteToken: { address: quote, symbol: 'ETH' },
  txns: { m5: { buys: 3, sells: 2 } }, marketCap: 120_000, fdv: 160_000, volume: { h24: 43 },
  info: { imageUrl: 'https://images.example.test/pool.png' },
  pairCreatedAt: now - 180_000,
}
const geckoPool = { data: {
  attributes: { address: pool, name: 'Gecko pool', base_token_price_usd: '4', reserve_in_usd: '300', fdv_usd: '4000' },
  relationships: { base_token: { data: { id: 'eth_' + base } } },
} }
const json = (body, status = 200, headers) => Response.json(body, { status, headers })

test('discovery and pair snapshots use the official DEX Screener endpoints and preserve current metadata', async () => {
  const paths = []
  const service = createMarketData({ now: () => now, fetcher: async (input, request) => {
    const url = new URL(input)
    assert.equal(request.method, 'GET')
    if (url.host === 'api.geckoterminal.com') {
      assert.ok(url.pathname.endsWith('/new_pools'))
      return json({ data: [] })
    }
    assert.equal(url.host, 'api.dexscreener.com')
    paths.push(url.pathname)
    return json(url.pathname.startsWith('/token-pairs/') ? [dexPair, { ...dexPair, chainId: 'base' }] : { pairs: [dexPair] })
  } })
  const [discovery, snapshot, duplicate] = await Promise.all([service.discover('eth'), service.pair('eth', pool), service.pair('eth', pool.toUpperCase())])
  assert.equal(paths.length, 2)
  assert.match(paths[0], /^\/token-pairs\/v1\/ethereum\/0x/)
  assert.equal(paths[1], '/latest/dex/pairs/ethereum/' + pool)
  assert.deepEqual(snapshot, duplicate)
  assert.equal(discovery.data.length, 1)
  for (const row of [discovery.data[0], snapshot.data]) {
    assert.equal(row.provider, 'DEX Screener')
    assert.equal(row.liquidity, 7000)
    assert.equal(row.price, 12.5)
    assert.equal(row.fdv, 160_000)
    assert.equal(row.marketCap, 120_000)
    assert.equal(row.buys, 3)
    assert.equal(row.volumes.h24, 43)
    assert.equal(row.baseToken.address, base)
    assert.equal(row.image, dexPair.info.imageUrl)
  }
  await service.pair('eth', pool)
  assert.equal(paths.length, 2)
})

test('unindexed data uses GeckoTerminal, with DEX Screener supplying missing token images', async () => {
  const service = createMarketData({ now: () => now, fetcher: async input => {
    const url = new URL(input)
    if (url.pathname.startsWith('/tokens/')) {
      assert.equal(url.pathname, '/tokens/v1/ethereum/' + base)
      return json([dexPair])
    }
    if (url.host === 'api.dexscreener.com') return json({ pairs: [] })
    return json(geckoPool)
  } })
  const result = await service.pair('eth', pool)
  assert.equal(result.data.provider, 'GeckoTerminal')
  assert.equal(result.data.price, 4)
  assert.equal(result.data.liquidity, 300)
  assert.equal(result.data.image, dexPair.info.imageUrl)
  assert.deepEqual(result.issues, [])
  // A token endpoint may index the exact pair even if the direct lookup missed.
  assert.equal((await service.discover('eth')).data[0].provider, 'DEX Screener')
})

test('on 429, honor Retry-After and use GeckoTerminal without retrying DEX Screener before the deadline', async () => {
  let clock = now
  const issues = []
  const paths = []
  const service = createMarketData({
    now: () => clock, onIssue: issue => issues.push(issue),
    fetcher: async input => {
      const url = new URL(input)
      paths.push(url)
      if (url.host !== 'api.dexscreener.com') return json(geckoPool)
      return clock === now ? json({}, 429, { 'Retry-After': '75' }) : json({ pairs: [dexPair] })
    },
  })
  assert.equal((await service.pair('eth', pool)).data.provider, 'GeckoTerminal')
  assert.match(issues[0].message, /429/)
  assert.equal(issues[0].retryAt, now + 75_000)
  clock += 74_000
  await service.pair('eth', pool)
  assert.equal(paths.filter(url => url.pathname.includes('/latest/dex/pairs/')).length, 1)
  clock += 1_000
  assert.equal((await service.pair('eth', pool)).data.provider, 'DEX Screener')
})

test('deduplicated reads survive one subscriber abort, and cache keys isolate networks and expiry', async () => {
  let resolve
  let fired = 0
  let clock = now
  const transport = createMarketRequest({ provider: 'Test', origin: 'https://fixture.test', limits: { pair: 300 },
    now: () => clock, fetcher: () => {
      fired++
      return fired === 1 ? new Promise(done => { resolve = done }) : Promise.resolve(json({ fired }))
    } })
  const controller = new AbortController()
  const first = transport('/eth/pool', { group: 'pair', ttl: 500, signal: controller.signal })
  const second = transport('/eth/pool', { group: 'pair', ttl: 500 })
  controller.abort()
  resolve(json({ fired }))
  await assert.rejects(first, { name: 'AbortError' })
  assert.equal((await second).body.fired, 1)
  assert.equal((await transport('/eth/pool', { group: 'pair', ttl: 500 })).body.fired, 1)
  assert.equal((await transport('/base/pool', { group: 'pair', ttl: 500 })).body.fired, 2)
  clock += 500
  assert.equal((await transport('/eth/pool', { group: 'pair', ttl: 500 })).body.fired, 3)
})

test('endpoint budgets enforce 300 pair requests and 60 metadata requests per rolling minute', async () => {
  let clock = now
  let calls = 0
  const transport = createMarketRequest({ provider: 'Test', origin: 'https://fixture.test', limits: { pairs: 300, profiles: 60 },
    now: () => clock, fetcher: async () => { calls++; return json({}) } })
  await Promise.all([
    ...Array.from({ length: 300 }, (_, i) => transport('/pairs/' + i, { group: 'pairs', ttl: 0 })),
    ...Array.from({ length: 60 }, (_, i) => transport('/profiles/' + i, { group: 'profiles', ttl: 0 })),
  ])
  await assert.rejects(transport('/pairs/extra', { group: 'pairs', ttl: 0 }), { status: 429, retryAt: now + 60_000 })
  await assert.rejects(transport('/profiles/extra', { group: 'profiles', ttl: 0 }), { status: 429 })
  assert.equal(calls, 360)
  clock += 60_000
  await transport('/pairs/extra', { group: 'pairs', ttl: 0 })
  await transport('/profiles/extra', { group: 'profiles', ttl: 0 })
  assert.equal(calls, 362)
})

test('transient failures retry with exponential backoff, and a timeout covers a stalled response body', async () => {
  const delays = []
  let calls = 0
  const transport = createMarketRequest({ provider: 'Test', origin: 'https://fixture.test', limits: { pairs: 300 },
    sleep: async ms => { delays.push(ms) }, jitter: () => 0, timeout: 20,
    fetcher: async () => {
      calls++
      if (calls === 1) return json({}, 503)
      if (calls === 2) return { ok: true, json: () => new Promise(() => {}) }
      return json({ recovered: true })
    },
  })
  const keepAlive = setInterval(() => {}, 100)
  try {
    assert.deepEqual((await transport('/pairs', { group: 'pairs', ttl: 0 })).body, { recovered: true })
    assert.deepEqual(delays, [350, 700])
  } finally { clearInterval(keepAlive) }
})

test('OHLCV and actual swaps always use GeckoTerminal and backfill passes a strict time cursor', async () => {
  const endpoints = []
  const candle = [time - 300, 5, 8, 2, 4, 12]
  const previous = [time - 600, 4, 5, 3, 5, 6]
  const service = createMarketData({ now: () => now, fetcher: async input => {
    const url = new URL(input)
    endpoints.push(url)
    assert.equal(url.host, 'api.geckoterminal.com')
    if (url.pathname.endsWith('/trades')) return json({ data: [{ id: 'swap', attributes: {
      kind: 'sell', tx_hash: '0x' + '12'.repeat(32), block_timestamp: new Date(now - 1000).toISOString(),
      from_token_address: quote, to_token_address: base, to_token_amount: '4', price_to_in_usd: '12',
    } }] })
    assert.equal(url.searchParams.get('token'), base)
    return json({ data: { attributes: { ohlcv_list: url.searchParams.has('before_timestamp') ? [previous, candle] : [candle] } } })
  } })
  const history = await service.history('eth', pool, base)
  assert.deepEqual(history.candles.candles, [candle])
  assert.equal(history.trades.trades[0].side, 'buy')
  assert.equal(history.trades.trades[0].amount, 4)
  const earlier = await service.candles('eth', pool, { before: time - 301, base })
  assert.deepEqual(earlier.data.candles, [previous])
  assert.equal(endpoints.at(-1).searchParams.get('before_timestamp'), String(time - 301))
  assert.deepEqual(parseCandles([candle, [time - 1, 5, 2, 3, 4, 1], previous, candle], time), [previous, candle])
  assert.deepEqual(parseCandles([], time), [])
  assert.throws(() => parseCandles([[time + 1, 5, 8, 2, 4, 12]], time), /Invalid OHLCV/)
})

test('a refreshed 96-candle window keeps the candles joining backfill to live data', () => {
  const candle = (index, volume = 1) => [time + (index - 100) * 300, 5, 6, 4, 5, volume]
  const original = Array.from({ length: 96 }, (_, index) => candle(index + 1))
  const withBackfill = mergeCandleWindows([candle(0)], original)
  const refresh = Array.from({ length: 96 }, (_, index) => candle(index + 2, 2))

  const retained = mergeCandleWindows(withBackfill, refresh)
  assert.deepEqual(retained.map(row => row[0]), Array.from({ length: 98 }, (_, index) => candle(index)[0]))
  assert.deepEqual(retained.slice(0, 3), [candle(0), candle(1), candle(2, 2)])
})

test('worker history is reused only with matching token identity when a chart token is known', () => {
  const matching = { baseToken: base.toUpperCase(), checkedAt: new Date(now).toISOString() }
  const untagged = { checkedAt: matching.checkedAt }
  assert.equal(matchingWorkerHistory(matching, base), matching)
  assert.equal(matchingWorkerHistory(matching, quote), undefined)
  assert.equal(matchingWorkerHistory(untagged, base), undefined)
  assert.equal(matchingWorkerHistory(untagged), untagged)
})

test('one-minute history and backfill request native one-minute candles with separate cache entries', async () => {
  const calls = []
  const minute = [time - 60, 5, 9, 2, 4, 17]
  const fiveMinutes = [time - 300, 5, 11, 1, 8, 83]
  const olderMinute = [time - 120, 4, 6, 3, 5, 8]
  const service = createMarketData({ now: () => now, fetcher: async input => {
    const url = new URL(input)
    assert.equal(url.host, 'api.geckoterminal.com')
    calls.push(url)
    if (url.pathname.endsWith('/trades')) return json({ data: [] })
    const rows = url.searchParams.has('before_timestamp') ? [olderMinute]
      : url.searchParams.get('aggregate') === '1' ? [minute] : [fiveMinutes]
    return json({ data: { attributes: { ohlcv_list: rows } } })
  } })
  assert.deepEqual((await service.history('eth', pool)).candles.candles, [fiveMinutes])
  assert.deepEqual((await service.history('eth', pool, undefined, undefined, 1)).candles.candles, [minute])
  assert.deepEqual((await service.candles('eth', pool, { resolution: 1, before: time - 61 })).data.candles, [olderMinute])
  assert.deepEqual(calls.filter(url => url.pathname.includes('/ohlcv')).map(url => url.searchParams.get('aggregate')), ['5', '1', '1'])
  assert.equal(calls.filter(url => url.pathname.endsWith('/trades')).length, 1)
})

test('recent-pool discovery runs even when the wrapped-native token list succeeds and keeps Gecko-only new pairs', async () => {
  const newer = '0x' + '56'.repeat(32)
  const otherNew = '0x' + '78'.repeat(32)
  const otherBase = '0x' + 'ab'.repeat(20)
  const newTime = now - 120_000
  const calls = []
  const gecko = (address, tokenAddress, name, createdAt) => ({
    attributes: { address, name, base_token_price_usd: '4', reserve_in_usd: '1000', pool_created_at: new Date(createdAt).toISOString() },
    relationships: { base_token: { data: { id: 'eth_' + tokenAddress } } },
  })
  const service = createMarketData({ now: () => now, fetcher: async input => {
    const url = new URL(input)
    calls.push(url)
    if (url.host === 'api.geckoterminal.com') return json({ data: [
      gecko(newer, base, 'NEW / WETH', newTime),
      gecko(otherNew, otherBase, 'FRESH / ETH', now - 10_000),
    ] })
    if (url.pathname.startsWith('/token-pairs/')) return json([{ ...dexPair, pairCreatedAt: now - 3600_000 }])
    if (url.pathname.startsWith('/tokens/')) {
      assert.ok(url.pathname.includes(base))
      assert.ok(url.pathname.includes(otherBase))
      return json([{ ...dexPair, pairAddress: newer, pairCreatedAt: newTime }])
    }
    throw new Error('Unexpected endpoint')
  } })
  const { data, issues } = await service.discover('eth')
  assert.deepEqual(data.map(row => row.pool), [otherNew, newer, pool])
  assert.equal(data[0].provider, 'GeckoTerminal')
  assert.equal(data[1].provider, 'DEX Screener')
  assert.equal(data[1].price, 12.5)
  assert.deepEqual(issues, [])
  assert.equal(calls.length, 3)
})

test('selected fresh pool retains the identified token when DEX Screener reports the opposite orientation', async () => {
  const reversed = { ...dexPair, baseToken: dexPair.quoteToken, quoteToken: dexPair.baseToken }
  const service = createMarketData({ fetcher: async input => {
    const url = new URL(input)
    if (url.pathname.startsWith('/latest/dex/pairs')) return json({ pairs: [reversed] })
    if (url.host === 'api.geckoterminal.com') return json(geckoPool)
    return json([])
  } })
  const result = await service.pair('eth', pool, undefined, base)
  assert.equal(result.data.baseToken.address, base)
  assert.equal(result.data.price, 4)
})

test('worker-discovered pools remain visible alongside current provider pools and sort by creation time', () => {
  const fresh = '0x' + '99'.repeat(32)
  const staleWorker = { pool, name: 'Old', price: 1, liquidity: 20, age: 100_000, stage:'Watching' }
  const workerFresh = { pool:fresh, name:'New', price:0.02, liquidity:50, age:60, stage:'Pool too new' }
  const primary = { pool, name:'Old WETH', price:2, liquidity:100, createdAt: new Date(now-100_000_000).toISOString() }
  const result = mergeWorkerPools([primary], [staleWorker, workerFresh], new Date(now).toISOString())
  assert.deepEqual(result.map(row => row.pool), [fresh,pool])
  assert.equal(result[0].createdAt, new Date(now-60_000).toISOString())
  assert.equal(result[1].price, 2)
  assert.equal(result[1].stage, 'Watching')
})

test('new pool filter rejects older and undated pools', () => {
  assert.equal(isNewPool({ createdAt: new Date(now - 60_000).toISOString() }, now), true)
  assert.equal(isNewPool({ createdAt: new Date(now - 25 * 3600_000).toISOString() }, now), false)
  assert.equal(isNewPool({}, now), false)
})

test('all chains request new pools and exclude older seed pairs', async () => {
  for (const network of ['arc', 'base', 'bsc', 'eth', 'elysium', 'robinhood']) {
    const geckoPaths = []
    const service = createMarketData({ now: () => now, fetcher: async input => {
      const url = new URL(input)
      if (url.host === 'api.geckoterminal.com') {
        geckoPaths.push(url.pathname)
        return json({ data: [] })
      }
      return json([{ ...dexPair, chainId: network === 'eth' ? 'ethereum' : network === 'bsc' ? 'bsc' : network,
        pairCreatedAt: now - 2 * 86400_000 }])
    } })
    const result = await service.discover(network)
    assert.deepEqual(result.data, [])
    assert.equal(geckoPaths.length, 1)
    assert.ok(geckoPaths[0].endsWith('/new_pools'))
  }
})
