import { useEffect, useState } from 'react'
import { createPublicClient, erc20Abi, formatEther, formatUnits, http, isAddress, parseEther, parseUnits, type Address } from 'viem'
import { base, bsc, mainnet } from 'viem/chains'
import { estimateL1Fee } from 'viem/op-stack'
import { chains, type Chain } from './markets'

export type Network = Chain['id']
export type WalletAddresses = Partial<Record<Network, string>>
export type NetworkBalance = { native?: string; eth?: string; usdt?: string; partial?: boolean }
type NetworkWallets = Partial<Record<Network, string | string[]>>

export function withdrawalWallets(): WalletAddresses {
  try {
    const value = JSON.parse(import.meta.env.VITE_DESK_WITHDRAWAL_ADDRESSES || '{}')
    return Object.fromEntries(chains.flatMap(({ id }) => typeof value?.[id] === 'string' &&
      isAddress(value[id], { strict: false }) ? [[id, value[id]]] : []))
  } catch {
    return {}
  }
}

export const networkIds: Record<Network, number> = { arc: 5042, base: base.id, bsc: bsc.id, eth: mainnet.id, elysium: 99901, robinhood: 4663 }
const rpc: Partial<Record<Network, string>> = {
  arc: import.meta.env.VITE_DESK_ARC_PUBLIC_RPC,
  base: base.rpcUrls.default.http[0], bsc: bsc.rpcUrls.default.http[0],
  eth: mainnet.rpcUrls.default.http[0], elysium: import.meta.env.VITE_DESK_ELYSIUM_PUBLIC_RPC || 'https://rpc.elysium.kinetiq.xyz',
  robinhood: 'https://rpc.mainnet.chain.robinhood.com',
}
const usdt: Partial<Record<Network, string>> = {
  eth: '0xdac17f958d2ee523a2206206994597c13d831ec7',
  base: import.meta.env.VITE_DESK_BASE_USDT,
  bsc: import.meta.env.VITE_DESK_BSC_USDT,
  arc: import.meta.env.VITE_DESK_ARC_USDT,
  elysium: import.meta.env.VITE_DESK_ELYSIUM_USDT,
  robinhood: import.meta.env.VITE_DESK_ROBINHOOD_USDT,
}
const priceIds: Record<Network, string> = { arc: 'usd-coin', base: 'ethereum', bsc: 'binancecoin', eth: 'ethereum', elysium: 'hyperliquid', robinhood: 'ethereum' }
export const nativeIsEth = (chain: Network) => priceIds[chain] === 'ethereum'

async function networkClient(chain: Network, signal: AbortSignal) {
  const url = rpc[chain]
  if (!url) throw new Error('Network RPC unavailable')
  const client = createPublicClient({ transport: http(url, { fetchOptions: { signal }, retryCount: 0 }) })
  if (await client.getChainId() !== networkIds[chain]) throw new Error('Unexpected network')
  return client
}

export function useDeskBalances(addresses: NetworkWallets, enabled: boolean) {
  const [snapshot, setSnapshot] = useState<{ key: string; rows: Partial<Record<Network, NetworkBalance>> }>()
  const key = JSON.stringify(Object.entries(addresses).sort())
  useEffect(() => {
    if (!enabled) return
    const controller = new AbortController()
    let timer: ReturnType<typeof setTimeout>
    async function refresh() {
      const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(12_000)])
      const wallets = JSON.parse(key) as [Network, string | string[]][]
      const results = await Promise.all(wallets.map(async ([network, wallets]) => {
        const addresses = [wallets].flat().filter((wallet): wallet is Address => isAddress(wallet, { strict: false }))
        const balances: NetworkBalance = {}
        if (!addresses.length) return [network, balances] as const
        try {
          const client = await networkClient(network, signal)
          async function sum(read: (address: Address) => Promise<bigint>) {
            const results = await Promise.allSettled(addresses.map(read))
            const amounts = results.flatMap(result => result.status === 'fulfilled' ? [result.value] : [])
            if (amounts.length < addresses.length) balances.partial = true
            if (amounts.length) return amounts.reduce((total, amount) => total + amount, 0n)
          }
          const native = sum(address => client.getBalance({ address })).then(amount => {
            if (amount === undefined) return
            balances.native = formatEther(amount)
            if (nativeIsEth(network)) balances.eth = balances.native
          })
          const token = usdt[network]
          const tether = token && isAddress(token, { strict: false }) && Promise.all([
            sum(wallet => client.readContract({ address: token, abi: erc20Abi, functionName: 'balanceOf', args: [wallet] })),
            client.readContract({ address: token, abi: erc20Abi, functionName: 'decimals' }),
          ]).then(([amount, decimals]) => {
            if (amount !== undefined) balances.usdt = formatUnits(amount, decimals)
          })
          await Promise.allSettled(tether ? [native, tether] : [native])
        } catch { /* Keep unavailable values blank. */ }
        return [network, balances] as const
      }))
      if (controller.signal.aborted) return
      setSnapshot({ key, rows: Object.fromEntries(results) })
      timer = setTimeout(refresh, 60_000)
    }
    void refresh()
    return () => { controller.abort(); clearTimeout(timer) }
  }, [enabled, key])
  return snapshot?.key === key ? snapshot.rows : undefined
}

