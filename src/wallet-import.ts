import { validateMnemonic } from '@scure/bip39'
import { generateMnemonic, english, mnemonicToAccount, privateKeyToAccount } from 'viem/accounts'
import { hexToBytes, type Hex } from 'viem'

export type WalletDraft = { address: string; privateKey: Hex; mnemonic?: string }
export type WalletMode = 'generate' | 'phrase' | 'key'

export function makeWallet(mode: WalletMode, input = '', addressIndex = 0): WalletDraft {
  if (mode === 'key') {
    const key = input.trim().replace(/^0x/i, '')
    if (!/^[a-f0-9]{64}$/i.test(key)) throw new Error('Enter a 32-byte hexadecimal private key.')
    const privateKey = `0x${key}` as const
    return { address: privateKeyToAccount(privateKey).address, privateKey }
  }
  const mnemonic = mode === 'generate' ? generateMnemonic(english, 256) : input.trim().normalize('NFKD').split(/\s+/).join(' ')
  if (!validateMnemonic(mnemonic, english)) throw new Error('Enter a valid English BIP-39 recovery phrase.')
  if (!Number.isSafeInteger(addressIndex) || addressIndex < 0 || addressIndex >= 2 ** 31) throw new Error('Enter a valid account index.')
  const account = mnemonicToAccount(mnemonic, { addressIndex })
  const privateKey = account.getHdKey().privateKey
  if (!privateKey) throw new Error('Could not derive the selected account.')
  return { address: account.address, privateKey: `0x${Array.from(privateKey, byte => byte.toString(16).padStart(2, '0')).join('')}`,
    ...(mode === 'generate' ? { mnemonic } : {}) }
}

export async function wrapWallet(wallet: WalletDraft, request: unknown) {
  if (typeof request !== 'object' || !request) throw new Error('Invalid KMS request file.')
  const { version, keyId, publicKey, importToken, expiresAt } = request as Record<string, unknown>
  if (version !== 1 || typeof keyId !== 'string' || !/^arn:aws:kms:eu-west-2:130656961349:key\/[\da-f-]{36}$/.test(keyId) ||
      typeof publicKey !== 'string' || typeof importToken !== 'string' || typeof expiresAt !== 'string') {
    throw new Error('Use a wallet import request prepared for this AWS account.')
  }
  if (!(Date.parse(expiresAt) > Date.now())) throw new Error('This KMS request has expired.')
  const wrappingKey = await crypto.subtle.importKey('spki', Uint8Array.from(atob(publicKey), c => c.charCodeAt(0)),
    { name: 'RSA-OAEP', hash: 'SHA-256' }, false, ['encrypt'])
  // PKCS#8 PrivateKeyInfo containing an RFC 5915 secp256k1 ECPrivateKey.
  const derPrefix = hexToBytes('0x303e020100301006072a8648ce3d020106052b8104000a042730250201010420')
  const der = new Uint8Array(derPrefix.length + 32)
  der.set(derPrefix)
  der.set(hexToBytes(wallet.privateKey), derPrefix.length)
  try {
    const encrypted = await crypto.subtle.encrypt('RSA-OAEP', wrappingKey, der)
    return { version, keyId, importToken, expiresAt, address: wallet.address,
      encryptedKeyMaterial: btoa(String.fromCharCode(...new Uint8Array(encrypted))) }
  } finally {
    der.fill(0)
  }
}
