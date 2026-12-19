// React adapters for the shadcn/ui slots used by the paper desk.
import { forwardRef, useId, useRef, useState, type ComponentPropsWithoutRef, type ElementRef, type ElementType, type ReactNode } from 'react'

function slot<T extends 'button' | 'section' | 'div' | 'h2' | 'p' | 'label' | 'input' | 'table' | 'thead' | 'tbody' | 'tr' | 'th' | 'td'>(tag: T, name: string) {
  return forwardRef<ElementRef<T>, ComponentPropsWithoutRef<T>>(({ className, ...props }, ref) => {
    const Slot = tag as ElementType
    return <Slot ref={ref} {...props} data-slot={name} className={className ? name + ' ' + className : name}/>
  })
}

export const Button = slot('button', 'button')
export const Card = slot('section', 'card')
export function ResizableCard({ resizeId, minHeight = 130, resizeFrom = 'bottom', className, style, children, ...props }:
  ComponentPropsWithoutRef<'section'> & { resizeId: string; minHeight?: number; resizeFrom?: 'top' | 'bottom' }) {
  const key = 'overnight-live-panel-' + resizeId
  const panel = useRef<HTMLElement>(null)
  const drag = useRef<{ y: number; height: number } | null>(null)
  const [height, setHeight] = useState<number>()
  const [initialHeight] = useState(() => {
    try {
      const saved = Number(localStorage.getItem(key))
      return saved >= minHeight && saved <= 1400 ? saved : undefined
    } catch { return undefined }
  })
  const activeHeight = height ?? initialHeight
  const direction = resizeFrom === 'top' ? -1 : 1
  function resize(next: number) {
    const value = Math.max(minHeight, Math.min(1400, Math.round(next)))
    setHeight(value)
    try { localStorage.setItem(key, String(value)) } catch { /* This session still updates. */ }
  }
  const grip = <span className="panel-grip" role="separator" aria-label={'Resize ' + resizeId + ' panel'} aria-orientation="horizontal"
      aria-valuemin={minHeight} aria-valuemax={1400} aria-valuenow={activeHeight} tabIndex={0}
      onPointerDown={event => {
        if (event.button !== 0) return
        drag.current = { y: event.clientY, height: panel.current?.offsetHeight ?? minHeight }
        event.currentTarget.setPointerCapture(event.pointerId)
      }}
      onPointerMove={event => { if (drag.current) resize(drag.current.height + direction * (event.clientY - drag.current.y)) }}
      onLostPointerCapture={() => { drag.current = null }}
      onKeyDown={event => {
        const delta = event.key === 'ArrowDown' ? 24 : event.key === 'ArrowUp' ? -24 : 0
        if (!delta && event.key !== 'Home' && event.key !== 'End') return
        event.preventDefault()
        resize(event.key === 'Home' ? minHeight : event.key === 'End' ? 1400 : (panel.current?.offsetHeight ?? minHeight) + direction * delta)
      }}/>
  return <Card {...props} ref={panel} className={'resizable-card ' + (className ?? '')} style={{ ...style, height: activeHeight }}>
    {resizeFrom === 'top' && grip}
    <div className="resizable-card-body">{children}</div>
    {resizeFrom === 'bottom' && grip}
  </Card>
}

export const CardHeader = slot('div', 'card-header')
export const CardTitle = slot('h2', 'card-title')
export const CardDescription = slot('p', 'card-description')
export const CardContent = slot('div', 'card-content')
export const Field = slot('div', 'field')
export const Label = slot('label', 'label')
export const Input = slot('input', 'input')

type NativeSelectProps = Omit<ComponentPropsWithoutRef<'select'>, 'children'> & {
  label?: string
  description?: string
  error?: string
  hint?: string
  icon?: ReactNode
  children: ReactNode
}

export const NativeSelect = forwardRef<HTMLSelectElement, NativeSelectProps>(function NativeSelect(
  { label, description, error, hint, icon, id: idProp, className, children, ...props }, ref
) {
  const generatedId = useId()
  const id = idProp ?? generatedId
  const describedBy = [
    description ? `${id}-description` : '',
    error ? `${id}-error` : '',
    hint ? `${id}-hint` : '',
  ].filter(Boolean).join(' ') || undefined
  return (
    <div className="native-select-field">
      {(label || icon) && <div className="native-select-label-row">
        {icon && <span className="native-select-icon">{icon}</span>}
        {label && <label className="native-select-label" htmlFor={id}>{label}</label>}
      </div>}
      {description && <p className="native-select-description" id={`${id}-description`}>{description}</p>}
      <select ref={ref} id={id} className={'native-select ' + (className ?? '')}
        aria-invalid={error ? true : undefined} aria-describedby={describedBy} {...props}>
        {children}
      </select>
      {error
        ? <p className="native-select-error" id={`${id}-error`} role="alert">{error}</p>
        : hint ? <p className="native-select-hint" id={`${id}-hint`}>{hint}</p> : null}
    </div>
  )
})

