// Standruf – Bestellruf zwischen zwei Ständen. Eigenständig: keine Pakete, keine Verbindung zum Großhandel.
// Daten: eine JSON-Datei in STANDRUF_DATEN (Zugänge und Teams), Meldungen darin nur kurz.
import http from "node:http";
import { readFileSync, writeFileSync, renameSync, mkdirSync, existsSync, appendFileSync } from "node:fs";
import { randomBytes, randomInt, scrypt, timingSafeEqual, createHash } from "node:crypto";
import { promisify } from "node:util";
import path from "node:path";
import { gueltig, kennung, neueSchluessel, senden } from "./push.mjs";
import { HERGESTELLT, NAMEN, satz, SPRACHEN } from "./texte.mjs";

const hash = promisify(scrypt);
const DIR = process.env.STANDRUF_DATEN ?? "/data/standruf";
const PORT = Number(process.env.PORT ?? 3100);
const HOST = process.env.HOSTNAME_BIND ?? "0.0.0.0";
const SICHER = process.env.STANDRUF_UNSICHER !== "1"; // nur für lokale Tests abschaltbar
const COOKIE = SICHER ? "__Host-standruf" : "standruf";
const TAG = 86_400_000;
const KONTAKT = process.env.STANDRUF_ADRESSE ?? "https://standruf.5-75-166-73.sslip.io";
const datei = (n) => readFileSync(new URL(n, import.meta.url));
const seite = datei("./index.html");
const VERSION = createHash("sha256").update(seite).digest("hex").slice(0, 12); // offene Handys laden bei neuer Version selbst neu
const DATEIEN = {
  "/sw.js": ["text/javascript; charset=utf-8", datei("./sw.js")],
  "/icon.png": ["image/png", datei("./icon.png")],
  "/manifest.webmanifest": ["application/manifest+json", JSON.stringify({ id: "/", name: "Standruf", short_name: "Standruf", lang: "de", start_url: "/", scope: "/", display: "standalone", background_color: "#ffc21f", theme_color: "#ffc21f", icons: [{ src: "/icon.png", sizes: "512x512", type: "image/png" }] })],
};

mkdirSync(DIR, { recursive: true });
const DATEI = path.join(DIR, "daten.json");
// Eine beschädigte Datei soll den Start abbrechen und nicht still überschrieben werden
const d = existsSync(DATEI) ? JSON.parse(readFileSync(DATEI, "utf8")) : { nutzer: {}, teams: {}, sitzungen: {} };
d.push ??= {}; // Geräte für Mitteilungen: Kennung -> {nutzer, rolle, sub}
function sichern() {
  writeFileSync(DATEI + ".neu", JSON.stringify(d), { mode: 0o600 });
  renameSync(DATEI + ".neu", DATEI);
}

if (!d.vapid) { d.vapid = neueSchluessel(); sichern(); }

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
  return { jetzt: Date.now(), version: VERSION, meldungen: t.meldungen, mitglieder: Object.values(d.nutzer).filter((n) => n.team === team).map((n) => ({ name: n.name, inhaber: n.name === t.inhaber })) };
}
function verteilen(team) {
  const text = `data: ${JSON.stringify(stand(team))}\n\n`;
  for (const s of stroeme.get(team) ?? []) s.res.write(text);
}
/* Verlauf für die Auswertung: je Team und Monat eine Datei, eine Zeile je Änderung, die letzte Zeile einer Meldung gilt */
const VERLAUF = path.join(DIR, "verlauf");
mkdirSync(VERLAUF, { recursive: true });
const monat = (ms) => new Date(ms).toISOString().slice(0, 7);
const verlaufDatei = (team, m) => path.join(VERLAUF, `${team}-${m}.jsonl`);
function buchen(team, m) {
  appendFileSync(verlaufDatei(team, monat(m.at)), JSON.stringify({ id: m.id, sorte: m.sorte, text: m.text, von: m.von, at: m.at, status: m.status, um: m.um }) + "\n", { mode: 0o600 });
}
function verlauf(team, von, bis) {
  if (!(von > 0 && bis > von && bis - von <= 32 * TAG && bis < 4e12)) throw new Fehler(400, "Ungültige Anfrage.");
  const zeilen = new Map();
  for (const m of new Set([monat(von), monat(bis - 1)])) {
    const f = verlaufDatei(team, m);
    if (!existsSync(f)) continue;
    for (const z of readFileSync(f, "utf8").split("\n")) {
      if (!z) continue;
      try { const x = JSON.parse(z); if (x.at >= von && x.at < bis) zeilen.set(x.id, x); } catch { /* halbe Zeile nach Stromausfall */ }
    }
  }
  return [...zeilen.values()].filter((x) => x.status !== "storno").sort((a, b) => a.at - b.at);
}

