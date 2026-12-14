import { randomUUID } from 'node:crypto'
import { createPublicClient, getAddress, http, isAddress, isHash, verifyMessage } from 'viem'
import { DynamoDBClient } from '@aws-sdk/client-dynamodb'
import { DynamoDBDocumentClient, GetCommand, PutCommand, QueryCommand, UpdateCommand, TransactWriteCommand } from '@aws-sdk/lib-dynamodb'
import { CognitoIdentityProviderClient, AdminGetUserCommand, AdminListGroupsForUserCommand, ListUsersCommand } from '@aws-sdk/client-cognito-identity-provider'
import { KMSClient, CreateKeyCommand, GetPublicKeyCommand } from '@aws-sdk/client-kms'
import { createPublicKey } from 'node:crypto'
import { bytesToHex, keccak256 } from 'viem'

const sections = ['wallets', 'risk', 'positions', 'orders', 'transactions']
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
      Limit: 25, ConsistentRead: true, ScanIndexForward: false,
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

async function chainClient(chainId) {
  const url = process.env['RPC_' + chainId]
  if (!url) throw new RequestError(503, 'Transaction verification is unavailable on this network.')
  const client = createPublicClient({ transport: http(url, { timeout: 5000, retryCount: 0 }) })
  if (await client.getChainId() !== chainId) throw new RequestError(503, 'Transaction verification returned an unexpected network.')
  return client
}

const services = {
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
  async createSigner(owner, chainId) {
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
    const key = await kms.send(new CreateKeyCommand({
      KeySpec: 'ECC_SECG_P256K1', KeyUsage: 'SIGN_VERIFY', Origin: 'AWS_KMS',
      Description: 'Inactive Overnight Desk delegation signer',
      Policy: JSON.stringify(accountPolicy),
      // Only the configured key administrator may update the policy.
      BypassPolicyLockoutSafetyCheck: true,
      Tags: [{ TagKey: 'OvernightDeskTenant', TagValue: process.env.TABLE_NAME },
        { TagKey: 'DeskOwner', TagValue: owner }, { TagKey: 'DeskChain', TagValue: String(chainId) }],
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
    const recordId = 'wallets#signer#' + chainId
    const current = await data.get(owner, recordId)
    if (current?.state === 'inactive') return { chainId, state: 'inactive' }
    const record = current ?? { chainId, state: 'provisioning', kind: 'delegation-signer', createdAt: now() }
    let keyId = current?.keyId
    if (!current) {
      try { await data.write(owner, recordId, record, newRecord) }
      catch (error) {
        if (error.name === 'ConditionalCheckFailedException') return { chainId, state: 'provisioning' }
        throw error
      }
      // Reserve first. A failed or ambiguous CreateKey call must never create duplicates.
      try { keyId = await adapters.createSigner(owner, chainId) }
      catch (error) {
        console.error('Delegation key creation failed', { owner, chainId, name: error.name })
        await data.write(owner, recordId, { ...record, state: 'needs-review' })
        return { chainId, state: 'needs-review' }
      }
      await data.write(owner, recordId, { ...record, keyId })
    }
    if (!keyId) return { chainId, state: record.state }
    const signerAddress = await adapters.signerAddress(keyId)
    await data.write(owner, recordId, { ...record, keyId, signerAddress, state: 'inactive' })
    return { chainId, state: 'inactive' }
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
      const results = await Promise.allSettled([...chains].map(chainId => ensureSigner(owner, chainId)))
      const signers = results.map((result, index) => {
        if (result.status === 'fulfilled') return result.value
        const chainId = [...chains][index]
        console.error('Delegation signer setup interrupted', { owner, chainId, name: result.reason?.name })
        return { chainId, state: 'retry' }
      })
      return { signers }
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
    if (!await data.get(owner, id)) throw new RequestError(403, 'Verify this wallet in your desk first.')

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

export const { user, admin } = buildHandlers()
