// Kept in sync with the market-request module in the independently deployed worker.
const minute = 60_000

export class MarketRequestError extends Error {
  constructor(provider, message, status, retryAt) {
    super(provider + ': ' + message)
    this.name = 'MarketRequestError'
    this.status = status
    this.retryAt = retryAt
  }
}

function waitFor(promise, signal) {
  if (!signal) return promise
  signal.throwIfAborted()
  return new Promise((resolve, reject) => {
    const abort = () => reject(signal.reason)
    signal.addEventListener('abort', abort, { once: true })
    void promise.then(resolve, reject).finally(() => signal.removeEventListener('abort', abort))
  })
}

function retryTime(header, now) {
  if (header && /^\d+$/.test(header.trim())) {
    const seconds = Number(header)
    if (Number.isFinite(seconds)) return Math.min(8.64e15, now + seconds * 1000)
  }
  const date = Date.parse(header ?? '')
  return Number.isFinite(date) ? Math.max(now, date) : now + minute
}

export function createMarketRequest({
  provider, origin, limits, fetcher = (...args) => fetch(...args), now = Date.now,
  sleep = ms => new Promise(resolve => setTimeout(resolve, ms)),
  jitter = () => Math.floor(Math.random() * 150),
  timeout = 8_000, cacheSize = 240,
}) {
  const cache = new Map()
  const inFlight = new Map()
  const budgets = new Map(Object.keys(limits).map(group => [group, { starts: [], blockedUntil: 0, rateFailures: 0 }]))

  async function read(path, group) {
    const budget = budgets.get(group)
    if (!budget) throw new Error('Unknown market request budget')
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const start = now()
      budget.starts = budget.starts.filter(time => time > start - minute)
      const localRetry = budget.starts.length >= limits[group] ? budget.starts[0] + minute : 0
      const retryAt = Math.max(localRetry, budget.blockedUntil)
      if (retryAt > start) throw new MarketRequestError(provider, 'rate limited (429); retry deferred', 429, retryAt)
      budget.starts.push(start)
      let failure
      try {
        const signal = AbortSignal.timeout(timeout)
        const response = await waitFor(fetcher(origin + path, {
          method: 'GET', signal, headers: { Accept: 'application/json' },
        }), signal)
        if (response.status === 429) {
          const blockedAt = now()
          const delay = 1000 * 2 ** Math.min(budget.rateFailures++, 8)
          budget.blockedUntil = Math.max(budget.blockedUntil, retryTime(response.headers.get('Retry-After'), blockedAt), blockedAt + delay)
          throw new MarketRequestError(provider, 'rate limited (429)', 429, budget.blockedUntil)
        }
        if (!response.ok) throw new MarketRequestError(provider, 'HTTP ' + response.status, response.status)
        const body = await waitFor(response.json(), signal)
        if (now() >= budget.blockedUntil) budget.rateFailures = 0
        return { body, receivedAt: now() }
      } catch (error) {
        failure = error instanceof MarketRequestError ? error : new MarketRequestError(provider,
          error?.name === 'TimeoutError' ? 'request timed out' : 'network or response error')
      }
      if ((failure.status && failure.status < 500) || attempt === 2) throw failure
      await sleep(350 * 2 ** attempt + jitter())
    }
  }

  return function request(path, { group, ttl, signal } = {}) {
    signal?.throwIfAborted()
    const key = group + ':' + path
    const saved = cache.get(key)
    if (saved && now() < saved.expires) return waitFor(Promise.resolve(saved.value), signal)
    if (saved) cache.delete(key)
    let shared = inFlight.get(key)
    if (!shared) {
      shared = read(path, group).then(value => {
        if (cache.size >= cacheSize) cache.delete(cache.keys().next().value)
        cache.set(key, { expires: value.receivedAt + ttl, value })
        return value
      }).finally(() => { inFlight.delete(key) })
      inFlight.set(key, shared)
    }
    return waitFor(shared, signal)
  }
}