/* Mitteilungen für gesperrte Handys. „inhalt“ liefert zur Sprache des Handys den Text. */
const PAUSEN = [1000, 3000, 8000]; // bei vorübergehenden Fehlern gleich noch einmal
async function anGeraet(id, inhalt, gilt = () => true) {
  for (let i = 0; ; i++) {
    const g = d.push[id];
    if (!g || !gilt()) return;
    const r = await senden(g.sub, inhalt(g.sprache), d.vapid, KONTAKT);
    if (r === "weg" && d.push[id] === g) { delete d.push[id]; sichern(); }
    if (r !== "nochmal" || i >= PAUSEN.length) return;
    await new Promise((f) => setTimeout(f, PAUSEN[i]));
  }
}
function mitteilen(team, rolle, inhalt, gilt) {
  for (const [id, g] of Object.entries(d.push)) if (g.rolle === rolle && d.nutzer[g.nutzer]?.team === team) void anGeraet(id, inhalt, gilt);
}
// Jede Erinnerung hat ein eigenes Kennzeichen, damit sie nicht still die vorige ersetzt
function rufen(team, m) {
  const mal = m.erinnert ?? 0;
  mitteilen(team, "1", (l) => ({ id: m.id, titel: satz(l, "ruf", m), text: satz(l, mal ? "noch" : "von", m), tag: `${m.id}-${mal}` }), () => m.status === "offen");
}
// Offene Meldungen: ohne Empfangsbestätigung erst alle 20 Sekunden (3-mal), sonst jede Minute; höchstens 8-mal
const ERINNERN = Number(process.env.STANDRUF_ERINNERN_MS ?? 60_000);
setInterval(() => {
  let neu = false;
  for (const [id, t] of Object.entries(d.teams)) for (const m of t.meldungen) {
    const mal = m.erinnert ?? 0, abstand = !m.empfangen && mal < 3 ? ERINNERN / 3 : ERINNERN;
    if (m.status === "offen" && mal < 8 && Date.now() - (m.zuletzt ?? m.at) >= abstand) { m.erinnert = mal + 1; m.zuletzt = Date.now(); neu = true; rufen(id, m); }
  }
  if (neu) sichern();
}, Math.min(2000, ERINNERN / 3)).unref();
setInterval(() => { for (const menge of stroeme.values()) for (const s of menge) s.res.write("event: puls\ndata: 1\n\n"); }, 5000).unref();

