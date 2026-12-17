import os
import sys
import unittest
import json
import time
from unittest.mock import Mock, patch

with patch.dict(sys.modules, {'boto3': Mock()}), patch.dict(os.environ, POOL='test'):
    import mfa


class PolicyTest(unittest.TestCase):
    def setUp(self):
        self.env = patch.dict(os.environ, CLIENT='client')
        self.env.start()
        self.addCleanup(self.env.stop)
        self.auth = mfa.auth = Mock()
        self.auth.get_user.return_value = dict(Username='username', UserAttributes=[dict(Name='sub', Value='owner')])
        self.auth.get_user_pool_mfa_config.return_value = dict(MfaConfiguration='OPTIONAL')
        self.auth.admin_list_groups_for_user.return_value = dict(Groups=[])
        self.claims = dict(token_use='access', client_id='client', sub='owner', auth_time=time.time())

    def call(self, **body):
        event = dict(routeKey='POST /mfa', headers={'authorization':'Bearer test'},
                     requestContext={'authorizer':{'jwt':{'claims':self.claims}}}, body=json.dumps(body))
        return mfa.handler(event, None)['statusCode']

    def test_locked_modes(self):
        for mode in ('ON','OFF'):
            self.auth.get_user_pool_mfa_config.return_value = dict(MfaConfiguration=mode)
            for action in ('start','verify','disable'):
                self.assertEqual(self.call(action=action,code='123456'),403)
        self.auth.associate_software_token.assert_not_called()
        self.auth.verify_software_token.assert_not_called()
        self.auth.set_user_mfa_preference.assert_not_called()

    def test_policy_changed_mid_reset(self):
        self.auth.associate_software_token.return_value = dict(SecretCode='test')
        self.assertEqual(self.call(action='start'),200)
        self.auth.get_user_pool_mfa_config.return_value = dict(MfaConfiguration='ON')
        self.assertEqual(self.call(action='verify',code='123456'),403)
        self.auth.verify_software_token.assert_not_called()

    def test_optional(self):
        self.auth.verify_software_token.return_value = dict(Status='SUCCESS')
        self.assertEqual(self.call(action='verify',code='broken'),400)
        self.assertEqual(self.call(action='verify',code='123456'),200)
        self.assertTrue(self.auth.set_user_mfa_preference.call_args.kwargs['SoftwareTokenMfaSettings']['Enabled'])
        self.assertEqual(self.call(action='disable'),200)
        self.assertFalse(self.auth.set_user_mfa_preference.call_args.kwargs['SoftwareTokenMfaSettings']['Enabled'])

    def test_admin(self):
        change = dict(action='policy', expected='ON', mode='OPTIONAL')
        self.assertEqual(self.call(**change),403)
        self.auth.admin_list_groups_for_user.return_value = dict(Groups=[dict(GroupName='SuperUsers')])
        self.assertEqual(self.call(**change),409)
        self.claims['auth_time'] -= 700
        self.assertEqual(self.call(**change),403)
        self.auth.set_user_pool_mfa_config.assert_not_called()
        self.claims['auth_time'] = time.time()
        self.auth.get_user_pool_mfa_config.side_effect = [dict(MfaConfiguration='ON'),dict(MfaConfiguration='OPTIONAL')]
        self.assertEqual(self.call(**change),200)
        self.auth.set_user_pool_mfa_config.assert_called_once_with(UserPoolId='test',MfaConfiguration='OPTIONAL',SoftwareTokenMfaConfiguration={'Enabled':True})

if __name__ == '__main__':
    unittest.main()
