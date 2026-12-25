// Standruf – Bestellruf zwischen zwei Ständen. Eigenständig: keine Pakete, keine Verbindung zum Großhandel.
// Daten: eine JSON-Datei in STANDRUF_DATEN (Zugänge und Teams), Meldungen darin nur kurz.
import http from "node:http";
import { readFileSync, writeFileSync, renameSync, mkdirSync, existsSync } from "node:fs";
import { randomBytes, randomInt, scrypt, timingSafeEqual, createHash } from "node:crypto";
import { promisify } from "node:util";
import path from "node:path";

const hash = promisify(scrypt);
const DIR = process.env.STANDRUF_DATEN ?? "/data/standruf";
const PORT = Number(process.env.PORT ?? 3100);
const HOST = process.env.HOSTNAME_BIND ?? "0.0.0.0";
const SICHER = process.env.STANDRUF_UNSICHER !== "1"; // nur für lokale Tests abschaltbar
const COOKIE = SICHER ? "__Host-standruf" : "standruf";
const TAG = 86_400_000;
const seite = readFileSync(new URL("./index.html", import.meta.url));

mkdirSync(DIR, { recursive: true });
const DATEI = path.join(DIR, "daten.json");
// Eine beschädigte Datei soll den Start abbrechen und nicht still überschrieben werden
const d = existsSync(DATEI) ? JSON.parse(readFileSync(DATEI, "utf8")) : { nutzer: {}, teams: {}, sitzungen: {} };
function sichern() {
  writeFileSync(DATEI + ".neu", JSON.stringify(d), { mode: 0o600 });
  renameSync(DATEI + ".neu", DATEI);
}

class Fehler extends Error { constructor(code, text) { super(text); this.code = code; } }
const sha = (t) => createHash("sha256").update(t).digest("hex");
const ZEICHEN = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
const neuerCode = () => Array.from({ length: 8 }, () => ZEICHEN[randomInt(ZEICHEN.length)]).join("");
const schluessel = (name) => "n:" + name.normalize("NFKC").toLowerCase();

/* Begrenzung gegen Ausprobieren und Massenanmeldungen */
const zaehler = new Map();
function begrenzen(k, max, ms) {
  const jetzt = Date.now(), z = zaehler.get(k);
  if (!z || z.bis < jetzt) { zaehler.set(k, { n: 1, bis: jetzt + ms }); return; }
  if (++z.n > max) throw new Fehler(429, "Zu viele Versuche. Bitte später noch einmal probieren.");
}

/* Live-Verbindungen */
const stroeme = new Map(); // Team -> Set von {res, nutzer}
function stand(team) {
  const t = d.teams[team];
  return { jetzt: Date.now(), meldungen: t.meldungen, mitglieder: Object.values(d.nutzer).filter((n) => n.team === team).map((n) => ({ name: n.name, inhaber: n.name === t.inhaber })) };
}
function verteilen(team) {
  const text = `data: ${JSON.stringify(stand(team))}\n\n`;
  for (const s of stroeme.get(team) ?? []) s.res.write(text);
}
function aufraeumen() {
  const jetzt = Date.now();
  for (const [k, z] of zaehler) if (z.bis < jetzt) zaehler.delete(k);
  for (const [k, s] of Object.entries(d.sitzungen)) if (s.bis < jetzt) delete d.sitzungen[k];
  for (const [id, t] of Object.entries(d.teams)) {
    const vorher = t.meldungen.length;
    t.meldungen = t.meldungen.filter((m) => (m.status === "offen" ? jetzt - m.at < TAG : jetzt - m.um < 3_600_000));
    if (t.meldungen.length !== vorher) verteilen(id);
  }
  sichern();
}
setInterval(aufraeumen, 600_000).unref();
setInterval(() => { for (const id of stroeme.keys()) verteilen(id); }, 15_000).unref();