export const Table = slot('table', 'table')
export const TableHeader = slot('thead', 'table-header')
export const TableBody = slot('tbody', 'table-body')
export const TableRow = slot('tr', 'table-row')
export const TableHead = slot('th', 'table-head')
export const TableCell = slot('td', 'table-cell')

type ProgressTone = 'default' | 'success' | 'warning' | 'danger'

export function Progress({ value, max = 100, label, valueLabel, tone = 'default', className, ...props }:
  Omit<ComponentPropsWithoutRef<'div'>, 'children'> & {
    value: number | null
    max?: number
    label: string
    valueLabel?: string
    tone?: ProgressTone
  }) {
  const safe = value === null || Number.isNaN(value) ? null : Math.min(max, Math.max(0, value))
  const state = safe === null ? 'indeterminate' : safe >= max ? 'complete' : safe === 0 && tone === 'danger' ? 'failed' : 'active'
  const text = valueLabel ?? (safe === null ? 'Indeterminate' : `${Math.round(safe)}% complete`)
  return <div className={'progress ' + (className ?? '')}
    role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={max}
    aria-valuenow={safe ?? undefined} aria-valuetext={text}
    aria-busy={safe === null || undefined} data-tone={tone} data-state={state} {...props}>
    <span className="progress-track" aria-hidden="true">
      <span className="progress-fill" style={{ width: `${safe === null ? 35 : (safe / max) * 100}%` }} />
    </span>
    <span className="progress-value" aria-hidden="true">{safe === null ? '—' : `${Math.round(safe)}%`}</span>
  </div>
}

export type TraceState = 'done' | 'current' | 'pending' | 'error'

export type TraceStep = {
  label: string
  state: TraceState
  time?: string
  dateTime?: string
  description?: string
}

const traceMarker: Record<TraceState, string> = { done: '✓', current: '●', pending: '○', error: '!' }

const traceText: Record<TraceState, string> = { done: 'Completed', current: 'In progress', pending: 'Pending', error: 'Failed' }

export function Trace({ steps, label, className, ...props }:
  Omit<ComponentPropsWithoutRef<'ol'>, 'children'> & { steps: TraceStep[]; label: string }) {
  return <ol className={'trace ' + (className ?? '')} aria-label={label} {...props}>
    {steps.map((step, index) => (
      <li key={step.label + ':' + index}
        className={'trace-step trace-' + step.state}
        aria-current={step.state === 'current' ? 'step' : undefined}>
        <span className="trace-marker" aria-hidden="true">{traceMarker[step.state]}</span>
        <span className="sr-only">{traceText[step.state]}</span>
        <span className="trace-body">
          <span className="trace-head">
            <span className="trace-label">{step.label}</span>
            {step.time && <time className="trace-time" dateTime={step.dateTime}>{step.time}</time>}
          </span>
          {step.description && <span className="trace-description">{step.description}</span>}
        </span>
      </li>
    ))}
  </ol>
}

const themes = [['light', '☀'], ['dark', '☾'], ['system', '◫']] as const
export type ThemePreference = (typeof themes)[number][0]

export function ThemeSwitcher({ value, onChange }: { value: ThemePreference; onChange: (theme: ThemePreference) => void }) {
  return <div className="kibo-theme" role="group" aria-label="Display theme">
    {themes.map(([mode, icon]) => <Button type="button" key={mode} title={mode} aria-label={mode + ' theme'}
      aria-pressed={value === mode} onClick={() => onChange(mode)}>{icon}</Button>)}
  </div>
}

export function Switch({ checked, onChange, disabled, label, id }: {
  checked: boolean; onChange: (next: boolean) => void; disabled?: boolean; label: string; id?: string
}) {
  return <button id={id} type="button" role="switch" aria-checked={checked} aria-label={label}
    disabled={disabled} onClick={() => { if (!disabled) onChange(!checked) }}
    className={'switch' + (checked ? ' switch-on' : '')}>
    <span className="switch-track" aria-hidden="true"><span className="switch-thumb"/></span>
  </button>
}

export { Separator } from './components/ui/separator'
