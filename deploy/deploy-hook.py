#!/usr/bin/env python3
"""
Auslieferungs-Dienst auf dem Server (nur 127.0.0.1:9000, von außen über Caddy /_ausliefern).

Nimmt nur Aufträge an, die nachweislich vom Auslieferungs-Ablauf dieses GitHub-Repositorys auf
dem Zweig main kommen: GitHub stellt dafür ein signiertes, wenige Minuten gültiges Ausweis-Token
aus (OIDC). Es gibt auf dem Server keinen dauerhaften Schlüssel für GitHub.
"""
import fcntl
import json
import shutil
import os
import re
import subprocess
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import jwt  # python3-jwt

ISSUER = "https://token.actions.githubusercontent.com"
AUDIENCE = "grosshandel-ausliefern"
REPO = "WinterdienstApp/Wholesale-Manager"
REPO_ID = "1481661565"
WORKFLOW = f"{REPO}/.github/workflows/ausliefern.yml@refs/heads/main"
IMAGE_RE = re.compile(r"^ghcr\.io/winterdienstapp/wholesale-manager@sha256:[0-9a-f]{64}$")
# Zweiter Sicherungsort (optional, aus GitHub-Geheimnissen): Ziel „u123456@u123456.your-storagebox.de“
BACKUP_ZIEL_RE = re.compile(r"^[a-z0-9][a-z0-9-]{1,40}@[a-z0-9][a-z0-9.-]{3,120}$")
STATUS = "/var/lib/grosshandel/sicherung.json"


def backup_env(body: dict) -> dict:
    """Prüft die optionalen Zugangsdaten für den zweiten Sicherungsort (sonst leer)."""
    b = body.get("backup")
    if not b:
        return {}
    if not isinstance(b, dict):
        raise ValueError("ungültige Sicherungsangaben")
    ziel, zpw, pw = str(b.get("ziel", "")), str(b.get("ziel_passwort", "")), str(b.get("passwort", ""))
    if not BACKUP_ZIEL_RE.match(ziel):
        raise ValueError("Sicherungsziel ungültig")
    for v in (zpw, pw):
        if not (12 <= len(v) <= 200) or any(c in v for c in "\n\r\0"):
            raise ValueError("Sicherungs-Passwort ungültig (12–200 Zeichen)")
    return {"BACKUP_ZIEL": ziel, "BACKUP_ZIEL_PASSWORT": zpw, "BACKUP_PASSWORT": pw}
USED = "/var/lib/grosshandel/benutzte-tokens"
jwks = jwt.PyJWKClient(f"{ISSUER}/.well-known/jwks")


def verify(token: str) -> dict:
    key = jwks.get_signing_key_from_jwt(token).key
    c = jwt.decode(token, key, algorithms=["RS256"], audience=AUDIENCE, issuer=ISSUER,
                   options={"require": ["exp", "iat", "jti", "sub"]})
    if c.get("repository") != REPO or str(c.get("repository_id")) != REPO_ID:
        raise ValueError("falsches Repository")
    if c.get("ref") != "refs/heads/main" or c.get("job_workflow_ref") != WORKFLOW:
        raise ValueError("nicht vom Auslieferungs-Ablauf auf main")
    os.makedirs(os.path.dirname(USED), exist_ok=True)
    with open(USED, "a+") as f:
        fcntl.flock(f, fcntl.LOCK_EX)
        f.seek(0)
        if c["jti"] in f.read().split():
            raise ValueError("Token wurde schon benutzt")
        f.write(c["jti"] + "\n")
    return c


