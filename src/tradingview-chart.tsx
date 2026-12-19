import { useEffect, useRef } from 'react'
import { marketData } from './market-feed'
import type { Candle, MarketNetwork } from './market-data'

type Bar = { time: number; open: number; high: number; low: number; close: number; volume: number }
type Widget = { remove: () => void; onChartReady: (callback: () => void) => void; resetCache: () => void;
  headerReady: () => Promise<void>; createButton: (options: { align: 'left'; useTradingViewStyle: false }) => HTMLElement;
  subscribe: (event: string, callback: () => void) => void; save: () => Promise<object>;
  activeChart: () => { setResolution: (value: string, callback?: () => void) => void;
    resetData: () => void;
    onIntervalChanged: () => { subscribe: (context: null, callback: (value: string) => void) => void } } }
type TradingViewGlobal = { widget: new (options: Record<string, unknown>) => Widget }
declare global { interface Window { TradingView?: TradingViewGlobal } }

let libraryPromise: Promise<void> | undefined
function loadLibrary() {
  if (window.TradingView) return Promise.resolve()
  // Reset promise if previous attempt failed
  if (libraryPromise === undefined) {
    libraryPromise = new Promise<void>((resolve, reject) => {
      const script = document.createElement('script')
      script.src = '/charting_library/charting_library.standalone.js'
      script.onload = () => resolve()
      script.onerror = () => { libraryPromise = undefined; reject(new Error('TradingView library failed to load')) }
      document.head.appendChild(script)
    })
  }
  return libraryPromise
}

const resolutions = ['1', '5', '15', '30', '60']
function bar([time, open, high, low, close, volume]: Candle, multiplier: number): Bar {
  return { time: time * 1000, open: open * multiplier, high: high * multiplier,
    low: low * multiplier, close: close * multiplier, volume }
}

