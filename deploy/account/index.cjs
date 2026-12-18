const { randomBytes, createHash } = require('node:crypto')
const {
  S3Client,
  GetObjectCommand,
  PutObjectCommand,
  DeleteObjectCommand,
  ListObjectsV2Command,
} = require('@aws-sdk/client-s3')
const { DynamoDBClient, QueryCommand, GetItemCommand } = require('@aws-sdk/client-dynamodb')
const {
  CognitoIdentityProviderClient,
  GetUserCommand,
  AdminGetUserCommand,
} = require('@aws-sdk/client-cognito-identity-provider')
const s3 = new S3Client(),
  db = new DynamoDBClient(),
  auth = new CognitoIdentityProviderClient()
const Bucket = process.env.BUCKET
const digest = (value) => createHash('sha256').update(value).digest('hex')
async function read(Key) {
  try {
    const result = await s3.send(new GetObjectCommand({ Bucket, Key }))
    return JSON.parse(await result.Body.transformToString())
  } catch (e) {
    if (e.name === 'NoSuchKey') return null
    throw e
  }
}
const write = (Key, data, create = false) =>
  s3.send(
    new PutObjectCommand({
      Bucket,
      Key,
      Body: JSON.stringify(data),
      ContentType: 'application/json',
      IfNoneMatch: create ? '*' : undefined,
    }),
  )
async function archive() {
  for (const id of ['ethereum', 'elysium', 'robinhood']) {
    const { Item } = await db.send(new GetItemCommand({ TableName: process.env.STATUS, Key: { id: { S: id } } }))
    if (!Item?.snapshot?.S) continue
    const { activity = [], mode } = JSON.parse(Item.snapshot.S)
    if (!activity.length) continue
    const key =
      'logs/' + id + '/' + new Date().toISOString().slice(0, 10) + '/' + digest(JSON.stringify(activity)) + '.json'
    try {
      await write(key, { id, mode, activity }, true)
    } catch (e) {
      if (e.$metadata?.httpStatusCode !== 412) throw e
    }
  }
}
const reply = (statusCode, data) => ({
  statusCode,
  headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
  body: JSON.stringify(data),
})
const denied = () => reply(403, { error: 'Access denied.' })
async function portfolio(secret) {
  if (typeof secret !== 'string' || !/^od_[a-f0-9]{64}$/.test(secret)) return denied()
  const item = await read('keys/' + digest(secret))
  if (!item) return denied()
  const user = await auth.send(new AdminGetUserCommand({ UserPoolId: process.env.POOL, Username: item.username }))
  if (!user.Enabled || !user.UserAttributes.some((a) => a.Name === 'sub' && a.Value === item.owner))
    return denied()
  const { Items } = await db.send(
    new QueryCommand({
      TableName: process.env.DESK,
      KeyConditionExpression: '#o = :o AND begins_with(recordId,:prefix)',
      ExpressionAttributeNames: { '#o': 'owner' },
      ExpressionAttributeValues: { ':o': { S: item.owner }, ':prefix': { S: 'portfolio#' } },
      ScanIndexForward: false,
      Limit: 90,
      ConsistentRead: true,
    }),
  )
  return reply(200, {
    portfolio: Items.map((row) => ({ time: row.recordedAt?.S, totalUsd: Number(row.totalUsd?.N) })).reverse(),
  })
}
async function processRequest(event) {
  const ws = event.requestContext?.eventType === 'MESSAGE'
  if ((event.body?.length || 0) > 180000 || event.isBase64Encoded) return reply(400, { error: 'Invalid body.' })
  let data
  try {
    data = JSON.parse(event.body || '{}')
  } catch {
    return reply(400, { error: 'Invalid JSON.' })
  }
  if (ws) return portfolio(data?.apiKey)
  const token = event.headers?.authorization?.replace(/^Bearer /i, '')
  if (event.routeKey === 'GET /v1/portfolio') return portfolio(token)
  const claims = event.requestContext?.authorizer?.jwt?.claims
  if (!claims?.sub || claims.token_use !== 'access' || claims.client_id !== process.env.CLIENT || !token)
    return denied()
  const user = await auth.send(new GetUserCommand({ AccessToken: token }))
  const owner = claims.sub
  if (!user.UserAttributes.some((a) => a.Name === 'sub' && a.Value === owner)) return denied()
  const profileKey = 'profiles/' + owner + '.json'
  const prefix = 'indexes/' + owner + '/'
  if (event.routeKey === 'GET /account') {
    const profile = await read(profileKey)
    const { Contents = [] } = await s3.send(new ListObjectsV2Command({ Bucket, Prefix: prefix, MaxKeys: 100 }))
    const keys = await Promise.all(
      Contents.map(async ({ Key }) => {
        const id = Key.slice(prefix.length)
        const record = await read('keys/' + id)
        if (record?.owner === owner) return { id, name: record.name, created: record.created, last: record.last }
      }),
    )
    return reply(200, { profile, keys: keys.filter(Boolean), socket: process.env.SOCKET })
  }
  if (event.routeKey !== 'POST /account') return denied()
  if (data?.action === 'profile') {
    const { first, last, photo } = data
    if (
      ![first, last].every((s) => typeof s === 'string' && s.length <= 60 && !/[\x00-\x1f]/.test(s)) ||
      typeof photo !== 'string' ||
      (photo && !/^data:image\/jpeg;base64,\/9j\/[a-zA-Z0-9+/]{1,165000}={0,2}$/.test(photo))
    )
      return reply(400, { error: 'Check the name and photo size.' })
    await write(profileKey, { first: first.trim(), last: last.trim(), photo })
    return reply(200, { saved: true })
  }
  if (data?.action === 'create' && typeof data.name === 'string' && data.name.trim() && data.name.length <= 50) {
    const { KeyCount } = await s3.send(new ListObjectsV2Command({ Bucket, Prefix: prefix, MaxKeys: 20 }))
    if (KeyCount >= 20) return reply(409, { error: 'Delete an existing key before creating another.' })
    const secret = 'od_' + randomBytes(32).toString('hex'),
      id = digest(secret)
    await write(prefix + id, {}, true)
    await write(
      'keys/' + id,
      {
        owner,
        username: user.Username,
        name: data.name.trim(),
        created: new Date().toISOString(),
        last: secret.slice(-6),
      },
      true,
    )
    return reply(201, { secret })
  }
  if (data?.action === 'delete' && /^[a-f0-9]{64}$/.test(data.id)) {
    const key = 'keys/' + data.id
    if ((await read(key))?.owner !== owner) return denied()
    await s3.send(new DeleteObjectCommand({ Bucket, Key: key }))
    await s3.send(new DeleteObjectCommand({ Bucket, Key: prefix + data.id }))
    return reply(200, { deleted: true })
  }
  return reply(400, { error: 'Invalid request.' })
}
exports.handler = async (event) => {
  if (event.source === 'aws.events') return archive()
  try {
    return await processRequest(event)
  } catch (e) {
    console.error(e.name, e.$metadata?.httpStatusCode)
    if (['NotAuthorizedException', 'UserNotFoundException', 'InvalidParameterException'].includes(e.name))
      return denied()
    return reply(503, { error: 'Account service unavailable.' })
  }
}
