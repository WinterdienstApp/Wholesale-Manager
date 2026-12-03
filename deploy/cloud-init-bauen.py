#!/usr/bin/env python3
"""Baut die Erstausstattung (cloud-init) für einen neuen Server.
Aufruf: DOMAIN=… SETUP_CODE=… python3 deploy/cloud-init-bauen.py > user-data.yml
Passwörter der Datenbank werden erst auf dem Server erzeugt und verlassen ihn nie."""
import base64
import json
import os
from pathlib import Path

here = Path(__file__).parent
domain = os.environ["DOMAIN"]
code = os.environ["SETUP_CODE"]
assert len(code) >= 24 and all(c.isalnum() or c in "-_" for c in code)


def f(path, content, mode="0644"):
    return {"path": path, "permissions": mode, "encoding": "b64",
            "content": base64.b64encode(content.encode()).decode()}


hook_unit = """[Unit]
Description=Großhandel Auslieferungs-Dienst
After=network-online.target docker.service
[Service]
ExecStart=/usr/bin/python3 /opt/grosshandel/deploy-hook.py
Restart=always
# Eine laufende Auslieferung nicht abbrechen, wenn der Dienst neu startet
KillMode=process
[Install]
WantedBy=multi-user.target
"""
backup_service = """[Unit]
Description=Großhandel Datenbanksicherung
[Service]
Type=oneshot
ExecStart=/opt/grosshandel/backup.sh
"""
backup_timer = """[Unit]
Description=Großhandel Datenbanksicherung täglich
[Timer]
OnCalendar=*-*-* 03:15:00
Persistent=true
[Install]
WantedBy=timers.target
"""
env_script = f"""#!/usr/bin/env bash
set -euo pipefail
umask 077
cd /opt/grosshandel
[ -f .env ] && exit 0
IP4=$(curl -s --max-time 10 http://169.254.169.254/hetzner/v1/metadata/public-ipv4 || true)
ALT=""
[ -n "$IP4" ] && ALT="$(echo "$IP4" | tr . -).sslip.io"
if [ -n "$ALT" ]; then sed -i "s/__ALT_DOMAIN__/$ALT/" /etc/caddy/Caddyfile; else sed -i "s/, __ALT_DOMAIN__//" /etc/caddy/Caddyfile; fi
cat > .env <<EOT
DOMAIN={domain}
ALT_DOMAIN=$ALT
OWNER_DB_PASSWORD=$(openssl rand -hex 24)
AUTHENTICATOR_PASSWORD=$(openssl rand -hex 32)
JWT_SECRET=$(openssl rand -hex 32)
INTEGRATIONS_KEY=$(openssl rand -hex 32)
SETUP_CODE={code}
EOT
"""
sshd = "PasswordAuthentication no\nKbdInteractiveAuthentication no\n"
caddy_wait = (here / "Caddyfile").read_text().replace("__DOMAIN__", domain)

cfg = {
    "package_update": True,
    "package_upgrade": True,
    "packages": ["docker.io", "docker-compose-v2", "caddy", "python3-jwt", "python3-cryptography", "unattended-upgrades", "curl", "openssl"],
    "write_files": [
        f("/opt/grosshandel/deploy-hook.py", (here / "deploy-hook.py").read_text(), "0700"),
        f("/opt/grosshandel/deploy.sh", (here / "deploy.sh").read_text(), "0700"),
        f("/opt/grosshandel/backup.sh", (here / "backup.sh").read_text(), "0700"),
        f("/opt/grosshandel/env-anlegen.sh", env_script, "0700"),
        f("/etc/systemd/system/grosshandel-hook.service", hook_unit),
        f("/etc/systemd/system/grosshandel-backup.service", backup_service),
        f("/etc/systemd/system/grosshandel-backup.timer", backup_timer),
        f("/etc/ssh/sshd_config.d/90-grosshandel.conf", sshd),
        f("/etc/caddy/Caddyfile", caddy_wait),
    ],
    "runcmd": [
        ["bash", "/opt/grosshandel/env-anlegen.sh"],
        ["rm", "-f", "/opt/grosshandel/env-anlegen.sh"],
        ["systemctl", "daemon-reload"],
        ["systemctl", "enable", "--now", "docker", "caddy", "grosshandel-hook", "grosshandel-backup.timer", "unattended-upgrades"],
        ["systemctl", "reload", "ssh"],
        ["systemctl", "restart", "caddy"],
    ],
}
# JSON ist gültiges YAML – so gibt es keine Probleme mit Sonderzeichen
print("#cloud-config\n" + json.dumps(cfg, ensure_ascii=False, indent=1))