async function fetchPrices(ids: string[], signal: AbortSignal) {
  const url = new URL('https://api.coingecko.com/api/v3/simple/price')
  url.search = new URLSearchParams({ ids: [...new Set(ids)].join(','), vs_currencies: 'usd', include_last_updated_at: 'true' }).toString()
  const response = await fetch(url, { signal })
  if (!response.ok) throw new Error('Pricing unavailable')
  const quotes = await response.json()
  const now = Date.now()
  return Object.fromEntries(ids.flatMap(id => {
    const amount = Number(quotes[id]?.usd)
    const timestamp = Number(quotes[id]?.last_updated_at) * 1000
    return amount > 0 && Number.isFinite(amount) && timestamp > now - 300_000 && timestamp <= now + 30_000
      ? [[id, { amount: parseUnits(amount.toFixed(8), 8), timestamp }]] : []
  }))
}

export type PortfolioRow = { chain: Chain; addresses: string[]; balance?: NetworkBalance; usd?: number; partial: boolean }

export function summarizePortfolio(rows: PortfolioRow[]) {
  const valued = rows.filter(row => row.usd !== undefined)
  return {
    usd: valued.length ? valued.reduce((sum, row) => sum + (row.usd ?? 0), 0) : undefined,
    partial: rows.some(row => row.partial),
  }
}

const dollars = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' })
export function formatPortfolioUsd(usd: number | undefined, partial = false) {
  return usd === undefined ? '—' : (partial ? '≈' : '') + dollars.format(usd)
}

export function useDeskPortfolio(addresses: WalletAddresses | undefined, withdrawalAddresses?: WalletAddresses) {
  const wallets = Object.fromEntries(chains.flatMap(({ id }) => {
    const addressesOnChain = [...new Set([addresses?.[id], withdrawalAddresses?.[id]]
      .filter((address): address is string => !!address && isAddress(address, { strict: false }))
      .map(address => address.toLowerCase()))]
    return addressesOnChain.length ? [[id, addressesOnChain]] : []
  })) as Partial<Record<Network, string[]>>
  const balances = useDeskBalances(wallets, Boolean(addresses))
  const [prices, setPrices] = useState<Awaited<ReturnType<typeof fetchPrices>>>({})
  const ids = [...new Set(chains.flatMap(({ id }) => wallets[id] ? [priceIds[id], ...(usdt[id] ? ['tether'] : [])] : []))].join(',')
  useEffect(() => {
    if (!ids) return
    const controller = new AbortController()
    let timer: ReturnType<typeof setTimeout>
    async function refresh() {
      const quotes = await fetchPrices(ids.split(','), AbortSignal.any([controller.signal, AbortSignal.timeout(8000)])).catch(() => ({}))
      if (controller.signal.aborted) return
      setPrices(previous => ({ ...previous, ...quotes }))
      timer = setTimeout(refresh, 60_000)
    }
    void refresh()
    return () => { controller.abort(); clearTimeout(timer) }
  }, [ids])

  function value(balance: string | undefined, id: string) {
    if (balance === undefined) return
    if (Number(balance) === 0) return 0
    const quote = prices[id]
    if (quote && Date.now() - quote.timestamp < 300_000) return Number(balance) * Number(quote.amount) / 1e8
  }

  return chains.map((chain): PortfolioRow => {
    const { id } = chain
    const addresses = wallets[id] ?? []
    const balance = balances?.[id]
    const native = value(balance?.native, priceIds[id])
    const tether = usdt[id] ? value(balance?.usdt, 'tether') : 0
    return { chain, addresses, balance,
      usd: native === undefined && (tether === undefined || !usdt[id]) ? undefined : (native ?? 0) + (tether ?? 0),
      partial: addresses.length > 0 && (Boolean(balance?.partial) || native === undefined || tether === undefined),
    }
  })
}

