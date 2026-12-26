"""Transfer only the checked server archive to a fresh user-selected Docker host."""
import hashlib
from pathlib import Path
import re
import subprocess
import sys
import zipfile
from build_play import OUTPUT, origin, require

def target(value):
    user,sep,hostname = value.strip().partition('@')
    require(sep and re.fullmatch(r'[a-z_][a-z0-9_-]{0,31}',user), 'Enter a Linux username and hostname.')
    require(hostname and '://' not in hostname and '/' not in hostname, 'Use only the DNS hostname.')
    return user+'@'+origin(hostname).removeprefix('https://')

def check_archive(archive):
    with zipfile.ZipFile(archive) as z:
        base='WayMate-Server/'
        manifest=base+'SHA256SUMS'
        expected={}
        for line in z.read(manifest).decode().splitlines():
            digest, name=line.split('  ',1)
            require(re.fullmatch(r'[a-zA-Z0-9_./-]+',name) and not name.startswith(('/','-'))
                    and '..' not in name.split('/'), 'Invalid package path.')
            expected[base+name]=digest
        require(len(z.namelist())==len(expected)+1 and set(z.namelist())==set(expected)|{manifest},'Unexpected archive entries.')
        for name,digest in expected.items():
            require(hashlib.sha256(z.read(name)).hexdigest()==digest,'Changed file in archive.')
    return hashlib.sha256(archive.read_bytes()).hexdigest()

def install(archive):
    sha=check_archive(archive)
    print('Use a new Linux host running Docker Engine, Compose v2 and unzip.')
    print('The server needs a public hostname and ports 80 and 443. This starts a private WayMate service.')
    remote=target(input('SSH login for the server (username@hostname) > '))
    ssh=['ssh','-o','ForwardAgent=no','-o','ClearAllForwardings=yes','-o','ConnectTimeout=15']
    path=subprocess.check_output([*ssh,remote,'set -e; command -v unzip >/dev/null; command -v sha256sum >/dev/null; '
                                  'docker compose version >/dev/null; docker info >/dev/null; '
                                  'umask 077; cd "$HOME"; mktemp -d waymate.XXXXXXXXXXXX'],text=True).strip()
    require(re.fullmatch(r'waymate\.[a-zA-Z0-9]{12}',path),'Unexpected installation directory.')
    print('Server folder created at ~/'+path,flush=True)
    with archive.open('rb') as source:
        subprocess.run([*ssh,remote,f'cd "$HOME/{path}" && umask 077 && cat > server.zip'],stdin=source,check=True)
    command=(f'cd "$HOME/{path}" && echo "{sha}  server.zip" | sha256sum --check - && '
             'unzip -q server.zip && cd WayMate-Server && bash scripts/start_private_host.sh')
    subprocess.run([*ssh,'-t',remote,command],check=True)

if __name__=='__main__':
    archive=OUTPUT/'WayMate-Server.zip'
    try:
        if sys.argv[1:]==['--verify']:
            print('Verified archive SHA-256',check_archive(archive))
        elif len(sys.argv)==1:
            install(archive)
        else:
            sys.exit('Unknown argument.')
    except (ValueError,OSError,subprocess.CalledProcessError,EOFError,zipfile.BadZipFile) as exc:
        sys.exit('Installation stopped. '+str(exc))
