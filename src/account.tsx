import { chains, type Chain } from './markets'
import { readPreference } from './workspace'
import { TwoFactor } from './two-factor'
import { useState, useEffect, useRef, type ReactNode } from 'react'
import { Avatar, AvatarImage, AvatarFallback } from './components/ui/avatar'
import { Popover, PopoverTrigger, PopoverContent } from './components/ui/popover'
import { Tabs, TabsList, TabsTrigger, TabsContent } from './components/ui/tabs'
import {
  Command,
  CommandInput,
  CommandList,
  CommandItem,
  CommandEmpty,
  CommandSeparator,
} from './components/ui/command'
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogTitle,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogCancel,
  AlertDialogAction,
} from './components/ui/alert-dialog'
import { createContext, useContext } from 'react'
import {
  ArrowLeft,
  UserRound,
  Settings,
  CreditCard,
  LogOut,
  LogIn,
  ShieldCheck,
  KeyRound,
  Copy,
  Trash2,
  Camera,
  ChevronRight,
} from 'lucide-react'
import { QRCodeSVG } from 'qrcode.react'
import {
  fetchAuthSession,
  updatePassword,
  associateWebAuthnCredential,
  listWebAuthnCredentials,
  deleteWebAuthnCredential,
  type AuthWebAuthnCredential,
  signOut,
} from 'aws-amplify/auth'
import { Button } from './components/ui/button'
import { Input } from './components/ui/input'
import { Card } from './components/ui/card'
import { Label } from './components/ui/label'
import './account.css'

