"""JWT-protected HTTP API routes sharing the production tenant authorizer."""
import json
import os
import time
import boto3

auth = boto3.client('cognito-idp')
pool = os.environ['POOL']
modes = ('ON', 'OFF', 'OPTIONAL')


def reply(status, **data):
    return {'statusCode': status, 'headers': {'cache-control': 'no-store', 'content-type': 'application/json'},
            'body': json.dumps(data)}


def is_admin(username):
    params = dict(UserPoolId=pool, Username=username)
    while True:
        page = auth.admin_list_groups_for_user(**params)
        if any(group['GroupName'] == 'SuperUsers' for group in page['Groups']):
            return True
        if not page.get('NextToken'):
            return False
        params['NextToken'] = page['NextToken']


def handle(event):
    claims = event['requestContext']['authorizer']['jwt']['claims']
    if claims.get('token_use') != 'access' or claims.get('client_id') != os.environ['CLIENT']:
        return reply(403, error='Sign in again.')
    token = event['headers']['authorization'].removeprefix('Bearer ')
    user = auth.get_user(AccessToken=token)
    if not any(a['Name'] == 'sub' and a['Value'] == claims['sub'] for a in user['UserAttributes']):
        return reply(403, error='Identity mismatch.')
    config = auth.get_user_pool_mfa_config(UserPoolId=pool)
    mode = config['MfaConfiguration']
    if event['routeKey'] == 'GET /mfa':
        return reply(200, mode=mode, enabled='SOFTWARE_TOKEN_MFA' in user.get('UserMFASettingList', []))
    if event['routeKey'] != 'POST /mfa' or event.get('isBase64Encoded'):
        return reply(400, error='Invalid request.')
    body = json.loads(event.get('body') or '{}')
    if not isinstance(body, dict):
        return reply(400, error='Invalid request.')
    action = body.get('action')
    if action == 'policy':
        if not is_admin(user['Username']):
            return reply(403, error='Administrator access required.')
        if not 0 <= time.time() - int(claims.get('auth_time', 0)) <= 600:
            return reply(403, error='Sign in again before changing the organization policy.')
        if body.get('expected') != mode:
            return reply(409, error='Policy changed. Reload this page.')
        target = body.get('mode')
        if target not in modes:
            return reply(400, error='Invalid policy.')
        settings = {key: config[key] for key in ('SmsMfaConfiguration', 'EmailMfaConfiguration',
                    'WebAuthnConfiguration') if key in config}
        settings['SoftwareTokenMfaConfiguration'] = {'Enabled': True}
        auth.set_user_pool_mfa_config(UserPoolId=pool, MfaConfiguration=target, **settings)
        effective = auth.get_user_pool_mfa_config(UserPoolId=pool)['MfaConfiguration']
        print(json.dumps(dict(actor=claims['sub'], previous=mode, effective=effective)))
        if effective != target:
            return reply(409, error='Could not verify policy. Reload this page.')
        return reply(200, mode=effective)
    if mode != 'OPTIONAL':
        return reply(403, error='Two-factor authentication is managed by your administrator. Contact your admin.')
    if action == 'start':
        setup = auth.associate_software_token(AccessToken=token)
        return reply(200, secret=setup['SecretCode'])
    if action == 'verify':
        code = body.get('code')
        if not isinstance(code, str) or len(code) != 6 or not code.isascii() or not code.isdigit():
            return reply(400, error='Enter six digits.')
        result = auth.verify_software_token(AccessToken=token, UserCode=code)
        if result['Status'] != 'SUCCESS':
            return reply(400, error='Verification failed.')
    elif action != 'disable':
        return reply(400, error='Unknown action.')
    enabled = action == 'verify'
    auth.set_user_mfa_preference(AccessToken=token, SoftwareTokenMfaSettings={
        'Enabled': enabled, 'PreferredMfa': enabled})
    return reply(200, enabled=enabled)


def handler(event, context):
    try:
        return handle(event)
    except (ValueError, KeyError):
        return reply(400, error='Invalid request.')
    except Exception as exc:
        name = getattr(exc, 'response', {}).get('Error', {}).get('Code', 'Unavailable')
        print(name)
        if name in ('CodeMismatchException', 'EnableSoftwareTokenMFAException'):
            return reply(400, error='Check the current authenticator code and try again.')
        if name == 'NotAuthorizedException':
            return reply(403, error='Sign in again.')
        return reply(503, error='Authentication service unavailable. Refresh and try again.')
