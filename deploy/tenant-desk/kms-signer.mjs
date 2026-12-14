import { KMSClient, GetPublicKeyCommand, SignCommand } from '@aws-sdk/client-kms'
import { createPublicKey } from 'node:crypto'
import { bytesToHex, keccak256, hexToBytes, recoverAddress, serializeTransaction, toHex } from 'viem'
import { publicKeyToAddress } from 'viem/accounts'

const N = 0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141n

// A secp256k1 DER signature is a short SEQUENCE of two non-negative INTEGERs.
export function decodeSignature(bytes) {
  if (bytes[0] !== 0x30 || bytes[1] !== bytes.length - 2 || bytes[2] !== 2) throw new Error('Invalid KMS signature')
  const second = 4 + bytes[3]
  if (bytes[second] !== 2 || second + 2 + bytes[second + 1] !== bytes.length) throw new Error('Invalid KMS signature')
  const r = BigInt(bytesToHex(bytes.slice(4, second)))
  const s = BigInt(bytesToHex(bytes.slice(second + 2)))
  if (r <= 0n || r >= N || s <= 0n || s >= N) throw new Error('Invalid KMS scalars')
  return { r: toHex(r, { size: 32 }), s: toHex(s > N / 2n ? N - s : s, { size: 32 }) }
}

export async function createSigner(keyId, kms = new KMSClient({})) {
  const key = await kms.send(new GetPublicKeyCommand({ KeyId: keyId }))
  if (key.KeySpec !== 'ECC_SECG_P256K1' || key.KeyUsage !== 'SIGN_VERIFY') throw new Error('Incorrect KMS key type')
  const jwk = createPublicKey({ key: Buffer.from(key.PublicKey), format: 'der', type: 'spki' }).export({ format: 'jwk' })
  const address = publicKeyToAddress(bytesToHex(Buffer.concat([Buffer.from([4]), Buffer.from(jwk.x, 'base64url'), Buffer.from(jwk.y, 'base64url')])))
  return {
    address,
    async sign(tx) {
      const hash = keccak256(serializeTransaction(tx))
      const result = await kms.send(new SignCommand({ KeyId: key.KeyId, Message: hexToBytes(hash),
        MessageType: 'DIGEST', SigningAlgorithm: 'ECDSA_SHA_256' }))
      const rs = decodeSignature(result.Signature)
      for (const yParity of [0, 1]) {
        const signature = { ...rs, yParity }
        if (await recoverAddress({ hash, signature }) === address) return serializeTransaction(tx, signature)
      }
      throw new Error('KMS signature did not recover to the configured wallet')
    }
  }
}