type Profile = { first: string; last: string; photo: string }
type AccountData = {
  profile: Profile | null
  keys: { id: string; name: string; created: string; last: string }[]
  socket: string
}
const blank = { first: '', last: '', photo: '' }
const endpoint = import.meta.env.VITE_DESK_TENANT_URL
async function account<T>(body?: object): Promise<T> {
  const access = (await fetchAuthSession()).tokens?.accessToken
  if (!access || !endpoint) throw Error('Account service unavailable. Sign in again or contact support.')
  const response = await fetch(new URL('/account', endpoint), {
    method: body ? 'POST' : 'GET',
    headers: { Authorization: 'Bearer ' + access, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    cache: 'no-store',
  })
  const result = await response.json()
  if (!response.ok) throw Error(result.error || 'Could not access account settings.')
  return result
}
function Photo({ profile, email }: { profile: Profile; email: string }) {
  const initials = (profile.first.charAt(0) + profile.last.charAt(0) || email.charAt(0)).toUpperCase()
  return (
    <Avatar className="od-photo">
      {profile.photo && <AvatarImage src={profile.photo} alt="" />}
      <AvatarFallback>{initials || <UserRound size={17} />}</AvatarFallback>
    </Avatar>
  )
}
function useAccount(enabled: boolean) {
  const [data, setData] = useState<AccountData>()
  const [email, setEmail] = useState('')
  const [error, setError] = useState('')
  async function load() {
    setError('')
    try {
      const { tokens } = await fetchAuthSession()
      setEmail(String(tokens?.idToken?.payload.email || tokens?.accessToken.payload.username || ''))
      setData(await account<AccountData>())
    } catch {
      setError('Could not load your saved account details.')
    }
  }
  useEffect(() => {
    if (enabled) void load()
  }, [enabled])
  return { data, email, error, load }
}
const menu = [
  ['Profile', UserRound, 'profile'],
  ['Billing', CreditCard, 'billing'],
  ['Settings', Settings, 'security'],
] as const
export function AccountMenu({
  authenticated,
  onAuth,
  saved,
}: {
  authenticated: boolean
  onAuth: () => void
  saved?: ReturnType<typeof useAccount>
}) {
  const fallback = useAccount(authenticated && !saved)
  const { data, email } = saved || fallback
  const profile = data?.profile || blank
  const [open, setOpen] = useState(false)
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button className="od-trigger" aria-label="Account menu">
          <Photo profile={profile} email={email} />
        </Button>
      </PopoverTrigger>

      <PopoverContent
        align="end"
        sideOffset={9}
        collisionPadding={10}
        className="od-menu"
        aria-label="Account"
      >
        {authenticated && (
          <div className="od-identity">
            <Photo profile={profile} email={email} />
            <div>
              <strong>{[profile.first, profile.last].join(' ').trim() || 'My account'}</strong>
              <small>{email}</small>
            </div>
          </div>
        )}
        <Command label="Account actions" loop>
          <CommandInput placeholder="Find an action…" />
          <CommandList>
            <CommandEmpty>No matching actions</CommandEmpty>
            {authenticated &&
              menu.map(([title, Icon, path]) => (
                <CommandItem key={title} onSelect={() => location.assign('?page=' + path)}>
                  <Icon />
                  {title}
                  <ChevronRight />
                </CommandItem>
              ))}
            <CommandSeparator />
            <CommandItem
              onSelect={() => {
                setOpen(false)
                onAuth()
              }}
            >
              {authenticated ? (
                <>
                  <LogOut />
                  Log out
                </>
              ) : (
                <>
                  <LogIn />
                  Sign in
                </>
              )}
            </CommandItem>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  )
}
function useAction() {
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const lock = useRef(false)
  async function run(task: () => Promise<unknown>, success = '') {
    if (lock.current) return
    lock.current = true
    setBusy(true)
    setMessage('')
    try {
      await task()
      setMessage(success)
    } catch (e) {
      setMessage(e instanceof Error ? e.message : 'Action failed. Please try again.')
    } finally {
      lock.current = false
      setBusy(false)
    }
  }
  return {
    busy,
    run,
    feedback: message && (
      <p role="status" className="od-feedback">
        {message}
      </p>
    ),
  }
}
function Block({
  title,
  description,
  children,
}: {
  title: string
  description?: string
  children: ReactNode
}) {
  return (
    <Card className="card">
      <h2>{title}</h2>
      {description && <p>{description}</p>}
      {children}
    </Card>
  )
}
async function resizePhoto(file: File) {
  if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type) || file.size > 5 * 1024 * 1024)
    throw Error('Choose a PNG, JPEG or WebP up to 5 MB.')
  const image = await createImageBitmap(file)
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = 256
  const size = Math.min(image.width, image.height)
  canvas
    .getContext('2d')!
    .drawImage(image, (image.width - size) / 2, (image.height - size) / 2, size, size, 0, 0, 256, 256)
  image.close()
  return canvas.toDataURL('image/jpeg', 0.86)
}
function ProfileForm({
  profile,
  email,
  reload,
}: {
  profile: Profile
  email: string
  reload: () => Promise<void>
}) {
  const [value, set] = useState(profile)
  const file = useRef<HTMLInputElement>(null)
  const { busy, run, feedback } = useAction()
  return (
    <Block title="Personal details" description="Your photo and name appear in the account menu.">
      <form
        onSubmit={(e) => {
          e.preventDefault()
          void run(async () => {
            await account({ action: 'profile', ...value })
            await reload()
          }, 'Profile saved.')
        }}
      >
        <div className="od-row">
          <Photo profile={value} email={email} />
          <Input
            hidden
            type="file"
            accept="image/png,image/jpeg,image/webp"
            ref={file}
            onChange={(e) => {
              const selected = e.target.files?.[0]
              e.target.value = ''
              if (selected)
                void run(async () => {
                  const photo = await resizePhoto(selected)
                  set((prev) => ({ ...prev, photo }))
                })
            }}
          />
          <Button type="button" disabled={busy} onClick={() => file.current?.click()}>
            <Camera />
            Change photo
          </Button>
          {value.photo && (
            <Button type="button" disabled={busy} onClick={() => set({ ...value, photo: '' })}>
              Remove
            </Button>
          )}
        </div>
        <div className="od-fields">
          {(['first', 'last'] as const).map((k) => (
            <Label key={k}>
              {k === 'first' ? 'First' : 'Last'} name
              <Input
                autoComplete={k === 'first' ? 'given-name' : 'family-name'}
                maxLength={60}
                value={value[k]}
                onChange={(e) => set({ ...value, [k]: e.target.value })}
              />
            </Label>
          ))}
        </div>
        <Label>
          Sign-in email
          <Input readOnly value={email} />
        </Label>
        <Button className="primary" disabled={busy}>
          Save changes
        </Button>
        {feedback}
      </form>
    </Block>
  )
}
const Ask = createContext<(message: string) => Promise<boolean>>(async () => false)
function Security({ email }: { email: string }) {
  const ask = useContext(Ask)
  const [keys, setKeys] = useState<AuthWebAuthnCredential[]>()
  const [warning, warn] = useState('')
  const { busy, run, feedback } = useAction()
  async function passkeys() {
    const credentials: AuthWebAuthnCredential[] = []
    let nextToken: string | undefined
    do {
      const page = await listWebAuthnCredentials({ pageSize: 20, nextToken })
      credentials.push(...(page.credentials || []))
      nextToken = page.nextToken
    } while (nextToken)
    return credentials
  }
  async function refresh() {
    try {
      setKeys(await passkeys())
      warn('')
    } catch { warn('Passkeys could not be loaded.') }
  }
  useEffect(() => {
    void refresh()
  }, [])
  return (
    <>
      {warning && <p role="alert">{warning}</p>}
      {feedback}
      <TwoFactor email={email} renderCode={uri => <QRCodeSVG size={180} marginSize={4} value={uri}/>}/>
      <Block title="Passkeys" description="Use your fingerprint, face or device PIN to sign in.">
        {keys?.map((key) => (
          <div className="od-row" key={key.credentialId}>
            <span>
              {key.friendlyCredentialName || 'Passkey'} · {key.createdAt?.toLocaleDateString()}
            </span>
            <Button
              disabled={busy}
              onClick={async () => {
                if (key.credentialId && (await ask('Remove this passkey?')))
                  void run(async () => {
                    await deleteWebAuthnCredential({ credentialId: key.credentialId! })
                    await refresh()
                  }, 'Passkey removed.')
              }}
            >
              Remove
            </Button>
          </div>
        ))}
        <Button
          disabled={busy || !window.PublicKeyCredential}
          onClick={() =>
            void run(async () => {
              await associateWebAuthnCredential()
              await refresh()
            }, 'Passkey added.')
          }
        >
          <KeyRound />
          Add passkey
        </Button>
      </Block>
      <Block
        title="Change password"
        description="Use at least eight characters with upper and lowercase letters, a number and a symbol."
      >
        <form
          onSubmit={(e) => {
            e.preventDefault()
            const form = e.currentTarget,
              fields = new FormData(form)
            void run(async () => {
              await updatePassword({
                oldPassword: String(fields.get('old')),
                newPassword: String(fields.get('new')),
              })
              form.reset()
            }, 'Password changed.')
          }}
        >
          <Label>
            Current password
            <Input required name="old" type="password" autoComplete="current-password" />
          </Label>
          <Label>
            New password
            <Input required name="new" type="password" minLength={8} autoComplete="new-password" />
          </Label>
          <Button disabled={busy}>Update password</Button>
        </form>
      </Block>
    </>
  )
}
function lastChartPool(): { chain?: string; pool?: string } {
  try {
    const saved = JSON.parse(readPreference('overnight-last-chart-pool') || '{}')
    return { chain: saved?.chain, pool: typeof saved?.pool === 'string' ? saved.pool : '' }
  } catch {
    return {}
  }
}