export function TradingViewChart({ network, pool, base, symbol, theme, measure, selectedMeasure, onMeasure, marketCapAvailable, multiplier, interval, onInterval, cachedCandles, cachedResolution }: {
  network: MarketNetwork; pool: string; base?: string; symbol: string; theme: 'light' | 'dark';
  measure: 'price' | 'cap'; multiplier: number; interval: number; onInterval: (value: 1 | 5 | 15 | 30 | 60) => void;
  selectedMeasure: 'price' | 'cap'; onMeasure: (value: 'price' | 'cap') => void; marketCapAvailable: boolean
  cachedCandles?: Candle[]; cachedResolution: 1 | 5
}) {
  const host = useRef<HTMLDivElement>(null)
  const widget = useRef<Widget | null>(null)
  const intervalRef = useRef(interval)
  const onIntervalRef = useRef(onInterval)
  onIntervalRef.current = onInterval
  const measureRef = useRef({ selectedMeasure, onMeasure, marketCapAvailable })
  measureRef.current = { selectedMeasure, onMeasure, marketCapAvailable }
  const toolbarButton = useRef<HTMLElement | null>(null)
  const updateMeasureButton = () => {
    const button = toolbarButton.current
    if (!button) return
    const { selectedMeasure, marketCapAvailable } = measureRef.current
    for (const choice of button.querySelectorAll<HTMLButtonElement>('[data-measure]')) {
      const active = choice.dataset.measure === selectedMeasure
      choice.style.color = active ? '#5271ff' : 'inherit'
      choice.setAttribute('aria-pressed', String(active))
    }
    button.title = marketCapAvailable ? 'Switch between Price and Market Cap (USD)' : 'Market cap unavailable for this pool. Chart shows price.'
  }
  useEffect(updateMeasureButton, [selectedMeasure, marketCapAvailable])
  const cacheRef = useRef({ candles: cachedCandles, resolution: cachedResolution })
  cacheRef.current = { candles: cachedCandles, resolution: cachedResolution }
  const cacheLoaded = useRef(Boolean(cachedCandles?.length))

  useEffect(() => {
    const w = widget.current
    if (!cacheLoaded.current && cachedCandles?.length && w) {
      cacheLoaded.current = true
      try {
        w.resetCache?.()
        w.activeChart?.()?.resetData?.()
      } catch { /* widget may have been disposed */ }
    }
  }, [cachedCandles])

  useEffect(() => {
    if (!host.current) return
    let closed = false
    const subscriptions = new Map<string, ReturnType<typeof setInterval>>()
    const ticker = `${network.toUpperCase()}:${pool.toLowerCase()}-${measure}`
    const storageKey = `overnight-tradingview:${ticker}`
    const lastHistory = new Map<string, number>()
    const datafeed = {
      onReady: (callback: (config: object) => void) => setTimeout(() => callback({ supported_resolutions: resolutions }), 0),
      searchSymbols: (_input: string, _exchange: string, _type: string, callback: (results: unknown[]) => void) => setTimeout(() => callback([]), 0),
      resolveSymbol: (name: string, resolve: (info: object) => void, error: (reason: string) => void) => setTimeout(() => {
        if (name !== ticker) { error('unknown_symbol'); return }
        resolve({ name: symbol, ticker, description: `${symbol} on ${network}`, type: 'crypto', session: '24x7',
          exchange: network.toUpperCase(), listed_exchange: network.toUpperCase(), timezone: 'Etc/UTC',
          format: 'price', pricescale: 100000000, minmov: 1, has_intraday: true,
          intraday_multipliers: ['1', '5'], supported_resolutions: resolutions, volume_precision: 4,
          data_status: 'streaming' })
      }, 0),
      getBars: async (_info: unknown, resolution: string, period: { to: number; countBack: number },
        done: (bars: Bar[], meta: { noData: boolean }) => void, fail: (reason: string) => void) => {
        try {
          const native = resolution === '1' ? 1 : 5
          const cached = cacheRef.current
          const available = cached.resolution === native ? cached.candles?.filter(row => row[0] < period.to) ?? [] : []
          if (available.length && period.to > available[0][0]) {
            const bars = available.slice(-period.countBack).map(row => bar(row, multiplier))
            lastHistory.set(resolution, bars[bars.length - 1].time)
            setTimeout(() => done(bars, { noData: false }), 0)
            return
          }
          const collected = new Map<number, Bar>()
          let before = period.to
          let exhausted = false
          for (let page = 0; page < 3 && collected.size < period.countBack; page++) {
            const result = await marketData.candles(network, pool, { base, resolution: native,
              ...(page === 0 && period.to > Date.now() / 1000 - 60 ? {} : { before: before - 1 }) })
            if (!result.data) throw new Error(result.issues.map(issue => issue.message).join(', ') || 'OHLCV unavailable')
            const rows = result.data.candles.filter(candle => candle[0] < period.to && candle[0] < before)
            if (!rows.length) { exhausted = true; break }
            for (const candle of rows) collected.set(candle[0], bar(candle, multiplier))
            const oldest = Math.min(...rows.map(row => row[0]))
            if (oldest >= before) { exhausted = true; break }
            before = oldest
            if (rows.length < 96) { exhausted = true; break }
          }
          const bars = [...collected.values()].sort((a, b) => a.time - b.time)
          if (bars.length) lastHistory.set(resolution, bars[bars.length - 1].time)
          setTimeout(() => done(bars, { noData: exhausted }), 0)
        } catch (cause) { setTimeout(() => fail(cause instanceof Error ? cause.message : 'OHLCV unavailable'), 0) }
      },
      subscribeBars: (_info: unknown, resolution: string, update: (bar: Bar) => void, guid: string) => {
        const native = resolution === '1' ? 1 : 5
        let latest = lastHistory.get(resolution) ?? 0
        const poll = async () => {
          const result = await marketData.candles(network, pool, { base, resolution: native })
          const rows = result.data?.candles ?? []
          for (const row of rows) if (row[0] * 1000 > latest) {
            latest = row[0] * 1000
            update(bar(row, multiplier))
          }
        }
        void poll()
        subscriptions.set(guid, setInterval(() => { void poll() }, native === 1 ? 30_000 : 60_000))
      },
      unsubscribeBars: (guid: string) => { clearInterval(subscriptions.get(guid)); subscriptions.delete(guid) },
    }
    void loadLibrary().then(() => {
      if (closed || !host.current || !window.TradingView) return
      let saved: object | undefined
      try { saved = JSON.parse(localStorage.getItem(storageKey) ?? 'null') ?? undefined } catch { /* Private browsing may disable storage. */ }
      widget.current = new window.TradingView.widget({ container: host.current, library_path: '/charting_library/',
        datafeed, symbol: ticker, interval: String(intervalRef.current), locale: 'en', timezone: 'Etc/UTC',
        autosize: true, theme: theme === 'dark' ? 'dark' : 'light', saved_data: saved, auto_save_delay: 5,
        favorites: { intervals: resolutions },
        enabled_features: ['study_templates', 'save_chart_properties_to_local_storage', 'items_favoriting'],
        disabled_features: ['header_symbol_search', 'header_compare'],
        overrides: { 'paneProperties.backgroundType': 'solid',
          'paneProperties.background': theme === 'dark' ? '#15171a' : '#ffffff' } })
      const chartWidget = widget.current
      void chartWidget.headerReady().then(() => {
        if (closed || widget.current !== chartWidget) return
        const button = chartWidget.createButton({ align: 'left', useTradingViewStyle: false })
        toolbarButton.current = button
        button.setAttribute('aria-label', 'Price / MCap')
        button.setAttribute('role', 'group')
        button.style.whiteSpace = 'nowrap'
        const doc = button.ownerDocument
        const choice = (value: 'price' | 'cap', label: string) => {
          const control = doc.createElement('button')
          control.type = 'button'
          control.dataset.measure = value
          control.textContent = label
          control.style.cssText = 'background:none;border:0;padding:0;color:inherit;font:inherit;cursor:pointer;'
          control.addEventListener('click', () => measureRef.current.onMeasure(value))
          return control
        }
        button.replaceChildren(choice('price', 'Price'), doc.createTextNode(' / '), choice('cap', 'MCap'))
        updateMeasureButton()
      }).catch(error => { if (!closed) console.warn('[chart] toolbar unavailable', error) })
      chartWidget.onChartReady(() => {
        const w = widget.current
        if (closed || w !== chartWidget) return
        if (!cacheLoaded.current && cacheRef.current.candles?.length) {
          cacheLoaded.current = true
          try {
            w.resetCache?.()
            w.activeChart?.()?.resetData?.()
          } catch { /* widget may have been disposed */ }
        }
        try {
          w.activeChart?.()?.onIntervalChanged?.()?.subscribe?.(null, value => {
            const parsed = Number(value)
            if (parsed === 1 || parsed === 5 || parsed === 15 || parsed === 30 || parsed === 60) {
              intervalRef.current = parsed
              onIntervalRef.current(parsed)
            }
          })
          w.subscribe?.('onAutoSaveNeeded', () => {
            void w.save?.()?.then(state => {
              try { localStorage.setItem(storageKey, JSON.stringify(state)) } catch { /* Storage is optional. */ }
            })
          })
        } catch { /* widget methods may not be available */ }
      })
    }).catch(error => {
      if (!closed) console.warn('[chart]', error)
    })
    return () => {
      closed = true
      toolbarButton.current = null
      for (const timer of subscriptions.values()) clearInterval(timer)
      try { widget.current?.remove() } catch { /* widget may already be disposed */ }
      widget.current = null
    }
  }, [network, pool, base, symbol, theme, measure, multiplier])

  useEffect(() => {
    const w = widget.current
    if (w && interval !== intervalRef.current) {
      try {
        w.activeChart?.()?.setResolution?.(String(interval))
      } catch { /* widget may have been disposed */ }
    }
    intervalRef.current = interval
  }, [interval])
  return <div ref={host} className="pool-chart tradingview-chart" aria-label={`${symbol} TradingView advanced chart`} />
}
