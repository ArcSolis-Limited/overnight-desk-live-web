import { Palette as PaletteIcon } from 'lucide-react'
import { useNotifications } from './notifications'
import { useEffect, useRef, useState, type ReactNode, type RefObject } from 'react'
import { Group, Panel, Separator, type GroupImperativeHandle, type Layout } from 'react-resizable-panels'
import { Button } from './ui'
import './desk-layout-controls.css'

const layoutKey = 'overnight-desk-splits'
const defaults = { columns: { market: 75, rail: 25 }, rows: { 'chart-pane': 65, 'activity-pane': 35 } }

function loadLayout(axis: keyof typeof defaults): Layout {
  try {
    const value = JSON.parse(localStorage.getItem(layoutKey + '-' + axis) ?? 'null')
    const keys = Object.keys(defaults[axis])
    if (value && Object.keys(value).length === keys.length &&
        keys.every(key => Number.isFinite(value[key]) && value[key] > 0 && value[key] < 100) &&
        Math.abs(keys.reduce((sum, key) => sum + value[key], 0) - 100) < 0.1) return value
  } catch { /* Use the default split if storage is unavailable. */ }
  return defaults[axis]
}

function saveLayout(axis: keyof typeof defaults, layout: Layout) {
  if (matchMedia("(max-width: 750px)").matches) return
  try { localStorage.setItem(layoutKey + '-' + axis, JSON.stringify(layout)) } catch {}
}

export type DeskLayoutRef = RefObject<GroupImperativeHandle | null>
export function resetDeskLayout(columns: DeskLayoutRef, rows: DeskLayoutRef) {
  columns.current?.setLayout(defaults.columns)
  rows.current?.setLayout(defaults.rows)
}

export function DeskPanes({ chart, activity, rail, columnGroup, rowGroup }: {
  chart: ReactNode; activity: ReactNode; rail: ReactNode; columnGroup: DeskLayoutRef; rowGroup: DeskLayoutRef
}) {
  const [columns] = useState(() => loadLayout('columns'))
  const [rows] = useState(() => loadLayout('rows'))
  return <Group groupRef={columnGroup} id="desk-columns" orientation="horizontal" className="desk-panes" defaultLayout={rail ? columns : undefined}
    onLayoutChanged={layout => { if (rail) saveLayout('columns', layout) }}>
    <Panel id="market" minSize="45%">
      <Group groupRef={rowGroup} id="desk-market-rows" orientation="vertical" className="desk-market-panes" defaultLayout={rows}
        onLayoutChanged={layout => saveLayout('rows', layout)}>
        <Panel id="chart-pane" minSize="220px">{chart}</Panel>
        <Separator className="desk-divider" aria-label="Resize chart and activity" />
        <Panel id="activity-pane" minSize="100px">{activity}</Panel>
      </Group>
    </Panel>
    {rail && <><Separator className="desk-divider" aria-label="Resize market workspace and desk controls" />
    <Panel id="rail" minSize="285px">
      <aside className="desk-control-pane" tabIndex={0} aria-label="Execution and desk controls">{rail}</aside>
    </Panel></>}
  </Group>
}

const colors = [
  ['background', 'Workspace background'], ['surface', 'Panel surfaces'], ['raised', 'Toolbars and headings'],
  ['control', 'Buttons and fields'], ['hover', 'Hover'], ['line', 'Dividers'], ['text', 'Text'],
  ['muted', 'Secondary text'], ['accent', 'Links and focus'], ['selected', 'Selected rows'],
  ['brand-green', 'Primary actions'], ['brand-yellow', 'Active chart controls'],
] as const
type ColorName = typeof colors[number][0]
type Palette = Partial<Record<ColorName, string>>
const validColor = /^#[0-9a-f]{6}$/i

function loadPalette(theme: string): Palette {
  try {
    const stored = JSON.parse(localStorage.getItem('overnight-desk-palette-' + theme) ?? '{}')
    return Object.fromEntries(colors.flatMap(([key]) =>
      typeof stored?.[key] === 'string' && validColor.test(stored[key]) ? [[key, stored[key]]] : []))
  } catch { return {} }
}

export function DeskAppearance({ theme, resetLayout }: { theme: 'light' | 'dark'; resetLayout?: () => void }) {
  const { notify } = useNotifications()
  const dialog = useRef<HTMLDialogElement>(null)
  const resets = useRef(new Set<string>())
  const [palette, setPalette] = useState<Palette>(() => loadPalette(theme))
  const [base, setBase] = useState<Palette>({})
  useEffect(() => {
    const root = document.documentElement
    const applied = colors.filter(([key]) => palette[key])
    for (const [key] of applied) root.style.setProperty('--' + key, palette[key]!)
    return () => { for (const [key] of applied) root.style.removeProperty('--' + key) }
  }, [palette])

  function open() {
    const root = document.documentElement
    const style = getComputedStyle(root)
    const values: Palette = {}
    for (const [key] of colors) {
      const value = style.getPropertyValue('--' + key).trim()
      if (validColor.test(value)) values[key] = value
    }
    setBase(values)
    dialog.current?.showModal()
  }

  function update(next: Palette) {
    setPalette(next)
    try { localStorage.setItem('overnight-desk-palette-' + theme, JSON.stringify(next)) } catch {}
  }

  return <>
    <Button type="button" className="desk-theme-launch" aria-label="Customize appearance" title="Customize appearance" onClick={open}><PaletteIcon size={14} aria-hidden="true"/></Button>
    <dialog ref={dialog} className="desk-theme-dialog" aria-labelledby="desk-theme-title" onClose={() => {
      if (resets.current.size) {
        notify('settings', 'Default ' + [...resets.current].join(' and ') + ' restored', { kind: 'success' })
        resets.current.clear()
      }
    }}>
      <header><h2 id="desk-theme-title">Customize colors</h2>
        <Button type="button" onClick={() => dialog.current?.close()}>Done</Button></header>
      <p>Changes apply immediately and are saved for the {theme} theme on this browser.</p>
      <div className="desk-color-fields">{colors.map(([key, label]) =>
        <label key={key}>{label}<input type="color" value={palette[key] ?? base[key] ?? '#000000'}
          onChange={event => update({ ...palette, [key]: event.target.value })}/></label>
      )}</div>
      <Button type="button" onClick={() => { update({}); resets.current.add('colors') }}>Reset colors</Button>
      {resetLayout && <Button type="button" onClick={() => { resetLayout(); resets.current.add('pane sizes') }}>Reset pane sizes</Button>}
    </dialog>
  </>
}