function DegenViewFeed() {
  const [last] = useState(lastChartPool)
  const [network, setNetwork] = useState<Chain['id']>(
    () => chains.find((chain) => chain.id === last.chain)?.id || 'robinhood',
  )
  const [address, setAddress] = useState(last.pool || '')
  const { busy, run, feedback } = useAction()
  const pool = address.trim().toLowerCase()
  const valid = /^0x[0-9a-f]{40}(?:[0-9a-f]{24})?$/.test(pool)
  const url = valid ? 'http://127.0.0.1:18765/v1/candles/' + network + '/' + pool : ''

  return (
    <Block title="DegenView" description="Chart closed 5-minute USD candles for an Overnight Desk pool.">
      <p>Run <kbd>npm run degenview</kbd> from <kbd>overnight-desk-live</kbd> on the Mac running DegenView.</p>
      <div className="od-fields">
        <Label>
          Network
          <select value={network} onChange={(event) => {
            const next = chains.find((chain) => chain.id === event.target.value)
            if (next) {
              setNetwork(next.id)
              setAddress(next.id === last.chain ? last.pool || '' : '')
            }
          }}>
            {chains.map((chain) => <option key={chain.id} value={chain.id}>{chain.label}</option>)}
          </select>
        </Label>
        <Label>
          Pool address or ID
          <Input value={address} maxLength={66} spellCheck={false} autoComplete="off"
            aria-invalid={Boolean(pool) && !valid} placeholder="0x…" onChange={(event) => setAddress(event.target.value)} />
        </Label>
      </div>
      {pool && !valid && <p role="alert">Enter a valid 0x pool address or ID.</p>}
      {url && <div className="od-row">
        <Input readOnly aria-label="DegenView feed URL" value={url} onFocus={(event) => event.target.select()} />
        <Button type="button" disabled={busy} onClick={() => void run(
          () => navigator.clipboard.writeText(url), 'Feed URL copied.',
        )}><Copy />Copy feed URL</Button>
      </div>}
      {feedback}
      <small>In DegenView, add the URL as a Web API data source and select <kbd>candles</kbd> as the row list.</small>
    </Block>
  )
}