function aufraeumen() {
  const jetzt = Date.now();
  for (const [k, z] of zaehler) if (z.bis < jetzt) zaehler.delete(k);
  for (const [k, s] of Object.entries(d.sitzungen)) if (s.bis < jetzt) delete d.sitzungen[k];
  for (const [id, t] of Object.entries(d.teams)) {
    const vorher = t.meldungen.length;
    t.meldungen = t.meldungen.filter((m) => (m.status === "offen" || m.status === "arbeit" ? jetzt - m.at < TAG : jetzt - m.um < 3_600_000));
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

// Neuer Stand einer Meldung -> von welchem Stand aus er erlaubt ist
const WECHSEL = { arbeit: ["offen"], fertig: ["offen", "arbeit"], storno: ["offen"], offen: ["arbeit", "fertig"] };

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
    const b = await lesen(req), t = cookie(req), s = t && d.sitzungen[sha(t)];
    if (s) {
      const id = kennung(wort(b.endpoint));
      if (d.push[id]?.nutzer === s.nutzer) delete d.push[id];
      delete d.sitzungen[sha(t)]; sichern();
    }
    res.setHeader("Set-Cookie", `${COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${SICHER ? "; Secure" : ""}`);
    return {};
  },
  async meldung(req) {
    const n = wer(req), b = await lesen(req), t = d.teams[n.team], id = wort(b.id);
    if (!/^[a-z0-9-]{8,40}$/.test(id) || !(b.sorte === "text" || Object.hasOwn(NAMEN.de, wort(b.sorte)))) throw new Fehler(400, "Ungültige Meldung.");
    const text = b.sorte === "text" ? wort(b.text).normalize("NFC").replace(/[\p{Cc}\s]+/gu, " ").trim() : undefined;
    if (b.sorte === "text" && !(text.length >= 1 && text.length <= 200)) throw new Fehler(400, "Der Text braucht 1 bis 200 Zeichen.");
    if (t.meldungen.some((m) => m.id === id)) return {}; // erneut gesendet: kein Doppel
    if (t.meldungen.length >= 300) throw new Fehler(429, "Zu viele Meldungen.");
    // „gewartet“: so lange hing die Meldung schon auf dem Handy von Stand 2 fest
    const gewartet = Number.isFinite(b.gewartet) ? Math.min(Math.max(0, Math.round(b.gewartet)), 900_000) : 0, jetzt = Date.now();
    const m = { id, sorte: b.sorte, text, von: n.name, at: jetzt - gewartet, zuletzt: jetzt, status: "offen" };
    t.meldungen.push(m);
    t.protokoll = [{ id, sorte: b.sorte, text, at: m.at, senden: gewartet, ankunft: null, weg: null }, ...(t.protokoll ?? [])].slice(0, 200);
    buchen(n.team, m); sichern(); verteilen(n.team); rufen(n.team, m);
    return {};
  },
  async empfang(req) {
    const n = wer(req), b = await lesen(req), t = d.teams[n.team], m = t.meldungen.find((x) => x.id === b.id);
    if (!m || m.empfangen) return {};
    m.empfangen = Date.now();
    const p = t.protokoll?.find((x) => x.id === m.id);
    if (p) { p.ankunft = m.empfangen - m.at - p.senden; p.weg = b.weg === "push" ? "push" : "offen"; }
    sichern(); verteilen(n.team);
    return {};
  },
  async status(req) {
    const n = wer(req), b = await lesen(req), m = d.teams[n.team].meldungen.find((x) => x.id === b.id);
    const vorher = m?.status;
    if (!m) throw new Fehler(400, "Diese Meldung gibt es nicht mehr.");
    if (vorher === b.status) return {}; // doppelt getippt
    if (!Object.hasOwn(WECHSEL, wort(b.status)) || !WECHSEL[b.status].includes(vorher)) throw new Fehler(409, "Das geht bei dieser Meldung nicht mehr.");
    m.status = b.status; m.um = Date.now();
    sichern(); verteilen(n.team);
    buchen(n.team, m);
    const art = HERGESTELLT.includes(m.sorte) ? "arbeit" : "vor";
    if (m.status === "arbeit") mitteilen(n.team, "2", (l) => ({ titel: satz(l, art, m), text: satz(l, "dran"), tag: m.id + "-arbeit" }), () => m.status === "arbeit");
    if (m.status === "fertig") mitteilen(n.team, "2", (l) => ({ titel: satz(l, "fertig", m), text: satz(l, "holen"), tag: m.id + "-fertig" }), () => m.status === "fertig");
    return {};
  },
  async geraet(req) {
    const n = wer(req), b = await lesen(req);
    if (!gueltig(b.sub) || !["", "1", "2"].includes(b.rolle)) throw new Fehler(400, "Dieses Gerät kann keine Mitteilungen empfangen.");
    const id = kennung(b.sub.endpoint), nutzer = schluessel(n.name);
    if (!d.push[id] && Object.values(d.push).filter((g) => g.nutzer === nutzer).length >= 10) throw new Fehler(400, "Zu viele Geräte.");
    d.push[id] = { nutzer, rolle: b.rolle, sprache: SPRACHEN.includes(b.sprache) ? b.sprache : "de", sub: { endpoint: b.sub.endpoint, keys: { p256dh: b.sub.keys.p256dh, auth: b.sub.keys.auth } } };
    sichern();
    return {};
  },
  async probe(req) {
    const n = wer(req), b = await lesen(req), id = kennung(wort(b.endpoint)), nutzer = schluessel(n.name);
    if (d.push[id]?.nutzer !== nutzer) throw new Fehler(400, "Mitteilungen sind auf diesem Gerät nicht eingeschaltet.");
    begrenzen("probe:" + nutzer, 10, 600_000);
    setTimeout(() => { if (d.push[id]?.nutzer === nutzer) void anGeraet(id, (l) => ({ titel: satz(l, "test"), text: satz(l, "testText"), tag: "probe" })); }, 10_000).unref();
    return {};
  },
  async entfernen(req) {
    const n = wer(req), b = await lesen(req), t = d.teams[n.team], k = schluessel(wort(b.name)), x = d.nutzer[k];
    if (t.inhaber !== n.name) throw new Fehler(403, "Das kann nur der Inhaber.");
    if (!x || x.team !== n.team || x === n) throw new Fehler(400, "Diesen Zugang gibt es nicht.");
    delete d.nutzer[k];
    for (const [s, v] of Object.entries(d.sitzungen)) if (v.nutzer === k) delete d.sitzungen[s];
    for (const [id, g] of Object.entries(d.push)) if (g.nutzer === k) delete d.push[id];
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
        "Content-Security-Policy": "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; img-src 'self' data:; manifest-src 'self'; worker-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'" });
      return res.end(seite);
    }
    if (req.method === "GET" && Object.hasOwn(DATEIEN, p)) { res.writeHead(200, { "Content-Type": DATEIEN[p][0], "Cache-Control": "no-cache" }); return res.end(DATEIEN[p][1]); }
    if (req.method === "GET" && p === "/api/pushkey") { wer(req); return json(200, { key: d.vapid.oeffentlich }); }
    if (req.method === "GET" && p === "/api/protokoll") return json(200, { zeilen: (d.teams[wer(req).team].protokoll ?? []).slice(0, 40) });
    if (req.method === "GET" && p === "/api/verlauf") {
      const n = wer(req), q = new URL(req.url, "http://x").searchParams;
      return json(200, { zeilen: verlauf(n.team, Number(q.get("von")), Number(q.get("bis"))) });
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
