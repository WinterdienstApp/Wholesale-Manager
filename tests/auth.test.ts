import { test } from "node:test";
import assert from "node:assert/strict";
import { signJwt, verifyJwt } from "../src/lib/jwt";
import { hashPassword, verifyPassword } from "../src/lib/password";
import { encryptSecret, decryptSecret } from "../src/lib/secrets";

const S = "a".repeat(32) + "-test-geheimnis";

test("Token: gültig, manipuliert, abgelaufen, falscher Schlüssel", async () => {
  const t = await signJwt({ role: "authenticated", sub: "u1", exp: Math.floor(Date.now() / 1000) + 60 }, S);
  assert.equal((await verifyJwt(t, S))?.sub, "u1");
  const [h, b, s] = t.split(".");
  const evil = Buffer.from(JSON.stringify({ role: "service_role", exp: 9999999999 })).toString("base64url");
  assert.equal(await verifyJwt(`${h}.${evil}.${s}`, S), null);
  assert.equal(await verifyJwt(t, S + "x"), null);
  assert.equal(await verifyJwt(await signJwt({ role: "authenticated", sub: "u1", exp: 1 }, S), S), null);
  assert.equal(await verifyJwt("kaputt", S), null);
  await assert.rejects(signJwt({ role: "authenticated", exp: 1 }, "kurz"));
});

test("Passwort: scrypt-Hash prüfen, Mindestlänge", async () => {
  const h = await hashPassword("ein-langes-passwort");
  assert.ok(h.startsWith("scrypt$"));
  assert.equal(await verifyPassword("ein-langes-passwort", h), true);
  assert.equal(await verifyPassword("falsch-falsch", h), false);
  assert.equal(await verifyPassword("x", null), false);
  await assert.rejects(hashPassword("kurz"));
});

test("Zugangsdaten werden verschlüsselt und manipulationssicher gespeichert", () => {
  process.env.INTEGRATIONS_KEY = "ab".repeat(32);
  const enc = encryptSecret("lexware-api-key-123");
  assert.ok(!enc.includes("lexware"));
  assert.equal(decryptSecret(enc), "lexware-api-key-123");
  const parts = enc.split(":");
  parts[3] = Buffer.from("anders").toString("base64");
  assert.throws(() => decryptSecret(parts.join(":")));
  process.env.INTEGRATIONS_KEY = "cd".repeat(32);
  assert.throws(() => decryptSecret(enc));
});
