import { positive, type Pool } from './market-data'

import arcImage from './assets/networks/arc.png'
import baseImage from './assets/networks/base.png'
import bnbImage from './assets/networks/bsc.png'
import elysiumImage from './assets/networks/elysium.png'
import ethereumImage from './assets/networks/eth.png'
import robinhoodImage from './assets/networks/robinhood.png'

export const chains = [
  { id: 'arc', label: 'Arc', ticker: 'USDC', explorer: 'https://explorer.arc.io', image: arcImage },
  { id: 'base', label: 'Base', ticker: 'ETH', explorer: 'https://basescan.org', image: baseImage },
  { id: 'bsc', label: 'BNB', ticker: 'BNB', explorer: 'https://bscscan.com', image: bnbImage },
  { id: 'eth', label: 'Ethereum', ticker: 'ETH', explorer: 'https://etherscan.io', image: ethereumImage },
  { id: 'elysium', label: 'Elysium', ticker: 'HYPE', explorer: 'https://elysium.kinetiq.xyz', image: elysiumImage },
  { id: 'robinhood', label: 'Robinhood', ticker: 'ETH', explorer: 'https://robinhoodchain.blockscout.com', image: robinhoodImage },
] as const
export type Chain = (typeof chains)[number]
export type Measure = 'cap' | 'price'

export function chainImage(id: string) {
  return chains.find(item => item.id === id)?.image
}

export function chainTicker(id: string) {
  return chains.find(item => item.id === id)?.ticker ?? id.toUpperCase()
}

export function capMultiplier(pool?: Pool) {
  if (!pool) return null
  const cap = positive(pool.marketCap)
  const price = positive(pool.price)
  return cap && price ? positive(cap / price) : null
}
