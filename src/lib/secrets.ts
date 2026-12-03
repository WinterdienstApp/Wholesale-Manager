/** Zugangsdaten verschlüsselt speichern (AES-256-GCM). Schlüssel INTEGRATIONS_KEY liegt nur auf dem Server. */
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

function key() {
  const k = process.env.INTEGRATIONS_KEY ?? "";
  if (!/^[0-9a-f]{64}$/i.test(k)) throw new Error("INTEGRATIONS_KEY fehlt (64 Hex-Zeichen).");
  return Buffer.from(k, "hex");
}

export function encryptSecret(plain: string): string {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", key(), iv);
  const data = Buffer.concat([c.update(plain, "utf8"), c.final()]);
  return `v1:${iv.toString("base64")}:${c.getAuthTag().toString("base64")}:${data.toString("base64")}`;
}

export function decryptSecret(enc: string): string {
  const [v, iv, tag, data] = enc.split(":");
  if (v !== "v1") throw new Error("Unbekanntes Format");
  const d = createDecipheriv("aes-256-gcm", key(), Buffer.from(iv, "base64"));
  d.setAuthTag(Buffer.from(tag, "base64"));
  return Buffer.concat([d.update(Buffer.from(data, "base64")), d.final()]).toString("utf8");
}
