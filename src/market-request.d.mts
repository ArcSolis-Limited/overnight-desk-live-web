export class MarketRequestError extends Error {
  readonly status?: number
  readonly retryAt?: number
}
export type MarketRequest = <T = unknown>(path: string, options: { group: string; ttl: number; signal?: AbortSignal }) =>
  Promise<{ body: T; receivedAt: number }>
export function createMarketRequest(options: {
  provider: string; origin: string; limits: Record<string, number>; fetcher?: typeof fetch
  now?: () => number; sleep?: (ms: number) => Promise<void>; jitter?: () => number; timeout?: number; cacheSize?: number
}): MarketRequest
