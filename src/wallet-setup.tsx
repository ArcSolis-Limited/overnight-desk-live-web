import { useEffect, useState } from 'react'
import { AuthState, ClientState, StamperType, TurnkeyProvider, WalletSource, useTurnkey,
  type TurnkeyProviderConfig } from '@turnkey/react-wallet-kit'
import '@turnkey/react-wallet-kit/styles.css'
import { KeyFormat } from '@turnkey/iframe-stamper'
import { Button, Card, CardContent, CardDescription, CardHeader, CardTitle, Field, Label } from './ui'

const organizationId = import.meta.env.VITE_TURNKEY_ORGANIZATION_ID
const authProxyConfigId = import.meta.env.VITE_TURNKEY_AUTH_PROXY_CONFIG_ID
const robinhoodPairing = {
  address: String(import.meta.env.VITE_TURNKEY_ROBINHOOD_ADDRESS ?? '').toLowerCase(),
  publicKey: String(import.meta.env.VITE_TURNKEY_ROBINHOOD_DELEGATE_PUBLIC_KEY ?? ''),
  organizationId: String(import.meta.env.VITE_TURNKEY_ROBINHOOD_SUB_ORG_ID ?? ''),
  delegateId: String(import.meta.env.VITE_TURNKEY_ROBINHOOD_DELEGATE_ID ?? ''),
  rules: String(import.meta.env.VITE_TURNKEY_ROBINHOOD_RULES ?? ''),
}

const evm = { format: 'ADDRESS_FORMAT_ETHEREUM', curve: 'CURVE_SECP256K1', label: 'EVM', keyFormat: KeyFormat.Hexadecimal } as const
const solana = { format: 'ADDRESS_FORMAT_SOLANA', curve: 'CURVE_ED25519', label: 'Solana', keyFormat: KeyFormat.Solana } as const

type RegisterLock = (lock?: () => Promise<void>) => void

export default function WalletSetup({ theme, wallet, registerLock }: { theme: 'light' | 'dark'; wallet?: string; registerLock: RegisterLock }) {
  const config: TurnkeyProviderConfig = {
    organizationId, authProxyConfigId,
    ui: {
      darkMode: theme === 'dark', borderRadius: '8px',
      authModal: { methods: { emailOtpAuthEnabled: true, passkeyAuthEnabled: true, walletAuthEnabled: false,
        smsOtpAuthEnabled: false, googleOauthEnabled: false, appleOauthEnabled: false, facebookOauthEnabled: false,
        xOauthEnabled: false, discordOauthEnabled: false }, methodOrder: ['email', 'passkey'] }
    }
  }
  return <TurnkeyProvider config={config}><WalletManager wallet={wallet} registerLock={registerLock}/></TurnkeyProvider>
}

