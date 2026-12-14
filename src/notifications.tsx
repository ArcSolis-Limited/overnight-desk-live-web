import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react'
import * as Popover from '@radix-ui/react-popover'
import { Toast, ToastAction, ToastClose, ToastDescription, ToastProvider, ToastTitle, ToastViewport } from './components/ui/toast'
import './notifications.css'

const categories = {
  wallet: 'Wallet activity',
  live: 'Live data',
  watch: 'Watchlist alerts',
  bot: 'Bot alerts',
  settings: 'Settings',
} as const
type Category = keyof typeof categories
type Preferences = Record<Category, boolean>
type NoticeOptions = {
  id?: string
  description?: string
  kind?: 'success' | 'error' | 'loading' | 'info'
  persistent?: boolean
  history?: boolean
  action?: { label: string; onClick: () => void }
}
type ActiveToast = NoticeOptions & { key: string; revision: number; text: string; category: Category }
type Entry = { id: number; text: string; description?: string }
const historyKey = 'overnight-notification-history'
const preferenceKey = 'overnight-notification-preferences'

function readPreferences(): Preferences {
  const defaults = { wallet: true, live: true, watch: false, bot: true, settings: true }
  try {
    const saved = JSON.parse(localStorage.getItem(preferenceKey) ?? 'null')
    if (saved) {
      for (const key of Object.keys(defaults) as Category[]) {
        if (typeof saved[key] === 'boolean') defaults[key] = saved[key]
      }
    } else if (localStorage.getItem('overnight-live-toasts') === 'off') {
      for (const key of Object.keys(defaults) as Category[]) defaults[key] = false
    }
  } catch {}
  return defaults
}

const NotificationContext = createContext<{
  preferences: Preferences
  change: (key: Category, value: boolean) => void
  history: Entry[]
  notify: (category: Category, text: string, options?: NoticeOptions) => void
} | null>(null)
function readHistory(): Entry[] {
  try {
    const value = JSON.parse(sessionStorage.getItem(historyKey) ?? '[]')
    return Array.isArray(value) ? value : []
  } catch { return [] }
}

export function clearNotificationHistory() {
  try { sessionStorage.removeItem(historyKey) } catch {}
}

let nextToast = 0
let nextEntry = readHistory()[0]?.id ?? 0

export function Notifications({ children }: { children: ReactNode }) {
  const [preferences, setPreferences] = useState(readPreferences)
  const [active, setActive] = useState<ActiveToast[]>([])
  const [history, setHistory] = useState(readHistory)
  useEffect(() => {
    try { sessionStorage.setItem(historyKey, JSON.stringify(history)) } catch {}
  }, [history])
  function change(key: Category, value: boolean) {
    const next = { ...preferences, [key]: value }
    setPreferences(next)
    if (!value) setActive(previous => previous.filter(item => item.category !== key))
    try { localStorage.setItem(preferenceKey, JSON.stringify(next)) } catch {}
  }

  const notify = useCallback((category: Category, text: string, options: NoticeOptions = {}) => {
    if (options.history) {
      const entry = { id: ++nextEntry, text, description: options.description }
      setHistory(previous => [entry, ...previous].slice(0, 30))
    }
    if (!readPreferences()[category]) return
    const revision = ++nextToast
    const key = options.id ?? String(revision)
    const item = { ...options, key, revision, text, category }
    setActive(previous => [...previous.filter(toast => toast.key !== key).slice(-2), item])
  }, [])

  return <NotificationContext.Provider value={{ preferences, change, history, notify }}>
    <ToastProvider swipeDirection="right" duration={4500}>
      {children}
      {active.map(item => <Toast key={item.revision} open
        variant={item.kind === 'error' ? 'destructive' : 'default'}
        duration={item.persistent ? Infinity : undefined}
        onOpenChange={open => {
          if (!open) setActive(previous => previous.filter(toast => toast.revision !== item.revision))
        }}>
        <ToastTitle className="desk-toast-title">{item.text}</ToastTitle>
        {item.description && <ToastDescription className="desk-toast-description">{item.description}</ToastDescription>}
        {item.action && <ToastAction altText={item.action.label} onClick={item.action.onClick}>{item.action.label}</ToastAction>}
        <ToastClose className="desk-toast-close" aria-label="Dismiss notification">×</ToastClose>
      </Toast>)}
      <ToastViewport/>
    </ToastProvider>
  </NotificationContext.Provider>
}

export function useNotifications() {
  const value = useContext(NotificationContext)
  if (!value) throw new Error('Notifications provider is missing.')
  return value
}

export function NotificationMenu({ watchControl }: { watchControl?: ReactNode }) {
  const { preferences, change, history } = useNotifications()
  return <Popover.Root>
    <Popover.Trigger className="bell-toggle notification-trigger" type="button" title="Notifications" aria-label="Notifications">
      <svg aria-hidden="true" width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor"
        strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
        <path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9m-8 12a2 2 0 0 0 4 0"/>
      </svg>
    </Popover.Trigger>
    <Popover.Portal>
      <Popover.Content align="end" sideOffset={8} collisionPadding={12}
        className="notification-popover desk-scroll" aria-label="Notification preferences">
      <h2>Notifications</h2>
      {(Object.keys(categories) as Category[]).map(key => <label key={key}>
        <input type="checkbox" checked={preferences[key]} onChange={event => change(key, event.target.checked)}/>
        {categories[key]}
      </label>)}
      {watchControl}
      <h3>Recent activity</h3>
      {history.length ? <ul>{history.map(item => <li key={item.id}>
        {item.text}{item.description && <small>{item.description}</small>}
      </li>)}</ul> : <p>No notifications this session.</p>}
      </Popover.Content>
    </Popover.Portal>
  </Popover.Root>
}
