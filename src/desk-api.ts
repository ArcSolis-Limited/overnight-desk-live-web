import { fetchAuthSession } from 'aws-amplify/auth'

export const tenantEndpoint = import.meta.env.VITE_DESK_TENANT_URL

export async function deskRequest<T>(query?: URLSearchParams, action?: object, signal?: AbortSignal, path = '/desk'): Promise<T> {
  if (!tenantEndpoint) throw new Error('Your personal desk is not configured in this environment.')
  const token = (await fetchAuthSession()).tokens?.accessToken
  if (!token) throw new Error('Sign in again to open your desk.')
  const url = new URL(path, tenantEndpoint)
  if (query) url.search = query.toString()
  const response = await fetch(url, {
    method: action ? 'POST' : 'GET', signal,
    headers: { Authorization: 'Bearer ' + token.toString(), 'Content-Type': 'application/json' },
    body: action ? JSON.stringify(action) : undefined,
  })
  const result = await response.json()
  if (!response.ok) throw new Error(result.error ?? 'Your desk request failed.')
  return result
}
