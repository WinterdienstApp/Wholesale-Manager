/** Passwort-Hashing mit scrypt (Node-Bordmittel). Format: scrypt$N$r$p$salt$hash (base64) */
import { randomBytes, scrypt as _scrypt, timingSafeEqual, type ScryptOptions } from "node:crypto";

const scrypt = (pw: string, salt: Buffer, len: number, opts: ScryptOptions) =>
  new Promise<Buffer>((res, rej) => _scrypt(pw, salt, len, opts, (e, k) => (e ? rej(e) : res(k))));

const N = 2 ** 15, R = 8, P = 1, LEN = 32;

export async function hashPassword(pw: string): Promise<string> {
  if (pw.length < 10) throw new Error("Das Passwort muss mindestens 10 Zeichen haben.");
  const salt = randomBytes(16);
  const h = await scrypt(pw, salt, LEN, { N, r: R, p: P, maxmem: 128 * N * R * 2 });
  return `scrypt$${N}$${R}$${P}$${salt.toString("base64")}$${h.toString("base64")}`;
}

export async function verifyPassword(pw: string, stored: string | null | undefined): Promise<boolean> {
  if (!stored?.startsWith("scrypt$")) return false;
  const [, n, r, p, salt, hash] = stored.split("$");
  const expected = Buffer.from(hash, "base64");
  const h = await scrypt(pw, Buffer.from(salt, "base64"), expected.length, { N: Number(n), r: Number(r), p: Number(p), maxmem: 128 * Number(n) * Number(r) * 2 });
  return h.length === expected.length && timingSafeEqual(h, expected);
}
