import { useEffect, useId, useState } from 'react'
import { CartesianGrid, Line, LineChart, XAxis, YAxis } from 'recharts'
import { ChartContainer, ChartTooltip, ChartTooltipContent } from './components/ui/chart'
import { deskRequest } from './desk-api'

const ranges = {
  Days: 7,
  Weeks: 28,
  Months: 180,
  Years: 1826,
} as const
const usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' })
const shortUsd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', notation: 'compact', maximumFractionDigits: 1 })
const date = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' })
type Snapshot = { recordedAt: string; totalUsd: number }

export function Portfolio() {
  const [range, setRange] = useState<keyof typeof ranges>('Months')
  const [scale, setScale] = useState<'zero' | 'auto'>('zero')
  const [extent, setExtent] = useState('')
  const [snapshots, setSnapshots] = useState<Snapshot[]>([])
  const [status, setStatus] = useState('Loading portfolio…')
  const [busy, setBusy] = useState(false)
  const labelId = useId()

  async function load(refresh: boolean, signal?: AbortSignal) {
    setBusy(true)
    setStatus('')
    let unavailable = ''
    try {
      if (refresh) {
        try {
          await deskRequest(undefined, { action: 'capture-portfolio' }, signal)
        } catch (error) {
          unavailable = error instanceof Error ? error.message : 'Portfolio valuation is unavailable.'
        }
      }
      const found: Snapshot[] = []
      let cursor: string | undefined
      const cutoff = Date.now() - ranges[range] * 86_400_000
      do {
        const query = new URLSearchParams({ section: 'portfolio' })
        if (cursor) query.set('cursor', cursor)
        const page = await deskRequest<{ records: Snapshot[]; cursor?: string }>(query, undefined, signal)
        found.push(...page.records.filter(record => Date.parse(record.recordedAt) >= cutoff))
        cursor = page.records.some(record => Date.parse(record.recordedAt) < cutoff) ? undefined : page.cursor
      } while (cursor && !signal?.aborted)
      if (!signal?.aborted) { setSnapshots(found); setStatus(unavailable) }
    } catch (error) {
      if (!signal?.aborted) setStatus(error instanceof Error ? error.message : 'Portfolio history is unavailable.')
    } finally { if (!signal?.aborted) setBusy(false) }
  }

  useEffect(() => {
    const abort = new AbortController()
    void load(true, abort.signal)
    return () => abort.abort()
  }, [range])

  const points = snapshots.map(row => ({ at: Date.parse(row.recordedAt), value: row.totalUsd })).sort((a, b) => a.at - b.at)
  const latest = points.at(-1)
  const to = Date.now()
  const from = to - ranges[range] * 86_400_000
  const upper = Number(extent)
  const domain: [number | 'dataMin', number | 'auto'] = [scale === 'zero' ? 0 : 'dataMin', upper > 0 ? upper : 'auto']

  return <section className="wallet-panel" aria-labelledby={labelId}>
    <h2 id={labelId}>Portfolio value</h2>
    <div className="user-desk-form">
      <label>Time range (Y)<select value={range} onChange={event => setRange(event.target.value as keyof typeof ranges)}>
        {Object.entries({ Days: '7 days', Weeks: '4 weeks', Months: '6 months', Years: '5 years' }).map(([key, title]) => <option key={key} value={key}>{title}</option>)}
      </select></label>
      <label>Dollar scale (X)<select value={scale} onChange={event => setScale(event.target.value as 'zero' | 'auto')}>
        <option value="zero">Start at $0</option><option value="auto">Fit data</option>
      </select></label>
      <label>Maximum USD<input type="number" min="0" inputMode="decimal" value={extent} placeholder="Automatic" onChange={event => setExtent(event.target.value)}/></label>
      <button type="button" disabled={busy} onClick={() => void load(true)}>Refresh</button>
    </div>
    {latest && <p><strong>{usd.format(latest.value)}</strong> <small>{date.format(latest.at)}</small></p>}
    {status && <p role="status">{status}</p>}
    {points.length ? <ChartContainer config={{ value: { label: 'Portfolio value', color: 'var(--accent)' } }}>
      <LineChart data={points} layout="vertical" margin={{ left: 10, right: 24, top: 20, bottom: 8 }} accessibilityLayer>
        <CartesianGrid stroke="var(--line)" strokeDasharray="3 4"/>
        <XAxis type="number" dataKey="value" domain={domain} tickFormatter={value => shortUsd.format(value)} allowDataOverflow={upper > 0}/>
        <YAxis type="number" dataKey="at" domain={[from, to]} tickFormatter={value => new Date(value).toLocaleDateString()} width={74}/>
        <ChartTooltip cursor={{ stroke: 'var(--muted)' }} filterNull={false}
          content={<ChartTooltipContent formatTime={value => date.format(value)} formatValue={value => usd.format(value)}/>}/>
        <Line type="linear" dataKey="value" stroke="var(--color-value)" strokeWidth={2} dot={points.length < 12} activeDot={{r: 5}} isAnimationActive={false}/>
      </LineChart>
    </ChartContainer> : !busy && <p>No portfolio snapshots in this range.</p>}
    <small>Daily snapshots include supported native balances. History starts when a valuation is first captured.</small>
  </section>
}
