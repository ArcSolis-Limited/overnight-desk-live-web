import { test } from 'node:test'
import assert from 'node:assert/strict'
import { keccak256 } from 'viem'
import { buildTransferHandler } from './handler.mjs'

const alice = '00000000-0000-0000-0000-000000000001'
const bob = '00000000-0000-0000-0000-000000000002'
const address = '0x1111111111111111111111111111111111111111'
const recipient = '0x2222222222222222222222222222222222222222'
const signedTx = '0xdeadbeef'
const hash = keccak256(signedTx)
process.env.CLIENT_ID = 'test-client'
process.env.MANAGED_WALLETS = 'true'

test('a verified session reviews and authorizes one transfer from its own managed wallet', async () => {
  const records = new Map()
  const key = (owner, id) => owner + ':' + id
  const data = {
    async get(owner,id) { return records.get(key(owner,id)) },
    async write(owner,id,value) { records.set(key(owner,id),value) },
    async reserveTransfer(owner,id,lockId) {
      if (await this.get(owner,lockId)) throw new Error('Concurrent transfer')
      records.set(key(owner,lockId),{ operationId:id })
    },
    async releaseTransfer(owner,lockId) { records.delete(key(owner,lockId)) },
  }
  await data.write(alice,'wallets#managed#1',{ state:'ready', address, keyId:'alice-key' })
  await data.write(bob,'wallets#managed#1',{ state:'ready', address:recipient, keyId:'bob-key' })
  let signed = 0
  let broadcast = 0
  let failBroadcast = false
  let receiptAvailable = false
  const transfer = buildTransferHandler(data,{
    async account(username) { return { Enabled:true, UserMFASettingList:['SOFTWARE_TOKEN_MFA'], UserAttributes:[{ Name:'sub', Value:username }] } },
    async chainClient() { return {
      async getCode() { return undefined },
      async getGasPrice() { return 1000000000n },
      async estimateGas() { return 21000n },
      async getBalance() { return 1000000000000000000n },
      async getTransactionCount() { return 0 },
      async getTransactionReceipt() {
        if (!receiptAvailable) throw Object.assign(new Error(),{name:'TransactionReceiptNotFoundError'})
        return {status:'success'}
      },
      async sendRawTransaction({ serializedTransaction }) {
        broadcast++
        assert.equal(serializedTransaction,signedTx)
        assert.ok([...records.values()].some(row=>row.hash===hash && row.state==='broadcasting'))
        if (failBroadcast) throw new Error('Network response lost')
        return hash
      },
    } },
    async createSigner(id) {
      assert.equal(id,'alice-key')
      return { address, async sign(tx) {
        signed++
        assert.equal(tx.chainId,1)
        assert.equal(tx.to,recipient)
        assert.equal(tx.value,100000000000000000n)
        return signedTx
      } }
    },
  })
  const event = (sub, action, fields = {}, age = 0) => ({
    routeKey:'POST /wallet-transfers', body:JSON.stringify({ action, chainId:1, ...fields }),
    requestContext:{ authorizer:{ jwt:{ claims:{ username:sub, sub, client_id:'test-client', token_use:'access', auth_time:Math.floor(Date.now()/1000)-age } } } },
  })
  assert.equal((await transfer(event(alice,'quote',{to:recipient,amount:'0.1'},600))).statusCode,403)
  const review = await transfer(event(alice,'quote',{to:recipient,amount:'0.1',owner:bob}))
  assert.equal(review.statusCode,200)
  const quoteId = JSON.parse(review.body).quoteId
  assert.equal((await transfer(event(bob,'authorize',{quoteId}))).statusCode,400)
  assert.equal(signed,0)
  const submitted = await transfer(event(alice,'authorize',{quoteId,to:address}))
  assert.equal(submitted.statusCode,200)
  assert.equal(JSON.parse(submitted.body).hash,hash)
  assert.equal(signed,1)
  assert.equal(broadcast,1)
  assert.equal((await transfer(event(alice,'authorize',{quoteId}))).statusCode,400)
  assert.equal((await transfer(event(alice,'quote',{to:recipient,amount:'0.1'}))).statusCode,409)
  receiptAvailable=true
  assert.equal(JSON.parse((await transfer(event(alice,'status'))).body).state,'confirmed')

  const next = JSON.parse((await transfer(event(alice,'quote',{to:recipient,amount:'0.1'}))).body)
  failBroadcast=true
  assert.equal((await transfer(event(alice,'authorize',{quoteId:next.quoteId}))).statusCode,503)
  assert.equal((await transfer(event(alice,'quote',{to:recipient,amount:'0.1'}))).statusCode,409)
  assert.equal(broadcast,2)
})
