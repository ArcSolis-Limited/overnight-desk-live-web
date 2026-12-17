import { useEffect, useState } from 'react'
import { createPublicClient, erc20Abi, formatEther, formatUnits, http, isAddress, parseEther, parseUnits, type Address } from 'viem'
import { base, bsc, mainnet } from 'viem/chains'
import { estimateL1Fee } from 'viem/op-stack'
import { chains, type Chain } from './markets'

export type Network = Chain['id']
export type WalletAddresses = Partial<Record<Network, string>>
export type NetworkBalance = { native?: string; eth?: string; usdt?: string }

export function withdrawalWallets(): WalletAddresses {
  try {
    const value = JSON.parse(import.meta.env.VITE_DESK_WITHDRAWAL_ADDRESSES || '{}')
    return Object.fromEntries(chains.flatMap(({ id }) => typeof value?.[id] === 'string' &&
      isAddress(value[id], { strict: false }) ? [[id, value[id]]] : []))
  } catch {
    return {}
  }
}

const networkIds: Record<Network, number> = { arc: 5042, base: base.id, bsc: bsc.id, eth: mainnet.id, elysium: 99901, robinhood: 4663 }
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

export function useDeskBalances(addresses: WalletAddresses, enabled: boolean) {
  const [snapshot, setSnapshot] = useState<{ key: string; rows: Partial<Record<Network, NetworkBalance>> }>()
  const key = JSON.stringify(Object.entries(addresses).sort())
  useEffect(() => {
    if (!enabled) return
    const controller = new AbortController()
    let timer: ReturnType<typeof setTimeout>
    async function refresh() {
      const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(12_000)])
      const wallets = JSON.parse(key) as [Network, string][]
      const results = await Promise.all(wallets.map(async ([network, wallet]) => {
        const balances: NetworkBalance = {}
        if (isAddress(wallet, { strict: false })) {
          try {
            const client = await networkClient(network, signal)
            const token = usdt[network]
            const native = client.getBalance({ address: wallet }).then(amount => {
              balances.native = formatEther(amount)
              if (nativeIsEth(network)) balances.eth = balances.native
            })
            const tether = token && isAddress(token, { strict: false }) && Promise.all([
              client.readContract({ address: token, abi: erc20Abi, functionName: 'balanceOf', args: [wallet] }),
              client.readContract({ address: token, abi: erc20Abi, functionName: 'decimals' }),
            ]).then(([amount, decimals]) => { balances.usdt = formatUnits(amount, decimals) })
            await Promise.allSettled(tether ? [native, tether] : [native])
          } catch { /* Keep unavailable values blank. */ }
        }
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

async function readPrices(chain: Network, signal: AbortSignal) {
  const id = priceIds[chain]
  const url = new URL('https://api.coingecko.com/api/v3/simple/price')
  url.search = new URLSearchParams({ ids: [...new Set([id, 'tether', 'ethereum'])].join(','), vs_currencies: 'usd', include_last_updated_at: 'true' }).toString()
  const response = await fetch(url, { signal })
  if (!response.ok) throw new Error('Pricing unavailable')
  const prices = await response.json()
  const price = (key: string) => {
    const amount = Number(prices[key]?.usd)
    const timestamp = Number(prices[key]?.last_updated_at) * 1000
    if (!(amount > 0 && Number.isFinite(amount) && timestamp > Date.now() - 300_000 && timestamp <= Date.now() + 30_000)) throw new Error('Pricing unavailable')
    return { amount: parseUnits(amount.toFixed(8), 8), timestamp }
  }
  const native = price(id), ether = price('ethereum'), tether = price('tether')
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
