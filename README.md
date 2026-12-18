# Overnight Desk Live frontend

Amplify Gen 3 hosts this dashboard. An invite-only Cognito user pool and an AppSync API connect it to the separate [EC2 worker](https://github.com/ArcSolis-Limited/overnight-desk-live). The desk has trading/market UI but no trading order controls; withdrawal requests are made in the Wallets panel and processed by the worker/withdrawal authority.

Deploy `deploy/dashboard-api.yml` through CloudFormation in the same AWS account and region as the worker's `overnight-desk-live-status` table. Use its outputs to set the deployment environment's public build variables:

| Variable | Stack output |
| --- | --- |
| `VITE_DESK_GRAPHQL_URL` | `GraphqlEndpoint` |
| `VITE_DESK_USER_POOL_ID` | `UserPoolId` |
| `VITE_DESK_USER_POOL_CLIENT_ID` | `UserPoolClientId` |

Run `npm ci`, `npm run typecheck`, and `npm run build` before deployment. A local build without the three variables shows a setup screen. Create operator accounts in the user pool and add them to the `DeskOperators` group. Self-registration is disabled. Use `aws amplifygen3 deploy` from this directory to publish to the preview environment. The committed `amplify.jsonc` defines the build.

## Withdrawals

The Wallets panel supports Robinhood and Ethereum. The operator chooses a chain, enters a decimal ETH amount and an EVM destination, and sends the request. The desk withdrawal authority signs and broadcasts the transaction, so no wallet signature is required per withdrawal. The panel lists active and recent withdrawals with chain, amount, destination, reference, request/update time, transaction link, and errors. The backend must expose `listWithdrawals`, `readWithdrawal(id)`, and a per-chain request mutation with a chain enum, decimal-string amount, and destination; until that schema is deployed, the withdrawal list will report that it cannot load.

## Markets and notifications

The centered network menubar selects Arc, Base, BNB, Ethereum, Elysium, or Robinhood. Robinhood uses the worker snapshot. The other networks use GeckoTerminal market data and currently have no execution worker attached. The Wallets panel handles withdrawal requests.

Market cap is the default across the chart, execution ticket and trade tape. Where available, historical market cap is estimated using the reported current circulating market cap divided by current token price. Missing market cap is displayed as unavailable. Switching the chart control updates the same display preference in each panel.

The bell controls in-app toasts for confirmed worker fills, delayed on-chain transactions, execution halts and reconciliation requests, saved risk or preset settings, and prepared order drafts. Telegram delivery is managed separately by the worker.
### Balance and fee display

The portfolio lists actual ETH and USDT holdings by network. A dash indicates an unavailable
balance. The withdrawal ticket keeps transfers in the selected network's native asset and
uses current prices to display ETH and USDT equivalents. The USDT field converts to the
native asset for submission.

Set the public build variable `VITE_DESK_WITHDRAWAL_ADDRESSES` to a JSON object keyed by
the Desk network slugs and populated with the corresponding withdrawal authority's public
addresses. The frontend does not use a trading worker's address to quote another signer's withdrawal.
Provide public RPC overrides for Arc and Elysium with `VITE_DESK_ARC_PUBLIC_RPC` and
`VITE_DESK_ELYSIUM_PUBLIC_RPC`, respectively. Configure supported USDT contracts for the enabled
networks with `VITE_DESK_ARC_USDT`, `VITE_DESK_BASE_USDT`, `VITE_DESK_BSC_USDT`,
`VITE_DESK_ELYSIUM_USDT` and `VITE_DESK_ROBINHOOD_USDT`. Ethereum uses the published
Tether contract. These variables are embedded in the browser bundle.
