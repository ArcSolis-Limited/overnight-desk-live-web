import { createSigner } from './kms-signer.mjs'
import { randomUUID } from 'node:crypto'
import { createPublicClient, formatEther, getAddress, http, isAddress, isHash, parseEther, verifyMessage } from 'viem'
import { DynamoDBClient } from '@aws-sdk/client-dynamodb'
import { DynamoDBDocumentClient, DeleteCommand, GetCommand, PutCommand, QueryCommand, UpdateCommand, TransactWriteCommand } from '@aws-sdk/lib-dynamodb'
import { CognitoIdentityProviderClient, AdminDeleteUserCommand, AdminGetUserCommand, AdminListGroupsForUserCommand, ListUsersCommand } from '@aws-sdk/client-cognito-identity-provider'
import { KMSClient, CreateKeyCommand, GetPublicKeyCommand } from '@aws-sdk/client-kms'
import { createPublicKey } from 'node:crypto'
import { bytesToHex, keccak256 } from 'viem'

const sections = ['wallets', 'risk', 'positions', 'orders', 'transactions', 'portfolio', 'account']
const chains = new Set([1, 4663, 99901])
const ownerPattern = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i
const tableName = process.env.TABLE_NAME
const db = DynamoDBDocumentClient.from(new DynamoDBClient({}))
const cognito = new CognitoIdentityProviderClient({})
const kms = new KMSClient({ maxAttempts: 1 })
const now = () => new Date().toISOString()

class RequestError extends Error {
  constructor(status, message) { super(message); this.status = status }
}

