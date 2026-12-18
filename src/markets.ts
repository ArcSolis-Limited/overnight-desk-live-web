import { isAddress } from 'viem'
import elysiumImage from './assets/networks/elysium.png'
import type { Candle } from './desk-tools'
import type { Pool, Trade } from './workspace'

const chainCoinImages = {
  // CoinMarketCap chain icons (128×128): Arc 40977, Base 27716, BNB 1839,
  // Ethereum 1027, Robinhood Chain 40670.
  ethereum: 'https://s2.coinmarketcap.com/static/img/coins/128x128/1027.png',
  usdc: 'https://s2.coinmarketcap.com/static/img/coins/128x128/40977.png',
  bnb: 'https://s2.coinmarketcap.com/static/img/coins/128x128/1839.png',
  base: 'https://s2.coinmarketcap.com/static/img/coins/128x128/27716.png',
  robinhood: 'https://s2.coinmarketcap.com/static/img/coins/128x128/40670.png',
} as const

export const chains = [
  { id: 'arc', label: 'Arc', ticker: 'USDC', explorer: 'https://explorer.arc.io', image: chainCoinImages.usdc },
  { id: 'base', label: 'Base', ticker: 'ETH', explorer: 'https://basescan.org', image: chainCoinImages.base },
  { id: 'bsc', label: 'BNB', ticker: 'BNB', explorer: 'https://bscscan.com', image: chainCoinImages.bnb },
  { id: 'eth', label: 'Ethereum', ticker: 'ETH', explorer: 'https://etherscan.io', image: chainCoinImages.ethereum },
  { id: 'elysium', label: 'Elysium', ticker: 'HYPE', explorer: 'https://elysium.kinetiq.xyz', image: elysiumImage },
  { id: 'robinhood', label: 'Robinhood', ticker: 'ETH', explorer: 'https://robinhoodchain.blockscout.com', image: chainCoinImages.robinhood },
] as const
export type Chain = (typeof chains)[number]
export type Measure = 'cap' | 'price'

function positive(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : null
}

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