function WalletManager({ wallet, registerLock }: { wallet?: string; registerLock: RegisterLock }) {
  const turnkey = useTurnkey()
  const [network, setNetwork] = useState<'evm' | 'solana'>('evm')
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState('')
  const [failed, setFailed] = useState(false)
  const { clearAllSessions, session, fetchPrivateKeys } = turnkey
  const [keys, setKeys] = useState<Awaited<ReturnType<typeof fetchPrivateKeys>>>([])
  const [keysRevision, setKeysRevision] = useState(0)

  useEffect(() => {
    registerLock(() => clearAllSessions())
    return () => registerLock()
  }, [clearAllSessions, registerLock])
  useEffect(() => {
    let current = true
    setKeys([])
    if (session) void fetchPrivateKeys().then(result => { if (current) setKeys(result) }).catch(() => {})
    return () => { current = false }
  }, [session?.organizationId, session?.userId, fetchPrivateKeys, keysRevision])

  const chain = network === 'evm' ? evm : solana

  async function run(task: () => Promise<unknown>, failure: string, success = '', lock = true) {
    if (lock) setBusy(true)
    setNotice('')
    setFailed(false)
    try {
      await task()
      setNotice(success)
    } catch {
      setFailed(true)
      setNotice(failure)
    } finally {
      if (lock) setBusy(false)
    }
  }

  if (turnkey.clientState === ClientState.Error) return <p role="alert">Couldn’t connect to Turnkey. Reload and try again.</p>
  if (turnkey.clientState !== ClientState.Ready) return <p role="status">Loading wallet manager…</p>

  const walletRows = turnkey.wallets.filter(item => item.source === WalletSource.Embedded)
  const ownsPairingWallet = Boolean(session?.organizationId && session.organizationId !== organizationId &&
    /^0x[0-9a-f]{40}$/.test(robinhoodPairing.address) && /^0[23][0-9a-f]{64}$/.test(robinhoodPairing.publicKey) &&
    (walletRows.some(row => row.accounts.some(account => account.address?.toLowerCase() === robinhoodPairing.address)) ||
      keys.some(key => key.addresses.some(account => account.address?.toLowerCase() === robinhoodPairing.address))))
  return <Card className="wallet-manager">
    <CardHeader>
      <CardTitle>Trading wallets</CardTitle>
      <CardDescription>Create, import, or back up a wallet.</CardDescription>
    </CardHeader>
    <CardContent>
      {turnkey.authState !== AuthState.Authenticated
        ? <Button type="button" disabled={busy} onClick={() => void run(() => turnkey.handleLogin(),
            'Couldn’t sign in to your wallet manager.')}>Unlock wallet manager</Button>
        : <>
          <Field>
            <Label htmlFor="wallet-network">Wallet network</Label>
            <select id="wallet-network" value={network} disabled={busy}
              onChange={event => setNetwork(event.target.value === 'solana' ? 'solana' : 'evm')}>
              <option value="evm">EVM</option>
              <option value="solana">Solana</option>
            </select>
          </Field>
          <div className="tool-actions">
            <Button type="button" disabled={busy} onClick={() => void run(async () => {
              await turnkey.createWallet({ walletName: chain.label + ' trading wallet', accounts: [chain.format], mnemonicLength: 24 })
              await turnkey.refreshWallets()
            }, 'Couldn’t create or refresh the wallet. Check the wallet list before retrying.', 'Wallet created.')}>Create wallet</Button>
            <Button type="button" disabled={busy} onClick={() => void run(() =>
              turnkey.handleImportWallet({ walletName: chain.label + ' imported wallet', defaultWalletAccounts: [chain.format] }),
              'Recovery phrase import did not complete.', 'Wallet imported.', false)}>Import recovery phrase</Button>
            <Button type="button" disabled={busy} onClick={() => void run(async () => {
              await turnkey.handleImportPrivateKey({ keyName: chain.label + ' imported key', curve: chain.curve, addressFormats: [chain.format], keyFormat: chain.keyFormat })
              setKeysRevision(revision => revision + 1)
            },
              'Private key import did not complete.', 'Private key imported.', false)}>Import private key</Button>
          </div>
          <ul className="managed-wallets" aria-label="Wallets and addresses">
            {walletRows.map(item => <li key={item.walletId}>
              <strong>{item.walletName}</strong>
              {item.accounts.map(account => <div key={account.walletAccountId || account.address} className="managed-address">
                <span className="wallet-address">{account.address}</span>
                {wallet && wallet.toLowerCase() === account.address.toLowerCase() && <span className="pill good">Desk signer</span>}
                <Button type="button" disabled={busy} onClick={() => void run(() =>
                  turnkey.handleExportWalletAccount({ address: account.address, stampWith: StamperType.Passkey,
                    keyFormat: account.addressFormat === solana.format ? solana.keyFormat : evm.keyFormat }),
                  'Export requires a registered wallet passkey. Add a passkey and try again.')}>Export private key</Button>
              </div>)}
              <Button type="button" disabled={busy} onClick={() => void run(() =>
                turnkey.handleExportWallet({ walletId: item.walletId, stampWith: StamperType.Passkey }),
                'Recovery export requires a registered wallet passkey.')}>Export recovery phrase</Button>
            </li>)}
          </ul>
          {keys.length > 0 && <ul className="managed-wallets" aria-label="Imported private keys">
            {keys.map(key => <li key={key.privateKeyId}>
              <strong>{key.privateKeyName}</strong>
              {key.addresses.map(address => <span key={address.address} className="wallet-address">{address.address}</span>)}
              <Button type="button" disabled={busy} onClick={() => void run(() =>
                turnkey.handleExportPrivateKey({ privateKeyId: key.privateKeyId, stampWith: StamperType.Passkey,
                    keyFormat: key.addresses.some(item => item.format === solana.format) ? solana.keyFormat : evm.keyFormat }),
                'Private key export requires a registered wallet passkey.')}>Export private key</Button>
            </li>)}
          </ul>}
          {ownsPairingWallet && (session!.organizationId === robinhoodPairing.organizationId && robinhoodPairing.rules
            ? <RobinhoodTradingPolicy turnkey={turnkey} disabled={busy}/>
            : <RobinhoodPairing organizationId={session!.organizationId} turnkey={turnkey} disabled={busy}/>)}
          <div className="tool-actions">
            <Button type="button" disabled={busy} onClick={() => void run(() => turnkey.handleAddPasskey(),
              'Couldn’t add a wallet passkey.')}>Add passkey</Button>
            <Button type="button" disabled={busy} onClick={() => void run(() => turnkey.logout(),
              'Couldn’t lock the wallet manager.')}>Lock wallet manager</Button>
          </div>
        </>}
      {notice && <p role={failed ? 'alert' : 'status'}>{notice}</p>}
    </CardContent>
  </Card>
}


