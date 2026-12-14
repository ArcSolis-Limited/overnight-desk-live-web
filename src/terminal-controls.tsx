import * as Menubar from '@radix-ui/react-menubar'
import { Button } from './ui'
import { chains, type Chain } from './markets'

export function ChainMenubar({ chain, onChange }: { chain: Chain; onChange: (chain: Chain) => void }) {
  return <>
    <select className="chain-select" aria-label="Market network" value={chain.id} onChange={event => {
      const next = chains.find(item => item.id === event.target.value)
      if (next) onChange(next)
    }}>
      {chains.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}
    </select>
    <Menubar.Root className="chain-menubar" data-slot="menubar" aria-label="Market network">
      {chains.map(item => <Menubar.Menu key={item.id}>
        <Menubar.Trigger data-slot="menubar-trigger" data-current={chain.id === item.id} onPointerDown={event => { if (event.button === 0) onChange(item) }}
          aria-label={item.label + (chain.id === item.id ? ', selected' : '')}>
            <CoinIcon image={item.image} symbol={item.ticker} name={item.label} size="sm" />
            <span>{item.label}</span>
          </Menubar.Trigger>
        <Menubar.Portal>
          <Menubar.Content className="chain-menu" data-slot="menubar-content" align="center" sideOffset={7}>
            <Menubar.Item className="chain-menu-item" data-slot="menubar-item" onSelect={() => onChange(item)}>
              <CoinIcon image={item.image} symbol={item.ticker} name={item.label} size="sm" />
              <span>View {item.label} markets</span>
            </Menubar.Item>
          </Menubar.Content>
        </Menubar.Portal>
      </Menubar.Menu>)}
    </Menubar.Root>
  </>
}

export function AlertBell({ enabled, toggle }: { enabled: boolean; toggle: () => void }) {
  return <Button className="bell-toggle" type="button" aria-label="Desk notifications" aria-pressed={enabled}
    title={enabled ? 'Desk notifications on' : 'Desk notifications off'} onClick={toggle}>
    <svg aria-hidden="true" width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
      {enabled ? <path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9m-8 12a2 2 0 0 0 4 0"/> :
        <path d="M3 3l18 18M10 20a2 2 0 0 0 4 0M17 17H3c0-2 3-2 3-9m12 4c-.2-1-.3-2.3-.3-4a6 6 0 0 0-8.8-5.3"/>}
    </svg>
  </Button>
}

export function CoinIcon({ image, symbol, name, size }: {
  image?: string; symbol?: string; name: string; size?: 'sm' | 'xs'
}) {
  const label = (symbol || name || '?').slice(0, 2).toUpperCase()
  return <span className={'coin-icon' + (size ? ' coin-icon--' + size : '')} aria-hidden="true">
    {label}
    {image && <img src={image} alt="" loading={size ? 'eager' : 'lazy'} decoding="async" referrerPolicy="no-referrer"
      onError={event => { event.currentTarget.hidden = true }}/>}
  </span>
}
