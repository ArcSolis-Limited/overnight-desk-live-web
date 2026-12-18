import { createMarketData, type FeedIssue } from './market-data'

export const marketLogEvent = 'overnight-market-feed-updated'
const logKey = 'overnight-market-feed-log'
type FeedLog = FeedIssue & { source?: 'Worker' }
const logLimit = 80

export function readMarketLog(): FeedLog[] {
  try {
    const entries = JSON.parse(sessionStorage.getItem(logKey) ?? '[]')
    return Array.isArray(entries) ? entries.slice(0, logLimit) : []
  } catch { return [] }
}

export function formatFeedIssue(issue: FeedIssue) {
  return issue.endpoint + ' · ' + issue.message +
    (issue.retryAt ? ' · Retry after ' + new Date(issue.retryAt).toLocaleTimeString() : '')
}

export function recordMarketIssue(issue: FeedLog) {
  const log = readMarketLog()
  const at = Date.parse(issue.at)
  if (log.some(entry => entry.network === issue.network && entry.provider === issue.provider &&
    entry.endpoint === issue.endpoint && entry.message === issue.message && entry.source === issue.source &&
    Math.abs(at - Date.parse(entry.at)) < 60_000)) return
  console.warn('[market-data]', issue.network, formatFeedIssue(issue))
  try {
    sessionStorage.setItem(logKey, JSON.stringify([issue, ...log].slice(0, logLimit)))
    window.dispatchEvent(new Event(marketLogEvent))
  } catch { /* Storage may be disabled. */ }
}

export const marketData = createMarketData({ onIssue: recordMarketIssue })
