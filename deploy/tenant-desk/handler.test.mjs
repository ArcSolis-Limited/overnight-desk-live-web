import { test } from 'node:test'
import assert from 'node:assert/strict'
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts'
import { buildHandlers } from './handler.mjs'

const alice = '00000000-0000-0000-0000-000000000001'
const bob = '00000000-0000-0000-0000-000000000002'
const adminId = '00000000-0000-0000-0000-000000000003'
process.env.CLIENT_ID = 'test-client'
process.env.PROVISION_SIGNERS = 'false'

test('two tenants and an administrator have distinct access', async () => {
  const records = new Map()
  const walletOwners = new Map()
  const users = { alice, bob, admin: adminId }
  const accounts = { alice: privateKeyToAccount(generatePrivateKey()), bob: privateKeyToAccount(generatePrivateKey()) }
  const disabled = new Set()
  let targetLookups = 0
  let created = 0
  const store = {
    async get(owner, id) { return records.get(owner + id) },
    async write(owner, id, values, condition) {
      if (condition && records.has(owner + id)) throw Object.assign(new Error(), { name: 'ConditionalCheckFailedException' })
      records.set(owner + id, { owner, recordId: id, ...values })
    },
    async list(owner, section) {
      return { records: [...records.values()].filter(record => record.owner === owner && record.recordId.startsWith(section + '#')) }
    },
    async consumeChallenge(owner, recordId) { records.get(owner + recordId).used = true },
    async linkWallet(owner, recordId, wallet) {
      if (walletOwners.has(wallet.address) && walletOwners.get(wallet.address) !== owner) {
        throw Object.assign(new Error(), { name: 'ConditionalCheckFailedException' })
      }
      walletOwners.set(wallet.address, owner)
      await this.write(owner, recordId, wallet)
    },
  }
  const adapters = {
    async account(username) {
      if (username === 'bob') targetLookups++
      return { Enabled: Boolean(users[username]) && !disabled.has(username), UserAttributes: [{ Name: 'sub', Value: users[username] }] }
    },
    async isAdmin(username) { return username === 'admin' },
    async confirmTransaction() { return { from: accounts.alice.address, valueWei: '2', state: 'confirmed' } },
    async createSigner(owner, chainId) { created++; return 'private-internal-id-' + owner + '-' + chainId },
    async signerAddress() { return accounts.bob.address }
  }
  const { admin, user } = buildHandlers(store, adapters)
  function event(username, routeKey, query, input) {
    return { routeKey, queryStringParameters: query, body: JSON.stringify(input),
      requestContext: { authorizer: { jwt: { claims: { client_id: 'test-client', sub: users[username], username, token_use: 'access' } } } } }
  }
  const post = (name, input) => user(event(name, 'POST /desk', {}, { chainId: 1, ...input }))
  const read = (name, section, query) => user(event(name, 'GET /desk', { section, ...query }))
  async function verify(name, account) {
    const { address } = account
    const challenge = JSON.parse((await post(name, { action: 'wallet-challenge', address })).body)
    const signature = await account.signMessage({ message: challenge.message })
    return post(name, { action: 'verify-wallet', address, nonce: challenge.nonce, signature })
  }

  assert.equal((await user({ routeKey: 'GET /desk' })).statusCode, 403)
  const forged = event('alice', 'GET /desk', {})
  forged.requestContext.authorizer.jwt.claims.sub = bob
  assert.equal((await user(forged)).statusCode, 403)
  assert.equal((await verify('alice', accounts.alice)).statusCode, 200)
  assert.equal((await verify('bob', accounts.bob)).statusCode, 200)
  assert.equal((await verify('bob', accounts.alice)).statusCode, 409)
  const risk = { action: 'save-risk', sizeBps: 90, takeProfitBps: 500, liquidityUsd: 20000, paused: true }
  assert.equal((await post('alice', { ...risk, owner: bob })).statusCode, 200)
  assert.equal((await post('bob', { ...risk, liquidityUsd: 50000 })).statusCode, 200)
  assert.equal(JSON.parse((await read('alice','risk',{ owner: bob })).body).records[0].liquidityUsd, 20000)
  const hash = '0x' + '31'.repeat(32)
  assert.equal((await post('bob', { action:'record-transaction', address:accounts.alice.address, hash })).statusCode,403)
  assert.equal((await post('bob', { action:'record-transaction', address:accounts.bob.address, hash })).statusCode,403)
  assert.equal((await post('alice', { action:'record-transaction', address:accounts.alice.address, hash })).statusCode,200)
  assert.equal(JSON.parse((await read('bob','transactions')).body).records.length,0)
  const init = { action: 'initialize-signers', owner: bob }
  assert.deepEqual(JSON.parse((await post('alice', init)).body).signers, [])
  process.env.PROVISION_SIGNERS = 'true'
  const simultaneous = await Promise.all([post('alice', init), post('alice', init)])
  assert.ok(simultaneous.every(response => response.statusCode === 200))
  assert.equal(created,3)
  assert.ok(JSON.parse((await post('alice', init)).body).signers.every(signer => signer.state === 'inactive'))
  assert.equal(created,3)
  assert.equal(JSON.parse((await read('bob','wallets')).body).records.length,1)
  assert.equal((await admin(event('admin','POST /admin/desk',{user:'alice'},{action:'withdraw'}))).statusCode,405)
  const priorLookups = targetLookups
  assert.equal((await admin(event('alice','GET /admin/desk',{user:'bob'}))).statusCode,403)
  assert.equal(targetLookups,priorLookups)
  const detail = await admin(event('admin','GET /admin/desk',{user:'alice',section:'wallets'}))
  assert.equal(detail.statusCode,200)
  assert.equal(JSON.parse(detail.body).records.length,4)
  assert.ok(!detail.body.includes('private-internal-id'))
  assert.ok(JSON.parse(detail.body).records.every(record => record.address === undefined || record.address === accounts.alice.address))
  await store.write(alice, 'positions#demo', { token: 'asset-a' })
  assert.equal(JSON.parse((await read('alice','positions')).body).records[0].token,'asset-a')
  assert.deepEqual(JSON.parse((await read('bob','positions')).body).records,[])
  const positions = await admin(event('admin','GET /admin/desk',{user:'bob',section:'positions'}))
  assert.deepEqual(JSON.parse(positions.body).records,[])
  disabled.add('alice')
  assert.equal((await read('alice','wallets')).statusCode,403)
  disabled.add('admin')
  assert.equal((await admin(event('admin','GET /admin/desk',{user:'alice'}))).statusCode,403)
  process.env.PROVISION_SIGNERS = 'false'
})
