const test = require('node:test')
const assert = require('node:assert/strict')
const { S3Client } = require('@aws-sdk/client-s3')
const { DynamoDBClient } = require('@aws-sdk/client-dynamodb')
const { CognitoIdentityProviderClient } = require('@aws-sdk/client-cognito-identity-provider')
const { handler } = require('./index.cjs')

test('owner isolation, key lifecycle, WebSocket and scheduled archives', async (t) => {
  process.env.CLIENT = 'test-client'
  const objects = new Map()
  t.mock.method(S3Client.prototype, 'send', async (command) => {
    const { Key, Prefix, Body, IfNoneMatch } = command.input
    switch (command.constructor.name) {
      case 'GetObjectCommand':
        if (!objects.has(Key)) throw Object.assign(Error(), { name: 'NoSuchKey' })
        return { Body: { transformToString: async () => objects.get(Key) } }
      case 'PutObjectCommand':
        if (IfNoneMatch === '*' && objects.has(Key))
          throw Object.assign(Error(), { $metadata: { httpStatusCode: 412 } })
        objects.set(Key, Body)
        return {}
      case 'DeleteObjectCommand':
        objects.delete(Key)
        return {}
      case 'ListObjectsV2Command': {
        const Contents = [...objects.keys()].filter((key) => key.startsWith(Prefix)).map((Key) => ({ Key }))
        return { Contents, KeyCount: Contents.length }
      }
      default:
        throw Error('unexpected request')
    }
  })
  t.mock.method(CognitoIdentityProviderClient.prototype, 'send', async ({ input }) => {
    const Username = input.Username || input.AccessToken
    return { Username, Enabled: true, UserAttributes: [{ Name: 'sub', Value: Username }] }
  })
  t.mock.method(DynamoDBClient.prototype, 'send', async ({ input }) => {
    if (input.Key)
      return {
        Item: { snapshot: { S: JSON.stringify({ activity: [{ text: 'filled' }], wallet: 'excluded' }) } },
      }
    assert.equal(input.ExpressionAttributeValues[':o'].S, 'alice')
    return { Items: [{ recordedAt: { S: '2026-01-01' }, totalUsd: { N: '45.6' } }] }
  })
  const request = (sub, body) =>
    handler({
      routeKey: body ? 'POST /account' : 'GET /account',
      headers: { authorization: 'Bearer ' + sub },
      requestContext: {
        authorizer: { jwt: { claims: { token_use: 'access', client_id: 'test-client', sub } } },
      },
      body: JSON.stringify(body),
    })
  assert.equal((await handler({ routeKey: 'GET /account' })).statusCode, 403)
  assert.equal(
    (await request('alice', { action: 'profile', first: 'Alice', last: '', photo: 'data:text/html,abc' }))
      .statusCode,
    400,
  )
  assert.equal(
    (await request('alice', { action: 'profile', first: 'Alice', last: '', photo: '' })).statusCode,
    200,
  )
  const { secret } = JSON.parse((await request('alice', { action: 'create', name: 'desktop' })).body)
  assert.match(secret, /^od_[a-f0-9]{64}$/)
  assert.ok(!JSON.stringify([...objects]).includes(secret))
  const alice = JSON.parse((await request('alice')).body)
  assert.equal(alice.profile.first, 'Alice')
  const bob = JSON.parse((await request('bob')).body)
  assert.equal(bob.profile, null)
  assert.equal(bob.keys.length, 0)
  const revoke = { action: 'delete', id: alice.keys[0].id }
  assert.equal((await request('bob', revoke)).statusCode, 403)
  const rest = () =>
    handler({ routeKey: 'GET /v1/portfolio', headers: { authorization: 'Bearer ' + secret } })
  const socket = () =>
    handler({
      requestContext: { eventType: 'MESSAGE' },
      body: JSON.stringify({ action: 'portfolio', apiKey: secret }),
    })
  assert.equal(JSON.parse((await rest()).body).portfolio[0].totalUsd, 45.6)
  assert.equal((await socket()).statusCode, 200)
  assert.equal((await request('alice', revoke)).statusCode, 200)
  assert.equal((await rest()).statusCode, 403)
  assert.equal((await socket()).statusCode, 403)
  await handler({ source: 'aws.events' })
  await handler({ source: 'aws.events' })
  const logs = [...objects].filter(([key]) => key.startsWith('logs/'))
  assert.equal(logs.length, 3)
  assert.ok(!JSON.stringify(logs).includes('excluded'))
})