const cookie = (req) => (req.headers.cookie ?? "").split(/;\s*/).find((c) => c.startsWith(COOKIE + "="))?.slice(COOKIE.length + 1);
function wer(req) {
  const t = cookie(req), s = t && d.sitzungen[sha(t)];
  const n = s && s.bis > Date.now() ? d.nutzer[s.nutzer] : null;
  if (!n) throw new Fehler(401, "Bitte anmelden.");
  return n;
}
function anmeldenAls(res, n) {
  const t = randomBytes(32).toString("base64url");
  d.sitzungen[sha(t)] = { nutzer: schluessel(n.name), bis: Date.now() + 180 * TAG };
  sichern();
  res.setHeader("Set-Cookie", `${COOKIE}=${t}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${180 * 86400}${SICHER ? "; Secure" : ""}`);
}
const profil = (n) => { const t = d.teams[n.team], inhaber = t.inhaber === n.name; return { name: n.name, inhaber, code: inhaber ? t.code : null }; };

async function lesen(req) {
  if (!(req.headers["content-type"] ?? "").startsWith("application/json")) throw new Fehler(415, "Ungültige Anfrage.");
  let text = "";
  for await (const c of req) { text += c; if (text.length > 4000) throw new Fehler(413, "Zu groß."); }
  let b; try { b = JSON.parse(text || "{}"); } catch { throw new Fehler(400, "Ungültige Anfrage."); }
  if (!b || typeof b !== "object" || Array.isArray(b)) throw new Fehler(400, "Ungültige Anfrage.");
  return b;
}
const wort = (v) => (typeof v === "string" ? v : "");

const wege = {
  async registrieren(req, res, ip) {
    const b = await lesen(req);
    const name = wort(b.name).normalize("NFKC").trim().replace(/\s+/g, " "), pw = wort(b.passwort);
    const code = wort(b.code).toUpperCase().replace(/[^A-Z0-9]/g, "");
    if (name.length < 2 || name.length > 40 || /[\p{C}<>]/u.test(name)) throw new Fehler(400, "Der Name braucht 2 bis 40 Zeichen.");
    if (pw.length < 8 || pw.length > 200) throw new Fehler(400, "Das Passwort braucht mindestens 8 Zeichen.");
    begrenzen("reg:" + ip, 20, 3_600_000);
    let team = null;
    if (code) {
      team = Object.keys(d.teams).find((id) => d.teams[id].code === code);
      if (!team) throw new Fehler(400, "Diesen Team-Code gibt es nicht.");
      if (Object.values(d.nutzer).filter((n) => n.team === team).length >= 20) throw new Fehler(400, "Das Team ist voll (20 Zugänge).");
    } else if (Object.keys(d.teams).length >= 100) throw new Fehler(400, "Zurzeit sind keine neuen Teams möglich.");
    const salz = randomBytes(16).toString("hex"), h = (await hash(pw, salz, 64)).toString("hex");
    // Nach dem Warten erneut prüfen: Name und Team können sich inzwischen geändert haben
    if (d.nutzer[schluessel(name)]) throw new Fehler(409, "Dieser Name ist schon vergeben.");
    if (code && d.teams[team]?.code !== code) throw new Fehler(400, "Diesen Team-Code gibt es nicht.");
    if (!team) { team = randomBytes(8).toString("hex"); d.teams[team] = { inhaber: name, code: neuerCode(), meldungen: [] }; }
    const n = (d.nutzer[schluessel(name)] = { name, salz, hash: h, team });
    anmeldenAls(res, n); verteilen(team);
    return profil(n);
  },
  async anmelden(req, res, ip) {
    const b = await lesen(req), k = schluessel(wort(b.name).trim().replace(/\s+/g, " ")), pw = wort(b.passwort).slice(0, 200);
    begrenzen("ip:" + ip, 60, 900_000); begrenzen("an:" + ip + k, 10, 900_000);
    const n = d.nutzer[k];
    const h = await hash(pw, n?.salz ?? "leer", 64);
    if (!n || !timingSafeEqual(h, Buffer.from(n.hash, "hex"))) throw new Fehler(401, "Name oder Passwort stimmt nicht.");
    zaehler.delete("an:" + ip + k);
    anmeldenAls(res, n);
    return profil(n);
  },
  async abmelden(req, res) {
    await lesen(req);
    const t = cookie(req); if (t) { delete d.sitzungen[sha(t)]; sichern(); }
    res.setHeader("Set-Cookie", `${COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${SICHER ? "; Secure" : ""}`);
    return {};
  },
  async meldung(req) {
    const n = wer(req), b = await lesen(req), t = d.teams[n.team], id = wort(b.id);
    if (!/^[a-z0-9-]{8,40}$/.test(id) || !["zucker", "schoko"].includes(b.sorte)) throw new Fehler(400, "Ungültige Meldung.");
    if (t.meldungen.some((m) => m.id === id)) return {}; // erneut gesendet: kein Doppel
    if (t.meldungen.length >= 300) throw new Fehler(429, "Zu viele Meldungen.");
    t.meldungen.push({ id, sorte: b.sorte, von: n.name, at: Date.now(), status: "offen" });
    sichern(); verteilen(n.team);
    return {};
  },
  async status(req) {
    const n = wer(req), b = await lesen(req), m = d.teams[n.team].meldungen.find((x) => x.id === b.id);
    if (!m || !["offen", "fertig", "storno"].includes(b.status)) throw new Fehler(400, "Diese Meldung gibt es nicht mehr.");
    m.status = b.status; m.um = Date.now();
    sichern(); verteilen(n.team);
    return {};
  },
  async entfernen(req) {
    const n = wer(req), b = await lesen(req), t = d.teams[n.team], k = schluessel(wort(b.name)), x = d.nutzer[k];
    if (t.inhaber !== n.name) throw new Fehler(403, "Das kann nur der Inhaber.");
    if (!x || x.team !== n.team || x === n) throw new Fehler(400, "Diesen Zugang gibt es nicht.");
    delete d.nutzer[k];
    for (const [s, v] of Object.entries(d.sitzungen)) if (v.nutzer === k) delete d.sitzungen[s];
    for (const s of [...(stroeme.get(n.team) ?? [])]) if (s.nutzer === k) { stroeme.get(n.team).delete(s); s.res.end(); }
    t.code = neuerCode(); // der alte Code soll nicht weiter gelten
    sichern(); verteilen(n.team);
    return profil(n);
  },
};

