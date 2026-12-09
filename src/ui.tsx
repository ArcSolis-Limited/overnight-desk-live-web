// React adapters for the shadcn/ui slots used by the paper desk.
import { forwardRef, type ComponentPropsWithoutRef, type ElementRef, type ElementType } from 'react'

function slot<T extends 'button' | 'section' | 'div' | 'h2' | 'p' | 'label' | 'input' | 'table' | 'thead' | 'tbody' | 'tr' | 'th' | 'td'>(tag: T, name: string) {
  return forwardRef<ElementRef<T>, ComponentPropsWithoutRef<T>>(({ className, ...props }, ref) => {
    const Slot = tag as ElementType
    return <Slot ref={ref} {...props} data-slot={name} className={className ? name + ' ' + className : name}/>
  })
}

export const Button = slot('button', 'button')
export const Card = slot('section', 'card')
export const CardHeader = slot('div', 'card-header')
export const CardTitle = slot('h2', 'card-title')
export const CardDescription = slot('p', 'card-description')
export const CardContent = slot('div', 'card-content')
export const Field = slot('div', 'field')
export const Label = slot('label', 'label')
export const Input = slot('input', 'input')
export const Table = slot('table', 'table')
export const TableHeader = slot('thead', 'table-header')
export const TableBody = slot('tbody', 'table-body')
export const TableRow = slot('tr', 'table-row')
export const TableHead = slot('th', 'table-head')
export const TableCell = slot('td', 'table-cell')
export const Toast = slot('div', 'desk-toast')

const themes = [['light', '☀'], ['dark', '☾'], ['system', '◫']] as const
export type ThemePreference = (typeof themes)[number][0]

export function ThemeSwitcher({ value, onChange }: { value: ThemePreference; onChange: (theme: ThemePreference) => void }) {
  return <div className="kibo-theme" role="group" aria-label="Display theme">
    {themes.map(([mode, icon]) => <Button type="button" key={mode} title={mode} aria-label={mode + ' theme'}
      aria-pressed={value === mode} onClick={() => onChange(mode)}>{icon}</Button>)}
  </div>
}