function RobinhoodPairing({ organizationId, turnkey, disabled }: {
  organizationId: string; turnkey: ReturnType<typeof useTurnkey>; disabled: boolean
}) {
  const [busy, setBusy] = useState(false)
  const [receipt, setReceipt] = useState('')
  const [notice, setNotice] = useState('')

  async function register() {
    setBusy(true)
    setNotice('')
    try {
      const user = await turnkey.fetchOrCreateP256ApiKeyUser({
        organizationId, publicKey: robinhoodPairing.publicKey, stampWith: StamperType.Passkey,
        createParams: { userName: 'Overnight Desk Robinhood worker', apiKeyName: 'Overnight Desk Robinhood signer' },
      })
      setReceipt(JSON.stringify({ organizationId, delegateUserId: user.userId }))
    } catch {
      setNotice('Couldn’t register the worker. Add a wallet passkey and retry.')
    } finally {
      setBusy(false)
    }
  }

  return <Field>
    <strong>Robinhood worker pairing</strong>
    <p>Approve with your wallet passkey to register a dedicated worker. Trading permissions are configured separately.</p>
    {receipt ? <>
      <p role="status">Worker registered. Copy the public pairing details to continue.</p>
      <code className="wallet-address">{receipt}</code>
      <Button type="button" onClick={() => void navigator.clipboard.writeText(receipt)
        .then(() => setNotice('Pairing details copied.')).catch(() => setNotice('Select and copy the pairing details above.'))}>
        Copy pairing details
      </Button>
    </> : <Button type="button" disabled={busy || disabled} onClick={() => void register()}>
      {busy ? 'Registering…' : 'Register Robinhood worker'}
    </Button>}
    {notice && <p role="status">{notice}</p>}
  </Field>
}


function policyApprovalError(error: unknown) {
  if (!(error instanceof Error)) return 'Turnkey could not submit the policy request.'
  if (error.name === 'NotAllowedError' || error.name === 'AbortError') return 'Passkey approval did not complete. Try again.'
  const message = error.message.split(' (Details:')[0]
    .replace(/(?:Bearer|X-Stamp)\s+[^\s,;]+/gi, '[redacted]')
    .replace(/[A-Za-z0-9+/_=-]{100,}/g, '[redacted]')
    .slice(0, 240)
  return message ? `Policy approval failed. ${message}` : 'Turnkey could not submit the policy request.'
}

