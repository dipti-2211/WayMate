"""Check what Git will actually commit, including partially staged files."""
from release_audit import git, scan, findings
import re
private = re.compile(r'(?i)(?:^|/)(?:\.env(?:\..+)?|local\.properties|key\.properties|credentials\.json|id_rsa|id_ed25519|SheShield\.json)$|\.(?:secret|env|key|pem|p12|p8|pfx|jks|keystore|sqlite\w*|db|age|eml|apk|aab)$')
for raw in git('diff','--cached','--name-only','--diff-filter=ACMRT','-z').split(b'\0'):
    if not raw: continue
    path=raw.decode()
    if private.search(path) and path.split('/')[-1]!='.env.example':
        raise SystemExit('Private file staged. Commit blocked.')
    scan(path,git('show',':'+path))
if findings:
    raise SystemExit('Possible credential staged. Commit blocked. Inspect staged content privately.')