function ereignisse(req, res) {
  const n = wer(req), menge = stroeme.get(n.team) ?? new Set();
  if (menge.size >= 60) throw new Fehler(429, "Zu viele Geräte verbunden.");
  stroeme.set(n.team, menge);
  res.writeHead(200, { "Content-Type": "text/event-stream; charset=utf-8", "Cache-Control": "no-store", "X-Accel-Buffering": "no" });
  const s = { res, nutzer: schluessel(n.name) };
  menge.add(s);
  res.on("error", () => {});
  res.on("close", () => { menge.delete(s); if (!menge.size) stroeme.delete(n.team); });
  res.write(`retry: 2000\ndata: ${JSON.stringify(stand(n.team))}\n\n`);
}

const server = http.createServer(async (req, res) => {
  const p = (req.url ?? "/").split("?")[0];
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Referrer-Policy", "no-referrer");
  const json = (code, o) => { res.writeHead(code, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" }); res.end(JSON.stringify(o)); };
  try {
    if (req.method === "GET" && p === "/") {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-cache",
        "Content-Security-Policy": "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; img-src data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'" });
      return res.end(seite);
    }
    if (req.method === "GET" && p === "/gesund") return json(200, { ok: true });
    if (req.method === "GET" && p === "/api/ich") return json(200, profil(wer(req)));
    if (req.method === "GET" && p === "/api/ereignisse") return ereignisse(req, res);
    const weg = p.startsWith("/api/") && Object.hasOwn(wege, p.slice(5)) ? wege[p.slice(5)] : null;
    if (req.method !== "POST" || !weg) throw new Fehler(404, "Nicht gefunden.");
    // Caddy hängt die echte Adresse hinten an
    const ip = String(req.headers["x-forwarded-for"] ?? req.socket.remoteAddress).split(",").pop().trim();
    json(200, await weg(req, res, ip));
  } catch (e) {
    if (!(e instanceof Fehler)) console.error(e);
    if (!res.headersSent) json(e instanceof Fehler ? e.code : 500, { fehler: e instanceof Fehler ? e.message : "Da ist etwas schiefgelaufen." }); else res.end();
  }
});
server.listen(PORT, HOST, () => console.log(`Standruf läuft auf ${PORT}`));
for (const s of ["SIGTERM", "SIGINT"]) process.on(s, () => { sichern(); process.exit(0); });