function RobinhoodTradingPolicy({ turnkey, disabled }: { turnkey: ReturnType<typeof useTurnkey>; disabled: boolean }) {
  const [busy, setBusy] = useState(false)
  const [receipt, setReceipt] = useState('')
  const [notice, setNotice] = useState('')
  const [reviewed, setReviewed] = useState(false)
  const { httpClient } = turnkey
  type Policies = Parameters<typeof turnkey.fetchOrCreatePolicies>[0]['policies']
  const [policies, setPolicies] = useState<Policies | null>(null)
  type SavedPolicy = Awaited<ReturnType<NonNullable<typeof httpClient>['getPolicies']>>['policies'][number]
  const [savedPolicies, setSavedPolicies] = useState<SavedPolicy[] | null>(null)
  const [reload, setReload] = useState(0)

  useEffect(() => {
    if (!httpClient) return
    let active = true
    void httpClient.getPolicies({ organizationId: robinhoodPairing.organizationId }, StamperType.ApiKey)
      .then(result => { if (active) setSavedPolicies(result.policies ?? []) })
      .catch(() => { if (active) setNotice('Couldn’t check existing policies. Unlock the wallet manager again to continue.') })
    return () => { active = false }
  }, [httpClient, reload])

  useEffect(() => {
    let active = true
    async function decodePolicies() {
      const compressed = Uint8Array.from(atob(robinhoodPairing.rules), character => character.charCodeAt(0))
      const stream = new Blob([compressed]).stream().pipeThrough(new DecompressionStream('gzip'))
      const rules: Policies = await new Response(stream).json()
      const consensus = `approvers.any(user, user.id == '${robinhoodPairing.delegateId}')`
      if (!Array.isArray(rules) || rules.length !== 4 ||
        rules.some(policy => policy.effect !== 'EFFECT_ALLOW' || policy.consensus !== consensus)) {
        throw new Error('Unexpected policy')
      }
      if (active) setPolicies(rules.map(policy => ({
        ...policy,
        notes: typeof policy.notes === 'string' && policy.notes.trim()
          ? policy.notes : 'Overnight Desk delegated Robinhood trading.',
      })))
    }
    void decodePolicies().catch(() => { if (active) setNotice('The prepared policy could not be loaded.') })
    return () => { active = false }
  }, [])

  async function approve() {
    if (!reviewed || !policies || !savedPolicies || !httpClient ||
      turnkey.session?.organizationId !== robinhoodPairing.organizationId) return
    setBusy(true)
    setNotice('')
    try {
      const existing = policies.map(policy => savedPolicies.find(saved =>
        saved.policyName === policy.policyName && saved.condition === policy.condition &&
        saved.consensus === policy.consensus && saved.effect === policy.effect))
      const missing = policies.filter((_, index) => !existing[index])
      const created = missing.length
        ? await httpClient.createPolicies({ organizationId: robinhoodPairing.organizationId, policies: missing }, StamperType.Passkey)
        : { policyIds: [] }
      const policyIds = [...existing.flatMap(policy => policy ? [policy.policyId] : []), ...created.policyIds]
      if (policyIds.length !== policies.length || policyIds.some(id => !id)) throw new Error('Turnkey returned incomplete policy IDs.')
      setReceipt(JSON.stringify({ policyIds }))
    } catch (error) {
      setNotice(policyApprovalError(error))
      setSavedPolicies(null)
      setReload(value => value + 1)
    } finally { setBusy(false) }
  }

  return <Field>
    <strong>Robinhood trading permissions</strong>
    <p>The paired worker can sign swaps and required token allowances for the approved Robinhood pool.
      The policy limits native value to 0.001 ETH and gas to 0.0001 ETH per transaction.</p>
    <details>
      <summary>Review the Turnkey policy</summary>
      <pre className="policy-preview">{policies ? JSON.stringify(policies, null, 2) : 'Policy unavailable'}</pre>
    </details>
    {receipt ? <>
      <p role="status">Turnkey saved the policies. Copy the policy IDs so the desk can verify them before live execution.</p>
      <code className="wallet-address">{receipt}</code>
      <Button type="button" onClick={() => void navigator.clipboard.writeText(receipt)
        .then(() => setNotice('Policy IDs copied.')).catch(() => setNotice('Select and copy the policy IDs above.'))}>
        Copy policy IDs
      </Button>
    </> : <>
      <Label className="check-field"><input type="checkbox" checked={reviewed} disabled={busy || disabled}
        onChange={event => setReviewed(event.currentTarget.checked)}/> I approve this signing scope</Label>
      <Button type="button" disabled={busy || disabled || !reviewed || !policies || !savedPolicies} onClick={() => void approve()}>
        {busy ? 'Approving…' : 'Approve Robinhood policy'}
      </Button>
    </>}
    {notice && <p role="status">{notice}</p>}
  </Field>
}
