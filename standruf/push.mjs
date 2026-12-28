// Push-Mitteilungen (Web Push) ohne Zusatzpakete: Verschlüsselung nach RFC 8291/8188, Ausweis nach RFC 8292 (VAPID).
import { createCipheriv, createECDH, createHash, createHmac, createPrivateKey, randomBytes, sign } from "node:crypto";

const hmac = (k, ...d) => { const h = createHmac("sha256", k); for (const x of d) h.update(x); return h.digest(); };
const b64 = (x) => Buffer.from(x).toString("base64url");
const eins = Buffer.from([1]);

export function verschluesseln(text, p256dh, auth, { salz = randomBytes(16), privat } = {}) {
  const ua = Buffer.from(p256dh, "base64url"), ecdh = createECDH("prime256v1");
  if (privat) ecdh.setPrivateKey(privat); else ecdh.generateKeys();
  const as = ecdh.getPublicKey(), geheim = ecdh.computeSecret(ua);
  const ikm = hmac(hmac(Buffer.from(auth, "base64url"), geheim), "WebPush: info\0", ua, as, eins);
  const prk = hmac(salz, ikm);
  const cek = hmac(prk, "Content-Encoding: aes128gcm\0", eins).subarray(0, 16);
  const nonce = hmac(prk, "Content-Encoding: nonce\0", eins).subarray(0, 12);
  const c = createCipheriv("aes-128-gcm", cek, nonce), satz = Buffer.alloc(4);
  satz.writeUInt32BE(4096);
  return Buffer.concat([salz, satz, Buffer.from([as.length]), as, c.update(text), c.update(Buffer.from([2])), c.final(), c.getAuthTag()]);
}

export function neueSchluessel() {
  const e = createECDH("prime256v1"); e.generateKeys();
  // führende Nullen erhalten: der private Teil hat immer 32 Byte
  return { oeffentlich: b64(e.getPublicKey()), privat: b64(Buffer.concat([Buffer.alloc(32), e.getPrivateKey()]).subarray(-32)) };
}

export function ausweis(endpoint, s, kontakt) {
  const o = Buffer.from(s.oeffentlich, "base64url");
  const key = createPrivateKey({ format: "jwk", key: { kty: "EC", crv: "P-256", x: b64(o.subarray(1, 33)), y: b64(o.subarray(33)), d: s.privat } });
  const t = b64(JSON.stringify({ typ: "JWT", alg: "ES256" })) + "." + b64(JSON.stringify({ aud: new URL(endpoint).origin, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: kontakt }));
  return `vapid t=${t}.${b64(sign("sha256", Buffer.from(t), { key, dsaEncoding: "ieee-p1363" }))}, k=${s.oeffentlich}`;
}

// Nur echte Push-Dienste zulassen, damit der Server nicht an beliebige Adressen sendet
const DIENSTE = /^(web\.push\.apple\.com|[a-z0-9-]+\.push\.apple\.com|fcm\.googleapis\.com|updates\.push\.services\.mozilla\.com|[a-z0-9-]+\.notify\.windows\.com)$/;
export function gueltig(s) {
  try {
    const u = new URL(s.endpoint);
    return s.endpoint.length < 1000 && u.protocol === "https:" && !u.port && !u.username && DIENSTE.test(u.hostname) &&
      Buffer.from(s.keys.p256dh, "base64url").length === 65 && Buffer.from(s.keys.auth, "base64url").length === 16;
  } catch { return false; }
}
export const kennung = (endpoint) => createHash("sha256").update(endpoint).digest("hex").slice(0, 32);

/** "ok", "weg" (Gerät abgemeldet, vergessen), "nochmal" (vorübergehend) oder "nein" (dauerhaft abgelehnt). */
export async function senden(sub, inhalt, schluessel, kontakt) {
  try {
    const a = await fetch(sub.endpoint, {
      method: "POST", redirect: "error", signal: AbortSignal.timeout(5_000),
      headers: { TTL: "600", Urgency: "high", "Content-Encoding": "aes128gcm", "Content-Type": "application/octet-stream", Authorization: ausweis(sub.endpoint, schluessel, kontakt) },
      body: verschluesseln(JSON.stringify(inhalt), sub.keys.p256dh, sub.keys.auth),
    });
    if (!a.ok) console.error("Push abgelehnt:", new URL(sub.endpoint).hostname, a.status, (await a.text()).slice(0, 200));
    if (a.ok) return "ok";
    if (a.status === 404 || a.status === 410) return "weg";
    return a.status === 429 || a.status >= 500 ? "nochmal" : "nein";
  } catch (e) { console.error("Push nicht gesendet:", e.name); return "nochmal"; }
}
