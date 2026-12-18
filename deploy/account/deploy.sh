#!/bin/bash
set -eu
template=$(mktemp)
trap 'rm -f "$template"' EXIT
python3 "$(dirname "$0")/template.py" > "$template"
aws cloudformation deploy --profile overnight-desk --region eu-west-2 --template-file "$template" --stack-name overnight-desk-account-main --capabilities CAPABILITY_IAM --parameter-overrides Api=tlyce51lf3 Auth=94loaq Desk=overnight-desk-tenant-main-DeskRecords-JRMR17WMH9EK Status=overnight-desk-live-status Pool=eu-west-2_MESP3Y0i3 Client=1babh8ebg60dhehjth8r5urdce
