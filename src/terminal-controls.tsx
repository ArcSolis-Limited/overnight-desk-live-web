import * as Menubar from '@radix-ui/react-menubar'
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