function Developer({ data, reload }: { data: AccountData; reload: () => Promise<void> }) {
  const ask = useContext(Ask)
  const [secret, setSecret] = useState('')
  const { busy, run, feedback } = useAction()
  function copy(value: string) {
    return (
      <Button
        type="button"
        aria-label="Copy"
        onClick={() => void run(() => navigator.clipboard.writeText(value), 'Copied.')}
      >
        <Copy />
        Copy
      </Button>
    )
  }
  return (
    <>
      {feedback}
      <Block
        title="API keys"
        description="Read-only access to your last 90 portfolio snapshots. Keys cannot trade or transfer funds."
      >
        {secret ? (
          <div className="od-secret">
            <p>Copy this key now. You won’t see it again.</p>
            <Input readOnly aria-label="New API key" value={secret} onFocus={(e) => e.target.select()} />
            <div className="od-row">
              {copy(secret)}
              <Button onClick={() => setSecret('')}>Done</Button>
            </div>
          </div>
        ) : (
          <form
            onSubmit={(e) => {
              e.preventDefault()
              const name = String(new FormData(e.currentTarget).get('name'))
              void run(async () => {
                const result = await account<{ secret: string }>({ action: 'create', name })
                setSecret(result.secret)
                await reload()
              })
            }}
          >
            <Label>
              Key name
              <Input name="name" required maxLength={50} placeholder="Desktop dashboard" />
            </Label>
            <Button className="primary" disabled={busy}>
              Generate key
            </Button>
          </form>
        )}
        {data.keys.map((key) => (
          <div className="od-row od-key" key={key.id}>
            <div>
              <strong>{key.name}</strong>
              <small>
                •••• {key.last} · {new Date(key.created).toLocaleDateString()}
              </small>
            </div>
            <Button
              disabled={busy}
              onClick={async () => {
                if (await ask('Permanently revoke ' + key.name + '?'))
                  void run(async () => {
                    await account({ action: 'delete', id: key.id })
                    setSecret('')
                    await reload()
                  }, 'Key revoked.')
              }}
            >
              <Trash2 />
              Delete
            </Button>
          </div>
        ))}
      </Block>
      <Block
        title="REST API"
        description="Send a GET request with your API key as a Bearer token in the Authorization header."
      >
        <div className="od-row">
          <code>{endpoint}/v1/portfolio</code>
          {copy(endpoint + '/v1/portfolio')}
        </div>
      </Block>
      <Block title="WebSocket" description="Send a JSON message for each portfolio snapshot request.">
        <div className="od-row">
          <code>{data.socket}</code>
          {copy(data.socket)}
        </div>
        <code>{JSON.stringify({ action: 'portfolio', apiKey: 'YOUR_KEY' })}</code>
      </Block>
    </>
  )
}
const pages = [
  ['profile', 'Profile', UserRound],
  ['billing', 'Billing', CreditCard],
  ['security', 'Security', ShieldCheck],
  ['api', 'API & Websockets', KeyRound],
  ['account', 'Account', Settings],
] as const
export function AccountPage({ logout }: { logout: () => void }) {
  const [prompt, setPrompt] = useState<{ message: string; resolve: (result: boolean) => void }>()
  const [sessionError, setSessionError] = useState('')
  function ask(message: string) {
    return new Promise<boolean>((resolve) => setPrompt({ message, resolve }))
  }
  function finish(result: boolean) {
    prompt?.resolve(result)
    setPrompt(undefined)
  }
  const saved = useAccount(true)
  const { data, email, load, error } = saved
  const path = new URLSearchParams(location.search).get('page')
  const [current, setCurrent] = useState<string>(pages.find(([id]) => id === path)?.[0] || 'security')
  return (
    <Ask.Provider value={ask}>
      <main className="od-page">
        <AlertDialog
          open={!!prompt}
          onOpenChange={(open) => {
            if (!open) finish(false)
          }}
        >
          <AlertDialogContent className="od-confirm">
            <AlertDialogTitle>Confirm change</AlertDialogTitle>
            <AlertDialogDescription>{prompt?.message}</AlertDialogDescription>
            <AlertDialogFooter>
              <AlertDialogCancel>Cancel</AlertDialogCancel>
              <AlertDialogAction onClick={() => finish(true)}>Confirm</AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
        <header>
          <a href="/">
            <ArrowLeft />
            Overnight Desk
          </a>
          <AccountMenu authenticated onAuth={logout} saved={saved} />
        </header>
        <Tabs
          orientation="vertical"
          value={current}
          onValueChange={(next) => {
            setCurrent(next)
            history.replaceState(null, '', '?page=' + next)
          }}
          className="od-layout"
        >
          <TabsList aria-label="Account navigation">
            <strong>Personal</strong>
            {pages.map(([id, title, Icon]) => (
              <div key={id}>
                {id === 'security' && <strong>Settings</strong>}
                <TabsTrigger value={id}>
                  <Icon />
                  {title}
                </TabsTrigger>
              </div>
            ))}
          </TabsList>
          <section className="od-content">
            <h1>{pages.find(([id]) => id === current)?.[1]}</h1>
            {error && (
              <p role="alert">
                {error} <Button onClick={() => void load()}>Retry</Button>
              </p>
            )}
            <TabsContent value="profile">
              {data && <ProfileForm profile={data.profile || blank} email={email} reload={load} />}
            </TabsContent>
            <TabsContent value="billing">
              <Block title="Billing details" description="Online billing is unavailable for this desk.">
                <small>Account email</small>
                {email}
              </Block>
            </TabsContent>
            <TabsContent value="security">
              <Security email={email} />
            </TabsContent>
            <TabsContent value="api">
              {data && <Developer data={data} reload={load} />}
              <DegenViewFeed />
            </TabsContent>
            <TabsContent value="account">
              {sessionError && <p role="alert">{sessionError}</p>}
              <Block title="Signed-in account" description={email}>
                <div className="od-row">
                  <Button onClick={logout}>Log out</Button>
                  <Button
                    onClick={async () => {
                      if (await ask('End sessions on all devices?'))
                        void signOut({ global: true })
                          .then(() => location.assign('/'))
                          .catch(() => setSessionError('Could not end all sessions.'))
                    }}
                  >
                    Log out everywhere
                  </Button>
                </div>
              </Block>
            </TabsContent>
          </section>
        </Tabs>
      </main>
    </Ask.Provider>
  )
}