async function readPrices(chain: Network, signal: AbortSignal) {
  const id = priceIds[chain]
  const prices = await fetchPrices([id, 'ethereum', 'tether'], signal)
  const native = prices[id], ether = prices.ethereum, tether = prices.tether
  if (!native || !ether || !tether) throw new Error('Pricing unavailable')
  return { native: native.amount, ether: ether.amount, tether: tether.amount,
    expires: Math.min(native.timestamp, ether.timestamp, tether.timestamp) + 300_000 }
}

export function useWithdrawalPrices(chain: Network, enabled: boolean) {
  const [quote, setQuote] = useState<{ chain: Network; prices?: Awaited<ReturnType<typeof readPrices>> }>()
  useEffect(() => {
    if (!enabled) return
    const controller = new AbortController()
    let timer: ReturnType<typeof setTimeout>
    async function refresh() {
      const prices = await readPrices(chain, AbortSignal.any([controller.signal, AbortSignal.timeout(8000)])).catch(() => undefined)
      if (controller.signal.aborted) return
      setQuote({ chain, prices })
      timer = setTimeout(refresh, 30_000)
    }
    void refresh()
    return () => { controller.abort(); clearTimeout(timer) }
  }, [chain, enabled])
  return quote?.chain === chain && quote.prices && quote.prices.expires > Date.now() ? quote.prices : undefined
}

export function decimalWei(amount: string): bigint | undefined {
  const text = amount.trim()
  if (!/^(?:0|[1-9]\d{0,17})(?:\.\d{1,18})?$/.test(text)) return
  return parseEther(text)
}

export function convertWei(amount: bigint, sourcePrice: bigint, targetPrice: bigint) {
  return amount * sourcePrice / targetPrice
}

export function equivalent(amount: bigint, sourcePrice: bigint, targetPrice: bigint, digits: number) {
  const value = convertWei(amount, sourcePrice, targetPrice)
  const precision = 10n ** BigInt(18 - digits)
  if (value > 0n && value < precision) return '<' + formatUnits(1n, digits)
  return formatEther(value / precision * precision)
}

export function useGasEstimate(chain: Network, from: string | undefined, destination: string, wei: bigint | undefined) {
  const [quote, setQuote] = useState<{ key: string; fee?: bigint }>()
  const key = [chain, from, destination, wei].join(':')
  useEffect(() => {
    if (!from || !isAddress(from, { strict: false }) || !isAddress(destination, { strict: false }) || !wei) return
    const controller = new AbortController()
    const timer = setTimeout(async () => {
      try {
        const client = await networkClient(chain, AbortSignal.any([controller.signal, AbortSignal.timeout(8000)]))
        const transfer = { account: from as Address, to: destination as Address, value: wei }
        const [gas, price, dataFee] = await Promise.all([
          client.estimateGas(transfer),
          chain === 'bsc' ? client.getGasPrice() : client.estimateFeesPerGas().then(fees => fees.maxFeePerGas),
          chain === 'base' ? estimateL1Fee(client, { ...transfer, chain: base }) : 0n,
        ])
        if (!controller.signal.aborted) setQuote({ key, fee: (gas * price + dataFee) * 120n / 100n })
      } catch {
        if (!controller.signal.aborted) setQuote({ key })
      }
    }, 350)
    return () => { controller.abort(); clearTimeout(timer) }
  }, [chain, from, destination, wei, key])
  return quote?.key === key ? quote.fee : undefined
}

export const emptyAddresses: WalletAddresses = {}