class Handler(BaseHTTPRequestHandler):
    def log_message(self, fmt, *args):
        print("%s %s" % (self.address_string(), fmt % args), flush=True)

    def reply(self, code: int, text: str):
        self.send_response(code)
        self.send_header("Content-Type", "text/plain; charset=utf-8")
        self.end_headers()
        self.wfile.write(text.encode())

    def do_POST(self):
        if self.path != "/_ausliefern":
            return self.reply(404, "nicht gefunden\n")
        auth = self.headers.get("Authorization", "")
        if not auth.startswith("Bearer "):
            return self.reply(401, "kein Ausweis\n")
        try:
            verify(auth[7:])
            length = int(self.headers.get("Content-Length", "0"))
            if length > 10000:
                raise ValueError("zu groß")
            body = json.loads(self.rfile.read(length))
            image, reg = body.get("image", ""), body.get("registry_token", "")
            if not IMAGE_RE.match(image) or not reg:
                raise ValueError("ungültiger Auftrag")
            extra = backup_env(body)
        except Exception as e:  # noqa: BLE001 – jede Ablehnung gleich behandeln
            return self.reply(403, f"abgelehnt: {e}\n")

        # Die Auslieferung läuft unabhängig von dieser Verbindung weiter (eigene Sitzung, Protokoll in Datei).
        # Bricht die Verbindung ab – z. B. weil der Webserver neu lädt –, wird das Update trotzdem fertig.
        with open("/run/grosshandel-ausliefern.lock", "w") as lock:
            fcntl.flock(lock, fcntl.LOCK_EX)
            os.makedirs("/var/log/grosshandel", exist_ok=True)
            logpath = time.strftime("/var/log/grosshandel/ausliefern-%Y%m%d-%H%M%S.log")
            log = open(logpath, "wb")
            env = {**os.environ, "REGISTRY_TOKEN": reg, **extra}
            p = subprocess.Popen(["/opt/grosshandel/deploy.sh", image], env=env, stdout=log,
                                 stderr=subprocess.STDOUT, start_new_session=True)
            log.close()
            client = True
            try:
                self.send_response(200)
                self.send_header("Content-Type", "text/plain; charset=utf-8")
                self.end_headers()
            except OSError:
                client = False
            with open(logpath, "rb") as f:
                while True:
                    chunk = f.read()
                    if chunk and client:
                        try:
                            self.wfile.write(chunk)
                            self.wfile.flush()
                        except OSError:
                            client = False
                    if p.poll() is not None and not chunk:
                        break
                    if not chunk:
                        time.sleep(0.5)
            rc = p.returncode
            result = f"ERGEBNIS: {'OK' if rc == 0 else 'FEHLER'} ({rc}) {time.strftime('%H:%M:%S')}\n"
            with open(logpath, "a") as f:
                f.write(result)
            print(result.strip(), flush=True)
            if client:
                try:
                    self.wfile.write(result.encode())
                except OSError:
                    pass

    def do_GET(self):
        # Stand der Sicherung am zweiten Ort (nur Zeitpunkte und ja/nein, keine Inhalte)
        if self.path == "/_ausliefern/sicherung":
            try:
                d = json.load(open(STATUS))
            except (OSError, ValueError):
                d = {}
            keys = ("letzte_sicherung", "letzte_sicherung_ok", "letzter_test", "letzter_test_ok")
            out = {k: d.get(k) for k in keys}
            # Freier Speicherplatz auf dem Server (für die Überwachung; Fotos und Sicherungen brauchen Platz)
            try:
                du = shutil.disk_usage("/")
                out["speicher_frei_prozent"] = round(du.free * 100 / du.total)
            except OSError:
                out["speicher_frei_prozent"] = None
            return self.reply(200, json.dumps(out) + "\n")
        # Ergebnis der letzten Auslieferung (ohne Inhalte) – für die Kontrolle nach einem Verbindungsabbruch
        if self.path != "/_ausliefern/stand":
            return self.reply(404, "nicht gefunden\n")
        try:
            logs = sorted(f for f in os.listdir("/var/log/grosshandel") if f.startswith("ausliefern-"))
            last = open(os.path.join("/var/log/grosshandel", logs[-1])).read().splitlines() if logs else []
            res = next((l for l in reversed(last) if l.startswith("ERGEBNIS")), "ERGEBNIS: LÄUFT" if last else "ERGEBNIS: KEINE")
        except OSError:
            res = "ERGEBNIS: KEINE"
        self.reply(200, res + "\n")

if __name__ == "__main__":
    ThreadingHTTPServer(("127.0.0.1", 9000), Handler).serve_forever()