function requireValue(ok, message) {
  if (!ok) throw new RequestError(400, message)
}
function json(statusCode, body) {
  return { statusCode, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' }, body: JSON.stringify(body) }
}
function identity(event) {
  const claims = event.requestContext?.authorizer?.jwt?.claims
  if (claims?.token_use !== 'access' || claims.client_id !== process.env.CLIENT_ID || !ownerPattern.test(claims.sub) || typeof claims.username !== 'string' || !claims.username) {
    throw new RequestError(403, 'Access denied.')
  }
  return claims
}
function bodyOf(event) {
  try {
    const body = JSON.parse(event.body ?? '{}')
    if (body && typeof body === 'object' && !Array.isArray(body)) return body
  } catch {}
  throw new RequestError(400, 'Invalid request.')
}
function request(handler) {
  return async event => {
    try { return json(200, await handler(event, identity(event))) }
    catch (error) {
      if (error instanceof RequestError) return json(error.status, { error: error.message })
      if (error.name === 'ConditionalCheckFailedException') return json(409, { error: 'This request was already processed or changed. Refresh and try again.' })
      if (error.name === 'UserNotFoundException') return json(404, { error: 'Account unavailable.' })
      console.error('Desk request failed', { name: error.name, requestId: event.requestContext?.requestId })
      return json(503, { error: 'User desk is temporarily unavailable.' })
    }
  }
}

const store = {
  async get(owner, recordId) {
    return (await db.send(new GetCommand({ TableName: tableName, Key: { owner, recordId }, ConsistentRead: true }))).Item
  },
  async write(owner, recordId, data, condition) {
    await db.send(new PutCommand({ TableName: tableName, Item: { ...data, owner, recordId }, ...condition }))
  },
  async list(owner, section, cursor) {
    const result = await db.send(new QueryCommand({
      TableName: tableName, KeyConditionExpression: '#owner = :owner AND begins_with(recordId, :prefix)',
      ExpressionAttributeNames: { '#owner': 'owner' }, ExpressionAttributeValues: { ':owner': owner, ':prefix': section + '#' },
      Limit: section === 'portfolio' ? 366 : 25, ConsistentRead: true, ScanIndexForward: false,
      ExclusiveStartKey: cursor ? { owner, recordId: cursor } : undefined,
    }))
    return { records: result.Items ?? [], cursor: result.LastEvaluatedKey?.recordId }
  },
  async linkWallet(owner, recordId, wallet) {
    const claimKey = { owner: 'address#' + wallet.address.toLowerCase(), recordId: 'wallet-owner' }
    try {
      await db.send(new TransactWriteCommand({ TransactItems: [
        { Update: { TableName: tableName, Key: claimKey, UpdateExpression: 'SET #user = :user',
          ConditionExpression: 'attribute_not_exists(#user) OR #user = :user',
          ExpressionAttributeNames: { '#user': 'accountOwner' }, ExpressionAttributeValues: { ':user': owner } } },
        { Put: { TableName: tableName, Item: { ...wallet, owner, recordId } } },
      ] }))
    } catch (error) {
      if (error.name === 'TransactionCanceledException' && error.CancellationReasons?.[0]?.Code === 'ConditionalCheckFailed') {
        throw new RequestError(409, 'This wallet is already linked to another account.')
      }
      throw error
    }
  },
  async reserveTransfer(owner, recordId, lockId, chainId) {
    try {
      await db.send(new TransactWriteCommand({ TransactItems: [
        { Put: { TableName: tableName, Item: { owner, recordId: lockId, operationId: recordId, chainId },
          ConditionExpression: 'attribute_not_exists(recordId)' } },
        { Update: { TableName: tableName, Key: { owner, recordId }, UpdateExpression: 'SET #state = :submitting',
          ConditionExpression: '#state = :ready AND expiresAt > :now',
          ExpressionAttributeNames: { '#state': 'state' },
          ExpressionAttributeValues: { ':submitting': 'preparing', ':ready': 'review', ':now': Math.floor(Date.now() / 1000) } } },
      ] }))
    } catch (error) {
      if (error.name === 'TransactionCanceledException' && error.CancellationReasons?.some(item => item.Code === 'ConditionalCheckFailed')) {
        throw new RequestError(409, 'A transfer is already in progress or this review expired.')
      }
      throw error
    }
  },
  async releaseTransfer(owner, lockId, operationId) {
    await db.send(new DeleteCommand({
      TableName: tableName, Key: { owner, recordId: lockId }, ConditionExpression: 'operationId = :operationId',
      ExpressionAttributeValues: { ':operationId': operationId },
    }))
  },
  async consumeChallenge(owner, recordId, expiresAfter) {
    await db.send(new UpdateCommand({
      TableName: tableName, Key: { owner, recordId },
      UpdateExpression: 'SET used = :used', ConditionExpression: 'attribute_not_exists(used) AND expiresAt > :now',
      ExpressionAttributeValues: { ':used': true, ':now': expiresAfter },
    }))
  },
}
const newRecord = { ConditionExpression: 'attribute_not_exists(recordId)' }

function sectionOf(event) {
  const section = event.queryStringParameters?.section ?? 'wallets'
  const cursor = event.queryStringParameters?.cursor
  requireValue(sections.includes(section), 'Unknown section.')
  requireValue(cursor === undefined || (typeof cursor === 'string' && cursor.length <= 160 && cursor.startsWith(section + '#')), 'Invalid page cursor.')
  return { section, cursor }
}
function publicRecords(page) {
  return { ...page, records: page.records.map(({ owner, keyId, ...item }) => item) }
}
function chainOf(value) {
  requireValue(chains.has(value), 'Unsupported network.')
  return value
}
function addressOf(value) {
  requireValue(typeof value === 'string' && isAddress(value, { strict: false }) && !/^0x0{40}$/i.test(value), 'Invalid address.')
  return getAddress(value)
}
function integer(value, min, max) {
  return Number.isSafeInteger(value) && value >= min && value <= max
}
function walletId(chainId, address) {
  return 'wallets#' + chainId + '#' + address.toLowerCase()
}

export async function chainClient(chainId) {
  const url = process.env['RPC_' + chainId]
  if (!url) throw new RequestError(503, 'Transaction verification is unavailable on this network.')
  const client = createPublicClient({ transport: http(url, { timeout: 5000, retryCount: 0 }) })
  if (await client.getChainId() !== chainId) throw new RequestError(503, 'Transaction verification returned an unexpected network.')
  return client
}

const services = {
  async deleteAccount(username) {
    await cognito.send(new AdminDeleteUserCommand({ UserPoolId: process.env.POOL_ID, Username: username }))
  },
  async portfolio(wallets) {
    const clients = new Map()
    for (const wallet of wallets) {
      if (!clients.has(wallet.chainId)) clients.set(wallet.chainId, chainClient(wallet.chainId))
    }
    const ids = [...new Set(wallets.map(wallet => wallet.chainId === 99901 ? 'hyperliquid' : 'ethereum'))]
    const priceUrl = new URL('https://api.coingecko.com/api/v3/simple/price')
    priceUrl.search = new URLSearchParams({ ids: ids.join(','), vs_currencies: 'usd', include_last_updated_at: 'true' })
    const response = await fetch(priceUrl, { signal: AbortSignal.timeout(4000) })
    if (!response.ok) throw new RequestError(503, 'Native asset prices are temporarily unavailable.')
    const quotes = await response.json()
    const prices = new Map(ids.map(id => {
      const price = Number(quotes[id]?.usd)
      const age = Date.now() / 1000 - Number(quotes[id]?.last_updated_at)
      if (!Number.isFinite(price) || price <= 0 || !Number.isFinite(age) || age > 600) {
        throw new RequestError(503, 'A current native asset price is unavailable.')
      }
      return [id === 'ethereum' ? 'ETH' : 'HYPE', price]
    }))
    const balances = await Promise.all(wallets.map(async wallet => {
      const client = await clients.get(wallet.chainId)
      const balance = await client.getBalance({ address: wallet.address })
      const symbol = wallet.chainId === 99901 ? 'HYPE' : 'ETH'
      return { chainId: wallet.chainId, balance: formatEther(balance), symbol, priceUsd: prices.get(symbol) }
    }))
    const total = balances.reduce((sum, asset) => sum + Number(asset.balance) * asset.priceUsd, 0)
    if (!Number.isFinite(total) || total > Number.MAX_SAFE_INTEGER / 100) throw new RequestError(503, 'Portfolio valuation is unavailable.')
    return Math.round(total * 100) / 100
  },
  async account(username) {
    return cognito.send(new AdminGetUserCommand({ UserPoolId: process.env.POOL_ID, Username: username }))
  },
  async listAccounts(cursor) {
    const page = await cognito.send(new ListUsersCommand({ UserPoolId: process.env.POOL_ID, Limit: 30, PaginationToken: cursor }))
    return {
      users: (page.Users ?? []).map(account => ({
        id: account.Username, email: account.Attributes?.find(field => field.Name === 'email')?.Value,
        enabled: account.Enabled, status: account.UserStatus, createdAt: account.UserCreateDate?.toISOString(),
      })),
      cursor: page.PaginationToken,
    }
  },
  async isAdmin(username) {
    let NextToken
    do {
      const page = await cognito.send(new AdminListGroupsForUserCommand({ UserPoolId: process.env.POOL_ID, Username: username, NextToken }))
      if (page.Groups?.some(group => group.GroupName === 'SuperUsers')) return true
      NextToken = page.NextToken
    } while (NextToken)
    return false
  },
  async confirmTransaction(chainId, hash) {
    const client = await chainClient(chainId)
    try {
      const tx = await client.getTransaction({ hash })
      const receipt = await client.getTransactionReceipt({ hash })
      return { from: tx.from, to: tx.to, valueWei: tx.value.toString(), state: receipt.status === 'success' ? 'confirmed' : 'reverted' }
    } catch (error) {
      if (['TransactionNotFoundError','TransactionReceiptNotFoundError'].includes(error.name)) {
        throw new RequestError(409, 'Transaction receipt is not available yet.')
      }
      throw error
    }
  },
  async createSigner(owner, chainId, managed) {
    const accountPolicy = {
      Version: '2012-10-17',
      Statement: [
        { Effect: 'Allow', Principal: { AWS: process.env.KEY_ADMIN_ARN }, Action: [
          'kms:DescribeKey', 'kms:GetKeyPolicy', 'kms:PutKeyPolicy', 'kms:DisableKey', 'kms:EnableKey',
          'kms:ScheduleKeyDeletion', 'kms:CancelKeyDeletion', 'kms:ListResourceTags'
        ], Resource: '*' },
        { Effect: 'Allow', Principal: { AWS: process.env.PROVISIONER_ARN }, Action: ['kms:GetPublicKey', 'kms:DescribeKey'], Resource: '*' },
      ],
    }
    if (managed) accountPolicy.Statement.push({
      Effect: 'Allow', Principal: { AWS: process.env.MANAGED_SIGNER_ARN },
      Action: ['kms:GetPublicKey', 'kms:Sign'], Resource: '*',
    })
    const key = await kms.send(new CreateKeyCommand({
      KeySpec: 'ECC_SECG_P256K1', KeyUsage: 'SIGN_VERIFY', Origin: 'AWS_KMS',
      Description: managed ? 'Overnight Desk managed wallet' : 'Inactive Overnight Desk delegation signer',
      Policy: JSON.stringify(accountPolicy),
      // Only the configured key administrator may update the policy.
      BypassPolicyLockoutSafetyCheck: true,
      Tags: [{ TagKey: 'OvernightDeskTenant', TagValue: process.env.TABLE_NAME },
        { TagKey: 'DeskOwner', TagValue: owner }, { TagKey: 'DeskChain', TagValue: String(chainId) },
      { TagKey: 'DeskMode', TagValue: managed ? 'managed' : 'delegation' }],
    }))
    return key.KeyMetadata.KeyId
  },
  async signerAddress(keyId) {
    const pub = await kms.send(new GetPublicKeyCommand({ KeyId: keyId }))
    const jwk = createPublicKey({ key: Buffer.from(pub.PublicKey), format: 'der', type: 'spki' }).export({ format: 'jwk' })
    const point = Buffer.concat([Buffer.from(jwk.x, 'base64url'), Buffer.from(jwk.y, 'base64url')])
    return getAddress('0x' + keccak256(bytesToHex(point)).slice(-40))
  },
}

export function buildHandlers(data = store, adapters = services) {
  async function ensureSigner(owner, chainId) {
    const managed = process.env.MANAGED_WALLETS === 'true' && Boolean(process.env['RPC_' + chainId])
    if (managed) {
      const sharedId = 'wallets#managed'
      const chainRecordId = 'wallets#managed#' + chainId
      const shared = await data.get(owner, sharedId)
      if (shared?.state === 'provisioning' || shared?.state === 'needs-review') return { chainId, state: shared.state }
      if (shared?.keyId) {
        const address = shared.address ?? await adapters.signerAddress(shared.keyId)
        const current = await data.get(owner, chainRecordId)
        if (!current || current.keyId !== shared.keyId || current.state !== 'ready') {
          await data.write(owner, chainRecordId, {
            chainId, address, keyId: shared.keyId, state: 'ready', kind: 'managed-wallet',
            createdAt: current?.createdAt ?? now(),
          })
        }
        return { chainId, state: 'ready' }
      }
      if (shared) return { chainId, state: shared.state }
      const record = { chainId: 'all', state: 'provisioning', kind: 'managed-wallet', createdAt: now() }
      try {
        await data.write(owner, sharedId, record, newRecord)
      } catch (error) {
        if (error.name === 'ConditionalCheckFailedException') return { chainId, state: 'provisioning' }
        throw error
      }
      let keyId
      try {
        keyId = await adapters.createSigner(owner, chainId, true)
      } catch (error) {
        console.error('Managed wallet key creation failed', { owner, chainId, name: error.name })
        await data.write(owner, sharedId, { ...record, state: 'needs-review' })
        return { chainId, state: 'needs-review' }
      }
      const address = await adapters.signerAddress(keyId)
      await data.write(owner, sharedId, { ...record, keyId, address, state: 'ready' })
      await data.write(owner, chainRecordId, { chainId, address, keyId, state: 'ready', kind: 'managed-wallet', createdAt: now() })
      return { chainId, state: 'ready' }
    }
    const recordId = 'wallets#signer#' + chainId
    const current = await data.get(owner, recordId)
    if (current?.state === 'inactive' || current?.state === 'ready') return { chainId, state: current.state }
    const record = current ?? { chainId, state: 'provisioning', kind: 'delegation-signer', createdAt: now() }
    let keyId = current?.keyId
    if (!current) {
      try { await data.write(owner, recordId, record, newRecord) }
      catch (error) {
        if (error.name === 'ConditionalCheckFailedException') return { chainId, state: 'provisioning' }
        throw error
      }
      try { keyId = await adapters.createSigner(owner, chainId, false) }
      catch (error) {
        console.error('Delegation key creation failed', { owner, chainId, name: error.name })
        await data.write(owner, recordId, { ...record, state: 'needs-review' })
        return { chainId, state: 'needs-review' }
      }
      await data.write(owner, recordId, { ...record, keyId })
    }
    if (!keyId) return { chainId, state: record.state }
    const signerAddress = await adapters.signerAddress(keyId)
    const state = 'inactive'
    await data.write(owner, recordId, { ...record, keyId, signerAddress, state })
    return { chainId, state }
  }

  const user = request(async (event, actor) => {
    const owner = actor.sub
    const account = await adapters.account(actor.username)
    if (!account.Enabled || account.UserAttributes?.find(item => item.Name === 'sub')?.Value !== owner) {
      throw new RequestError(403, 'Account access is disabled.')
    }
    if (event.routeKey === 'GET /desk') {
      const { section, cursor } = sectionOf(event)
      const page = publicRecords(await data.list(owner, section, cursor))
      return { ...page, signerProvisioning: process.env.PROVISION_SIGNERS === 'true' }
    }
    if (event.routeKey !== 'POST /desk') throw new RequestError(405, 'Method unavailable.')
    const input = bodyOf(event)
    if (input.action === 'initialize-signers') {
      if (process.env.PROVISION_SIGNERS !== 'true') return { signers: [] }
      const chainIds = [...chains]
      const initial = await Promise.allSettled(chainIds.map(chainId => ensureSigner(owner, chainId)))
      const byChain = new Map(chainIds.map((chainId, index) => [chainId, initial[index]]))
      // Concurrent first sign-ins can all observe the shared provisioning record.
      // Retry until every chain has its wallet record or needs review.
      for (let attempt = 0; attempt < 3; attempt += 1) {
        const pending = [...byChain.entries()].filter(([, result]) => result.status === 'rejected' ||
          (result.status === 'fulfilled' && ['provisioning', 'retry'].includes(result.value.state)))
        if (pending.length === 0) break
        const next = await Promise.allSettled(pending.map(([chainId]) => ensureSigner(owner, chainId)))
        pending.forEach(([chainId], index) => byChain.set(chainId, next[index]))
      }
      const results = chainIds.map(chainId => byChain.get(chainId))

      const signers = results.map((result, index) => {
        if (result.status === 'fulfilled') return result.value
        const chainId = chainIds[index]
        console.error('Delegation signer setup interrupted', { owner, chainId, name: result.reason?.name })
        return { chainId, state: 'retry' }
      })
      return { signers }
    }
    if (input.action === 'delete-account') {
      requireValue(input.confirmation === 'DELETE', 'Confirm account deletion.')
      const authTime = Number(actor.auth_time)
      const age = Date.now() / 1000 - authTime
      if (!Number.isFinite(authTime) || age < -30 || age > 300) throw new RequestError(403, 'Sign in again before requesting account deletion.')
      if (await adapters.isAdmin(actor.username)) throw new RequestError(403, 'Operator accounts require administrative review.')
      if (process.env.MANAGED_WALLETS === 'true') {
        await data.write(owner, 'account#closure', { state: 'review', createdAt: now() })
        return { state: 'review' }
      }
      await adapters.deleteAccount(actor.username)
      return { state: 'deleted' }
    }
    if (input.action === 'capture-portfolio') {
      const day = now().slice(0, 10)
      const recordId = 'portfolio#' + day
      if (await data.get(owner, recordId)) return { state: 'recorded' }
      const { records, cursor } = await data.list(owner, 'wallets')
      if (cursor) throw new RequestError(409, 'Portfolio valuation currently supports up to 25 wallet records.')
      const wallets = records.filter(item => ['connected-owner', 'managed-wallet'].includes(item.kind) && item.address && process.env['RPC_' + item.chainId])
      if (!wallets.length) return { state: 'no-wallets' }
      const totalUsd = await adapters.portfolio(wallets)
      try { await data.write(owner, recordId, { totalUsd, recordedAt: now() }, newRecord) }
      catch (error) { if (error.name !== 'ConditionalCheckFailedException') throw error }
      return { state: 'recorded' }
    }
    const chainId = chainOf(input.chainId)

    if (input.action === 'save-risk') {
      requireValue(integer(input.sizeBps, 1, 10000) && integer(input.takeProfitBps, 1, 100000) &&
        integer(input.liquidityUsd, 0, 1000000000) && typeof input.paused === 'boolean', 'Invalid risk settings.')
      const settings = { chainId, sizeBps: input.sizeBps, takeProfitBps: input.takeProfitBps, liquidityUsd: input.liquidityUsd, paused: input.paused, updatedAt: now() }
      await data.write(owner, 'risk#' + chainId, settings)
      return settings
    }
    const address = addressOf(input.address)
    const id = walletId(chainId, address)
    if (input.action === 'wallet-challenge') {
      const nonce = randomUUID()
      const expiresAt = Math.floor(Date.now() / 1000) + 300
      const message = `Overnight Desk wallet verification\nAddress: ${address}\nNetwork: ${chainId}\nAccount: ${owner}\nNonce: ${nonce}\nExpires: ${new Date(expiresAt * 1000).toISOString()}\nThis signature grants no spending permission.`
      await data.write(owner, 'challenge#' + nonce, { address, chainId, expiresAt, message }, newRecord)
      return { nonce, message }
    }
    if (input.action === 'verify-wallet') {
      requireValue(typeof input.nonce === 'string' && ownerPattern.test(input.nonce) && typeof input.signature === 'string' && /^0x[\da-f]{130}$/i.test(input.signature), 'Invalid wallet proof.')
      const challengeId = 'challenge#' + input.nonce
      const challenge = await data.get(owner, challengeId)
      const timestamp = Math.floor(Date.now() / 1000)
      requireValue(challenge && !challenge.used && challenge.expiresAt > timestamp && challenge.address === address && challenge.chainId === chainId, 'Wallet proof has expired or is invalid.')
      let valid = false
      try { valid = await verifyMessage({ address, message: challenge.message, signature: input.signature }) }
      catch {}
      requireValue(valid, 'Wallet proof does not match the address.')
      await data.consumeChallenge(owner, challengeId, timestamp)
      await data.linkWallet(owner, id, { address, chainId, verifiedAt: now(), state: 'verified', kind: 'connected-owner' })
      return { address, chainId }
    }
    const linked = await data.get(owner, id)
    const managed = linked ? undefined : await data.get(owner, 'wallets#managed#' + chainId)
    if (!linked && (managed?.address !== address || managed.state !== 'ready')) {
      throw new RequestError(403, 'This wallet is not available in your desk.')
    }

    if (input.action === 'save-draft') {
      const token = addressOf(input.token)
      requireValue(['buy','sell'].includes(input.side) && typeof input.amount === 'string' &&
        /^\d{1,18}(?:\.\d{1,18})?$/.test(input.amount) && Number(input.amount) > 0, 'Invalid order draft.')
      await data.write(owner, 'orders#' + now() + '#' + randomUUID(), {
        chainId, address, token, side: input.side, amount: input.amount, state: 'draft', createdAt: now()
      }, newRecord)
      return { state: 'draft' }
    }
    if (input.action === 'record-transaction') {
      requireValue(typeof input.hash === 'string' && isHash(input.hash), 'Invalid transaction hash.')
      const hash = input.hash.toLowerCase()
      const tx = await adapters.confirmTransaction(chainId, hash)
      if (getAddress(tx.from) !== address) throw new RequestError(403, 'This transaction was sent by a different wallet.')
      await data.write(owner, 'transactions#' + chainId + '#' + hash, { ...tx, chainId, address, hash, recordedAt: now() })
      return { state: tx.state }
    }
    throw new RequestError(400, 'Unknown action.')
  })

  const admin = request(async (event, actor) => {
    if (!['GET /admin/desk', 'GET /admin/accounts'].includes(event.routeKey)) throw new RequestError(405, 'Method unavailable.')
    const account = await adapters.account(actor.username)
    if (!account.Enabled || account.UserAttributes?.find(item => item.Name === 'sub')?.Value !== actor.sub ||
        !await adapters.isAdmin(actor.username)) throw new RequestError(403, 'Administrator access required.')
    if (event.routeKey === 'GET /admin/accounts') {
      const cursor = event.queryStringParameters?.cursor
      requireValue(cursor === undefined || (typeof cursor === 'string' && cursor.length < 4096), 'Invalid page cursor.')
      return adapters.listAccounts(cursor)
    }
    const username = event.queryStringParameters?.user
    requireValue(typeof username === 'string' && username.length > 0 && username.length <= 128, 'Invalid account.')
    const { section, cursor } = sectionOf(event)
    const target = await adapters.account(username)
    const owner = target.UserAttributes?.find(item => item.Name === 'sub')?.Value
    if (!ownerPattern.test(owner ?? '')) throw new RequestError(404, 'Account unavailable.')
    const page = publicRecords(await data.list(owner, section, cursor))
    console.info('Admin desk read', { actor: actor.sub, target: owner, section, requestId: event.requestContext?.requestId })
    return page
  })

  return { user, admin }
}

function assertFreshSignIn(actor) {
  const age = Date.now() / 1000 - Number(actor.auth_time)
  if (!Number.isFinite(age) || age < -30 || age > 300) throw new RequestError(403, 'Sign in again before authorizing this transfer.')
}

export function buildTransferHandler(data = store, adapters = {
  account: services.account, chainClient, createSigner,
}) {
  return request(async (event, actor) => {
    if (event.routeKey !== 'POST /wallet-transfers' || process.env.MANAGED_WALLETS !== 'true') {
      throw new RequestError(405, 'Managed wallet transfers are unavailable.')
    }
    const account = await adapters.account(actor.username)
    if (!account.Enabled || account.UserAttributes?.find(item => item.Name === 'sub')?.Value !== actor.sub) {
      throw new RequestError(403, 'Account access is disabled.')
    }
    const owner = actor.sub
    const input = bodyOf(event)
    const chainId = chainOf(input.chainId)
    const wallet = await data.get(owner, 'wallets#managed#' + chainId)
    if (wallet?.state !== 'ready' || typeof wallet.keyId !== 'string') throw new RequestError(403, 'No managed wallet is available on this network.')
    const from = addressOf(wallet.address)
    const client = await adapters.chainClient(chainId)
    const lockId = 'transfer-lock#' + chainId

    if (input.action === 'status') {
      const lock = await data.get(owner, lockId)
      if (!lock) return { state: 'ready', balance: formatEther(await client.getBalance({ address: from })) }
      const operation = await data.get(owner, lock.operationId)
      if (!operation?.hash) return { state: 'preparing' }
      try {
        const receipt = await client.getTransactionReceipt({ hash: operation.hash })
        const state = receipt.status === 'success' ? 'confirmed' : 'reverted'
        await data.write(owner, operation.historyId, { chainId, from, to: operation.to, valueWei: operation.valueWei,
          hash: operation.hash, state, recordedAt: now() })
        await data.releaseTransfer(owner, lockId, lock.operationId)
        return { state, hash: operation.hash, balance: formatEther(await client.getBalance({ address: from })) }
      } catch (error) {
        if (error.name !== 'TransactionReceiptNotFoundError') throw error
      }
      return { state: operation.state, hash: operation.hash }
    }

    if (!account.UserMFASettingList?.includes('SOFTWARE_TOKEN_MFA')) {
      throw new RequestError(403, 'Enable authenticator 2FA before authorizing managed wallet transfers.')
    }

    if (input.action === 'quote') {
      assertFreshSignIn(actor)
      if (await data.get(owner, lockId)) throw new RequestError(409, 'A transfer is already in progress on this network.')
      const to = addressOf(input.to)
      requireValue(to !== from && typeof input.amount === 'string' && /^\d{1,18}(?:\.\d{1,18})?$/.test(input.amount), 'Enter a valid destination and amount.')
      const value = parseEther(input.amount)
      requireValue(value > 0n, 'Enter a positive amount.')
      const [code, gasPrice, gas, balance] = await Promise.all([
        client.getCode({ address: to }), client.getGasPrice(), client.estimateGas({ account: from, to, value }),
        client.getBalance({ address: from, blockTag: 'pending' }),
      ])
      requireValue(!code || code === '0x', 'Managed withdrawals support native transfers to wallet addresses.')
      const fee = gas * gasPrice
      requireValue(gas <= 100000n && fee <= parseEther('0.05'), 'The estimated network fee exceeds the transfer limit.')
      requireValue(balance >= value + fee, 'The wallet balance does not cover the amount and network fee.')
      const quoteId = randomUUID()
      const expiresAt = Math.floor(Date.now() / 1000) + 90
      await data.write(owner, 'quote#' + quoteId, { chainId, from, to, valueWei: value.toString(), gas: gas.toString(),
        gasPrice: gasPrice.toString(), state: 'review', expiresAt }, newRecord)
      return { quoteId, chainId, from, to, amount: formatEther(value), fee: formatEther(fee), expiresAt }
    }

    if (input.action !== 'authorize') throw new RequestError(400, 'Unknown wallet transfer action.')
    assertFreshSignIn(actor)
    requireValue(typeof input.quoteId === 'string' && ownerPattern.test(input.quoteId), 'Invalid transfer review.')
    const operationId = 'quote#' + input.quoteId
    const quote = await data.get(owner, operationId)
    requireValue(quote?.state === 'review' && quote.chainId === chainId && quote.from === from, 'This transfer review is unavailable.')
    await data.reserveTransfer(owner, operationId, lockId, chainId)
    let broadcastMayHaveStarted = false
    try {
      const value = BigInt(quote.valueWei)
      const gas = BigInt(quote.gas)
      const gasPrice = BigInt(quote.gasPrice)
      const balance = await client.getBalance({ address: from, blockTag: 'pending' })
      requireValue(balance >= value + gas * gasPrice, 'The wallet balance changed. Request a new review.')
      const code = await client.getCode({ address: quote.to })
      requireValue(!code || code === '0x', 'The destination changed. Request a new review.')
      const signer = await adapters.createSigner(wallet.keyId)
      if (signer.address !== from) throw new Error('Managed wallet address mismatch')
      const nonce = await client.getTransactionCount({ address: from, blockTag: 'pending' })
      const raw = await signer.sign({ type: 'legacy', chainId, nonce, gas, gasPrice, to: quote.to, value })
      const hash = keccak256(raw)
      const historyId = 'transactions#' + chainId + '#' + hash
      const { expiresAt, ...durable } = quote
      await data.write(owner, operationId, { ...durable, historyId, hash, state: 'broadcasting' })
      await data.write(owner, historyId, { chainId, from, to: quote.to, valueWei: quote.valueWei, hash, state: 'broadcasting', recordedAt: now() })
      broadcastMayHaveStarted = true
      const returnedHash = await client.sendRawTransaction({ serializedTransaction: raw })
      if (returnedHash.toLowerCase() !== hash.toLowerCase()) throw new Error('Broadcast hash mismatch')
      await data.write(owner, operationId, { ...durable, historyId, hash, state: 'submitted' })
      await data.write(owner, historyId, { chainId, from, to: quote.to, valueWei: quote.valueWei, hash, state: 'submitted', recordedAt: now() })
      return { hash, state: 'submitted' }
    } catch (error) {
      if (broadcastMayHaveStarted) throw new RequestError(503, 'Broadcast result is uncertain. Check transfer status before retrying.')
      await data.releaseTransfer(owner, lockId, operationId)
      throw error
    }
  })
}

export const { user, admin } = buildHandlers()
export const transfer = buildTransferHandler()
