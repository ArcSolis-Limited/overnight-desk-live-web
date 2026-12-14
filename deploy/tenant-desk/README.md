# Personal desks

The tenant stack is independent of the operator dashboard and live workers. A normal Cognito account opens **My desk**. Superusers can open the personal desk from their operator view. The existing wallet transfer page continues to request signatures from the browser wallet.

## Deploy the dev integration

1. Install the web dependencies, then run `npm ci --prefix deploy/tenant-desk` and `node --test deploy/tenant-desk/handler.test.mjs`.
2. Build the Lambda package from the web repo root. Create a fresh output directory and set `out` to its absolute path.

   ```sh
   ./deploy/tenant-desk/node_modules/.bin/esbuild deploy/tenant-desk/handler.mjs --bundle \
     --platform=node --target=node22 --format=cjs --outfile="$out/handler.cjs"
   zip -j "$out/tenant-desk.zip" "$out/handler.cjs"
   ```

3. Upload the zip to a versioned dev artifact bucket, using a new S3 key for each release. Deploy `deploy/tenant-desk.yml` with `CAPABILITY_IAM`. Set the Cognito pool/client and the dev web/admin origins. Set `ProvisionSigners=true` and designate a key administrator to enable automatic provisioning in the preview. The stack creates its own table without migrating records from the shared desk or the existing wallet table.
4. Set the stack's `Endpoint` output as `VITE_DESK_TENANT_URL` in the dev live-web build and an admin preview build. Set `VITE_DESK_ADMIN_READ_ONLY=true` for the preview to use the tenant account directory without production admin actions. An optional trusted RPC endpoint per network enables import of confirmed or reverted transactions sent from an already verified wallet.
5. Exercise two invited users and a superuser. Verify wallet proof, risk writes, order drafts and transaction reads across both accounts. Verify that ordinary users receive 403 on admin reads and that the admin API has no write route. Disable a test account and verify its previously issued tokens can no longer access its desk.

## Signing and records

The gateway verifies the JWT and the service checks the current Cognito account and uses its `sub` as the partition key. Admin reads resolve a selected Cognito username to its `sub` and check current group membership. The separate admin Lambda role can query tenant records and read Cognito membership. It has no permission to mutate tenant data or operate KMS keys.

Wallet verification signs a short-lived message and atomically binds the address to one desk identity in this environment. It verifies an externally controlled EOA and grants no on-chain permission. The transaction history accepts a hash only after a configured RPC confirms the receipt and the sender matches the verified wallet. Drafts and risk settings are persisted per account. Positions can be read by owner but are only to be written by a future trusted account execution and reconciliation service.

When enabled, the dev frontend initializes signers on the first authenticated session for an invited user. The service allocates at most one inactive key per user and chain. Wallet ownership proof is required separately for user-held addresses. No Cognito triggers are installed in the shared user pool. The provisioner can create tagged secp256k1 keys and read their public keys. It cannot sign or update a key policy. The key policy grants maintenance to the designated AWS key administrator. There is no permission to sign in the initial key policy. A failed or ambiguous provisioning call leaves a reservation for operational reconciliation against KMS tags; do not clear it before deciding what happened to the key.

Automation activation requires verified smart-account and permission contracts on each chain, owner-controlled setup and recovery, and enforced route, amount, recipient and expiry limits. The owner must be able to revoke the delegated signer unilaterally. Review the key administrator and key policy in a sandbox before enabling inactive provisioning. Existing production funds, wallet keys and worker state are outside this stack.

## Managed wallets

With `ManagedWallets=true` and a verified RPC configured for a network, onboarding creates a separate AWS-controlled native wallet for that user and network. Existing inactive delegation keys are retained. They are not assigned to managed wallets. The user can review a native transfer quote and authorize it in-app after a recent Cognito sign-in with authenticator MFA. The transfer Lambda loads only the authenticated user's key and is the only application role granted `kms:Sign` on managed keys in that stack. It accepts no caller-supplied key or chain RPC. Admin routes cannot sign or withdraw.

A transfer acquires a DynamoDB lock and consumes its quote before signing. The transaction hash is persisted before a single broadcast attempt. If a broadcast response is uncertain, use the hash to reconcile the receipt. Do not clear an unresolved lock or resend automatically. The app currently transfers native assets to wallet addresses. Token withdrawals and automated trading are outside this release.

Managed-account deletion enters review and keeps access until custody has been reconciled. The service only deletes Cognito accounts immediately when managed wallets are disabled. Keep the shared Cognito pool's required MFA setting for the operator and wallet-transfer flows. The browser supports disabling TOTP in a separate optional-MFA environment when explicitly configured for that policy.

Portfolio charts use recorded daily native balances from verified chain RPCs with USD prices from CoinGecko. There are no backfilled valuations. Capture happens when the portfolio is opened or refreshed. Review RPC and pricing-provider suitability before raising production traffic.
