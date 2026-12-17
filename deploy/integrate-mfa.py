"""Run from the account-production worktree after bringing in the MFA files."""
from pathlib import Path
import re

path = Path('src/account.tsx')
text = path.read_text()
if '<TwoFactor ' in text:
    raise SystemExit('Already integrated.')
start = text.index('function Security(')
end = text.index('function Developer(', start)
security = text[start:end]
security = re.sub(r'  const \[mfa,.*?  const \[keys,', '  const [keys,', security, flags=re.S)
refresh = security.index('    const results = await Promise.allSettled')
effect = security.index('  useEffect(',refresh)
security = security[:refresh] + """    try {
      setKeys(await passkeys())
      warn('')
    } catch { warn('Passkeys could not be loaded.') }
  }
""" + security[effect:]
first = security.index('<Block')
second = security.index('<Block', first+6)
if 'Two-factor authentication' not in security[first:second] or 'Passkeys' not in security[second:second+150] or 'function passkeys(' not in security:
    raise SystemExit('Unexpected Security layout. No changes made.')
security = security[:first] + '<TwoFactor email={email} renderCode={uri => <QRCodeSVG size={180} marginSize={4} value={uri}/>}/>\n      ' + security[second:]
text = text[:start] + security + text[end:]
text = "import { TwoFactor } from './two-factor'\n" + text
for name in ['updateMFAPreference','fetchMFAPreference','setUpTOTP','verifyTOTPSetup']:
    text = text.replace('  '+name+',\n','')
if 'import { TwoFactor }' not in text or 'VITE_OPTIONAL_MFA' in text:
    raise SystemExit('Check account imports. No changes made.')
path.write_text(text)
