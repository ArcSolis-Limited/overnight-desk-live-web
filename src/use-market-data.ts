import { useEffect, useRef, useState } from 'react'
import { marketData } from './market-feed'
import type { Candle, FeedIssue, MarketNetwork, Pool, PoolDetails } from './market-data'

function useFeedPoll(refresh: (signal: AbortSignal) => Promise<void>, interval: number, key: string, revision: number) {
  const latest = useRef(refresh)
  latest.current = refresh
  useEffect(() => {
    if (!key) return
    const controller = new AbortController()
    const load = latest.current
    let timer: ReturnType<typeof setTimeout>
    async function poll() {
      try { await load(controller.signal) }
      catch (error) { if (!controller.signal.aborted) console.warn('[market-data] refresh failed', error) }
      finally { if (!controller.signal.aborted) timer = setTimeout(poll, interval) }
    }
    void poll()
    return () => { controller.abort(); clearTimeout(timer) }
  }, [interval, key, revision])
}

export function useMarketDiscovery(network: MarketNetwork, revision: number) {
  const [feeds, setFeeds] = useState<Partial<Record<MarketNetwork, { rows: Pool[]; issues: FeedIssue[]; failed: boolean }>>>({})
  useFeedPoll(async signal => {
    const { data, issues } = await marketData.discover(network, signal)
    if (signal.aborted) return
    setFeeds(previous => ({ ...previous, [network]: {
      rows: data.length ? data : previous[network]?.rows ?? [], issues, failed: !data.length,
    } }))
  }, 120_000, network, revision)
  return feeds[network]
}

export function useMarketPair(network: MarketNetwork, pool: string | undefined, revision: number) {
  const key = pool ? network + ':' + pool : ''
  const [snapshot, setSnapshot] = useState<{ key: string; row?: Pool; issues: FeedIssue[]; failed: boolean }>()
  useFeedPoll(async signal => {
    if (!pool) return
    const { data, issues } = await marketData.pair(network, pool, signal)
    if (signal.aborted) return
    setSnapshot(previous => ({
      key, row: data ?? (previous?.key === key ? previous.row : undefined), issues, failed: !data,
    }))
  }, 30_000, key, revision)
  return snapshot?.key === key ? snapshot : undefined
}

export function useMarketHistory(network: MarketNetwork, pool: string | undefined, base: string | undefined, revision: number) {
  const key = pool ? [network, pool, base].join(':') : ''
  const [snapshot, setSnapshot] = useState<{ key: string; detail: PoolDetails }>()
  const [backfill, setBackfill] = useState<{ key: string; rows: Candle[]; busy: boolean; ended?: boolean; failed?: boolean; issues: FeedIssue[] }>()
  const request = useRef<AbortController>()
  useEffect(() => () => request.current?.abort(), [key])
  useFeedPoll(async signal => {
    if (!pool) return
    const detail = await marketData.history(network, pool, base, signal)
    if (signal.aborted) return
    setSnapshot(previous => {
      const last = previous?.key === key ? previous.detail : undefined
      return { key, detail: {
        ...detail,
        candles: detail.candles?.candles.length ? detail.candles : last?.candles,
        trades: detail.trades ?? last?.trades,
        candlesFailed: detail.candlesFailed || Boolean(!detail.candles?.candles.length && last?.candles),
      } }
    })
  }, 120_000, key, revision)

  const details = snapshot?.key === key ? snapshot.detail : undefined
  const older = backfill?.key === key ? backfill : undefined
  const newest = details?.candles
  const candles = newest && older?.rows.length ? {
    ...newest,
    candles: [...new Map([...older.rows, ...newest.candles].map(row => [row[0], row])).values()].sort((a, b) => a[0] - b[0]),
  } : newest

  async function loadEarlier() {
    const oldest = candles?.candles[0]?.[0]
    if (!pool || !oldest || older?.busy || older?.ended || (request.current && !request.current.signal.aborted)) return
    const controller = new AbortController()
    request.current = controller
    const rows = older?.rows ?? []
    setBackfill({ key, rows, busy: true, issues: [] })
    try {
      const { data, issues } = await marketData.candles(network, pool, { base, before: oldest - 1, signal: controller.signal })
      if (controller.signal.aborted) return
      const page = data?.candles ?? []
      setBackfill({ key, rows: [...page, ...rows], busy: false, ended: Boolean(data && !page.length), failed: !data, issues })
    } catch {
      if (!controller.signal.aborted) setBackfill({ key, rows, busy: false, failed: true, issues: [] })
    } finally {
      if (request.current === controller) request.current = undefined
    }
  }

  return { details, candles, older, loadEarlier }
}
