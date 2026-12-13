import { fetchAuthSession } from 'aws-amplify/auth'

export type ManualOrder = {
  orderId: string
  pool: string
  side: 'BUY' | 'SELL'
  amount: string
  status: 'requested' | 'quoted' | 'confirmed' | 'executing' | 'completed' | 'failed'
  expiresAt: number
  minOut?: string
  outputDecimals?: number
  outputAsset?: string
  feeCap?: string
  currency?: string
  hash?: string
  message?: string
}

export const manualEndpoint = import.meta.env.VITE_DESK_MANUAL_URL

export async function readManualOrder(chain: string, action?: object): Promise<ManualOrder | null> {
  const token = (await fetchAuthSession()).tokens?.accessToken
  if (!token || !manualEndpoint) throw new Error('Manual execution is unavailable')
  const url = new URL('/manual', manualEndpoint)
  if (!action) url.searchParams.set('chain', chain)
  const response = await fetch(url, {
    method: action ? 'POST' : 'GET',
    headers: { Authorization: 'Bearer ' + token.toString(), 'Content-Type': 'application/json' },
    body: action ? JSON.stringify({ ...action, chain }) : undefined,
    signal: AbortSignal.timeout(10_000),
  })
  const body = await response.json()
  if (!response.ok) throw new Error(body.error ?? 'Manual execution request failed')
  return body.order ?? null
}
