# Overnight Desk Live frontend

Amplify Gen 3 hosts this dashboard. An invite-only Cognito user pool and a read-only AppSync query connect it to the separate [EC2 worker](https://github.com/ArcSolis-Limited/overnight-desk-live). The site has no order controls.

Deploy `deploy/dashboard-api.yml` through CloudFormation in the same AWS account and region as the worker's `overnight-desk-live-status` table. Use its outputs to set the deployment environment's public build variables:

| Variable | Stack output |
| --- | --- |
| `VITE_DESK_GRAPHQL_URL` | `GraphqlEndpoint` |
| `VITE_DESK_USER_POOL_ID` | `UserPoolId` |
| `VITE_DESK_USER_POOL_CLIENT_ID` | `UserPoolClientId` |

Run `npm ci`, `npm run typecheck`, and `npm run build` before deployment. A local build without the three variables shows a setup screen. Create operator accounts in the user pool and add them to the `DeskOperators` group. Self-registration is disabled. Use `aws amplifygen3 deploy` from this directory to publish to the preview environment. The committed `amplify.jsonc` defines the build.

## Embedded wallets

Set `VITE_TURNKEY_ORGANIZATION_ID` and `VITE_TURNKEY_AUTH_PROXY_CONFIG_ID` as public Amplify build variables. Configure the deployed frontend origin and enable email OTP and passkeys in the Turnkey Wallet Kit configuration. Cognito still gates access to the desk. Operators unlock their separate Turnkey wallet account inside the desk. Keep Turnkey API private keys out of frontend build variables.

**Trading wallets** supports generating EVM and Solana wallets, importing a recovery phrase or private key through Turnkey’s embedded dialog, and exporting with a registered wallet passkey. The EC2 signer remains separately configured.

## Markets and notifications

The centered network menubar selects Arc, Base, BNB, Ethereum, Elysium, or Robinhood. Robinhood uses the worker snapshot. The other networks use GeckoTerminal market data and currently have no execution worker attached. The Wallets panel manages shared desk credentials.

Market cap is the default across the chart, execution ticket and trade tape. Where available, historical market cap is estimated using the reported current circulating market cap divided by current token price. Missing market cap is displayed as unavailable. Switching the chart control updates the same display preference in each panel.

The bell controls in-app toasts for confirmed worker fills, delayed on-chain transactions, execution halts and reconciliation requests, saved risk or preset settings, and prepared order drafts. Telegram delivery is managed separately by the worker.
