#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")"
export AWS_PROFILE=overnight-desk AWS_REGION=eu-west-2 AWS_DEFAULT_REGION=eu-west-2
pool=eu-west-2_MESP3Y0i3
client=1babh8ebg60dhehjth8r5urdce
api=tlyce51lf3
[[ "$(aws sts get-caller-identity --query Account --output text)" == 130656961349 ]] || exit 1
[[ "$(aws apigatewayv2 get-authorizer --api-id "$api" --authorizer-id 94loaq --query JwtConfiguration.Issuer --output text)" == "https://cognito-idp.eu-west-2.amazonaws.com/$pool" ]] || exit 1
python3 test_mfa.py
template=$(mktemp)
trap 'rm -f "$template"' EXIT
python3 mfa-stack.py > "$template"
aws cloudformation deploy --stack-name overnight-desk-mfa-main --template-file "$template" --capabilities CAPABILITY_IAM --no-fail-on-empty-changeset --parameter-overrides Api="$api" Auth=94loaq Pool="$pool" Client="$client"
if [[ "${1:-}" == "--initialize-optional" ]]; then
  # A one-time transition only. Subsequent releases preserve the administrator's policy.
  config=$(aws cognito-idp get-user-pool-mfa-config --user-pool-id "$pool" --output json)
  update=$(python3 -c '
import json,sys
data=json.load(sys.stdin)
if data["MfaConfiguration"]!="ON" or not data.get("SoftwareTokenMfaConfiguration",{}).get("Enabled"):
    raise SystemExit("Expected the original ON policy with TOTP. Review the current configuration.")
data.update(UserPoolId=sys.argv[1],MfaConfiguration="OPTIONAL")
print(json.dumps(data))
' "$pool" <<< "$config")
  aws cognito-idp set-user-pool-mfa-config --cli-input-json "$update"
  [[ "$(aws cognito-idp get-user-pool-mfa-config --user-pool-id "$pool" --query MfaConfiguration --output text)" == OPTIONAL ]]
fi
