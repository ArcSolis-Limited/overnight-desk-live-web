import { fetchAuthSession } from 'aws-amplify/auth'

export type Policy = 'ON' | 'OFF' | 'OPTIONAL'
export type State = { mode: Policy; enabled: boolean }

export async function mfa<T = State>(body?: object): Promise<T> {
  const endpoint = import.meta.env.VITE_DESK_TENANT_URL
  if (!endpoint) throw Error('The account service is not configured.')
  const token = (await fetchAuthSession()).tokens?.accessToken
  if (!token) throw Error('Sign in again.')
  const response = await fetch(new URL('/mfa', endpoint), {
    method: body ? 'POST' : 'GET',
    headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
    body: JSON.stringify(body), cache: 'no-store', signal: AbortSignal.timeout(15000),
  })
  const result = await response.json()
  if (!response.ok) throw Error(result.error || 'Could not verify the two-factor policy.')
  return result
}
