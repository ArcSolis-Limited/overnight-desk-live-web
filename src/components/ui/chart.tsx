import { createContext, useContext, type CSSProperties, type ReactNode } from 'react'
import { ResponsiveContainer, Tooltip } from 'recharts'

type ChartConfig = Record<string, { label: string; color: string }>
const ChartContext = createContext<ChartConfig>({})

export function ChartContainer({ config, children }: {
  config: ChartConfig
  children: ReactNode
}) {
  const colors = Object.fromEntries(Object.entries(config).map(([key, item]) => ['--color-' + key, item.color]))
  return <ChartContext.Provider value={config}>
    <div data-slot="chart" className="portfolio-chart" style={colors as CSSProperties}>
      <ResponsiveContainer width="100%" height="100%">{children}</ResponsiveContainer>
    </div>
  </ChartContext.Provider>
}

export const ChartTooltip = Tooltip

export function ChartTooltipContent({ active, payload, formatTime, formatValue }: {
  active?: boolean
  payload?: ReadonlyArray<{ payload?: { at: number; value: number } }>
  formatTime: (value: number) => string
  formatValue: (value: number) => string
}) {
  const config = useContext(ChartContext)
  const point = payload?.[0]?.payload
  if (!active || !point) return null
  return <div data-slot="chart-tooltip" className="portfolio-tooltip">
    <strong>{formatTime(point.at)}</strong>
    <span><i aria-hidden="true"/>{config.value?.label} <b>{formatValue(point.value)}</b></span>
  </div>
}
