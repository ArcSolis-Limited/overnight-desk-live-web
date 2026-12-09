# Overnight Desk Live frontend

Amplify Gen 3 hosts this dashboard. An invite-only Cognito user pool and a read-only AppSync query connect it to the separate [EC2 worker](https://github.com/ArcSolis-Limited/overnight-desk-live). The site has no order controls.

Deploy `deploy/dashboard-api.yml` through CloudFormation in the same AWS account and region as the worker's `overnight-desk-live-status` table. Use its outputs to set the deployment environment's public build variables:

| Variable | Stack output |
| --- | --- |
| `VITE_DESK_GRAPHQL_URL` | `GraphqlEndpoint` |
| `VITE_DESK_USER_POOL_ID` | `UserPoolId` |
| `VITE_DESK_USER_POOL_CLIENT_ID` | `UserPoolClientId` |

Run `npm ci`, `npm run typecheck`, and `npm run build` before deployment. A local build without the three variables shows a setup screen. Create operator accounts in the user pool and add them to the `DeskOperators` group. Self-registration is disabled. Use `aws amplifygen3 deploy` from this directory to publish to the preview environment. The committed `amplify.jsonc` defines the build.
