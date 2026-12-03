/**
 * Signierte Tokens (HS256) ohne Fremdpakete.
 * Ein Token dient zugleich als Sitzungs-Cookie und als Ausweis gegenüber der internen
 * Datenschnittstelle (PostgREST) – dort greift damit die Row-Level-Security des Benutzers.
 * Funktioniert in Node und in der Middleware (Web Crypto).
 */
export interface Claims {
  sub?: string;
  role: "authenticated" | "service_role";
  exp: number;
  iat?: number;
  name?: string;
}

const enc = new TextEncoder();
const b64url = (b: ArrayBuffer | Uint8Array) =>
  btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const fromB64url = (s: string) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4)), (c) => c.charCodeAt(0));

async function key(secret: string) {
  if (!secret || secret.length < 32) throw new Error("JWT_SECRET fehlt oder ist zu kurz (mind. 32 Zeichen)");
  return crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
}

export async function signJwt(claims: Claims, secret: string): Promise<string> {
  const head = b64url(enc.encode(JSON.stringify({ alg: "HS256", typ: "JWT" })));
  const body = b64url(enc.encode(JSON.stringify({ iat: Math.floor(Date.now() / 1000), ...claims })));
  const sig = await crypto.subtle.sign("HMAC", await key(secret), enc.encode(`${head}.${body}`));
  return `${head}.${body}.${b64url(sig)}`;
}

export async function verifyJwt(token: string | undefined | null, secret: string): Promise<Claims | null> {
  if (!token) return null;
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  try {
    const ok = await crypto.subtle.verify("HMAC", await key(secret), fromB64url(parts[2]), enc.encode(`${parts[0]}.${parts[1]}`));
    if (!ok) return null;
    const claims = JSON.parse(new TextDecoder().decode(fromB64url(parts[1]))) as Claims;
    if (!claims.exp || claims.exp < Date.now() / 1000) return null;
    return claims;
  } catch {
    return null;
  }
}

export const SESSION_COOKIE = "cwm_sitzung";
export const SESSION_DAYS = 14;
