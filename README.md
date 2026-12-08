# Overnight Desk Live frontend

An Amplify Gen 2 dashboard for the Robinhood Chain execution desk. It reads the status snapshot from the separate [EC2 worker](https://github.com/ArcSolis-Limited/overnight-desk-live) using a Cognito-protected AppSync query. Operator accounts belong to the `DeskOperators` group. The site has no order or account-management controls.

Run `npm ci`, `npm run typecheck`, and `npm run build` in this directory. Local builds without generated Amplify outputs show a setup screen.

Connect the `main` branch to Amplify Hosting in the worker's AWS account and region. The build uses `amplify.yml` to generate configuration for the frontend and publish `dist/`. Use an approved Gen 2 build role. The template under `deploy/` documents the standard Amplify-managed build policy and requires explicit approval to provision.

After deployment, create an operator account in the generated Cognito user pool and add it to the `DeskOperators` group. Self-registration is disabled. The existing `overnight-desk-live-status` table must be in the same account and region as the Amplify backend.
