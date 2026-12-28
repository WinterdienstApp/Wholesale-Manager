import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const URL_ = "http://127.0.0.1:3199", dir = mkdtempSync(path.join(tmpdir(), "standruf-"));
let p: ChildProcess;
async function start() {
  p = spawn(process.execPath, ["standruf/server.mjs"], { env: { ...process.env, PORT: "3199", STANDRUF_DATEN: dir, STANDRUF_UNSICHER: "1" }, stdio: "inherit" });
  for (let i = 0; i < 50; i++) { try { if ((await fetch(URL_ + "/gesund")).ok) return; } catch { /* startet noch */ } await new Promise((r) => setTimeout(r, 100)); }
  throw new Error("Standruf startet nicht");
}
const stopp = () => new Promise<void>((r) => { p.once("exit", () => r()); p.kill("SIGTERM"); });
async function post(weg: string, b: object, c = "") {
  const a = await fetch(`${URL_}/api/${weg}`, { method: "POST", headers: { "Content-Type": "application/json", cookie: c }, body: JSON.stringify(b) });
  return { code: a.status, j: (await a.json()) as any, c: a.headers.get("set-cookie")?.split(";")[0] ?? "" };
}
async function stand(c: string) {
  const ab = new AbortController(), a = await fetch(URL_ + "/api/ereignisse", { headers: { cookie: c }, signal: ab.signal });
  if (!a.ok) return null;
  const { value } = await a.body!.getReader().read(); ab.abort();
  return JSON.parse(new TextDecoder().decode(value).split("data: ")[1]!) as { meldungen: any[]; mitglieder: any[] };
}
before(start); after(stopp);

test("Standruf: Registrierung, Meldung, Trennung der Teams, Entfernen", async () => {
  const chef = await post("registrieren", { name: "Chef", passwort: "geheim-123" });
  assert.equal(chef.code, 200); assert.equal(chef.j.inhaber, true);
  assert.equal((await post("registrieren", { name: "chef", passwort: "geheim-123" })).code, 409);
  assert.equal((await post("registrieren", { name: "Kurz", passwort: "1234567" })).code, 400);
  assert.equal((await post("registrieren", { name: "Falsch", passwort: "geheim-123", code: "XXXXXXXX" })).code, 400);
  const ma = await post("registrieren", { name: "Ali", passwort: "geheim-456", code: chef.j.code });
  assert.equal(ma.code, 200); assert.equal(ma.j.code, null);
  const fremd = await post("registrieren", { name: "Fremd", passwort: "geheim-789" });

  const id = "test-0001";
  assert.equal((await post("meldung", { id, sorte: "zucker" })).code, 401);
  await post("meldung", { id, sorte: "zucker", gewartet: 5000 }, ma.c); await post("meldung", { id, sorte: "zucker" }, ma.c);
  assert.deepEqual((await stand(chef.c))!.meldungen.map((m) => [m.sorte, m.von, m.status]), [["zucker", "Ali", "offen"]]);
  assert.equal((await stand(fremd.c))!.meldungen.length, 0);
  await post("empfang", { id, weg: "push" }, fremd.c);
  assert.ok(!(await stand(ma.c))!.meldungen[0].empfangen);
  await post("empfang", { id, weg: "push" }, chef.c);
  assert.ok((await stand(ma.c))!.meldungen[0].empfangen);
  const { zeilen } = (await (await fetch(URL_ + "/api/protokoll", { headers: { cookie: chef.c } })).json()) as any;
  assert.equal(zeilen[0].senden, 5000); assert.equal(zeilen[0].weg, "push"); assert.ok(zeilen[0].ankunft >= 0 && zeilen[0].ankunft < 5000);
  assert.equal((await post("status", { id, status: "fertig" }, fremd.c)).code, 400);
  assert.equal((await post("status", { id, status: "arbeit" }, chef.c)).code, 200);
  assert.equal((await stand(ma.c))!.meldungen[0].status, "arbeit");
  assert.equal((await post("status", { id, status: "storno" }, ma.c)).code, 409); // wird schon hergestellt
  assert.equal((await post("status", { id, status: "fertig" }, chef.c)).code, 200);
  assert.equal((await post("status", { id, status: "arbeit" }, chef.c)).code, 409);
  assert.equal((await stand(ma.c))!.meldungen[0].status, "fertig");

  assert.ok(!readFileSync(path.join(dir, "daten.json"), "utf8").includes("geheim-"));
  await stopp(); await start(); // Zugänge und Meldungen überstehen einen Neustart
  assert.equal((await stand(ma.c))!.meldungen.length, 1);

  assert.equal((await post("entfernen", { name: "Chef" }, ma.c)).code, 403);
  const offen = await fetch(URL_ + "/api/ereignisse", { headers: { cookie: ma.c } }); // Gerät ist beim Entfernen noch verbunden
  const neu = await post("entfernen", { name: "Ali" }, chef.c);
  await offen.text(); // endet nur, wenn der Server die Verbindung schließt
  assert.notEqual(neu.j.code, chef.j.code);
  assert.equal(await stand(ma.c), null);
  assert.equal((await post("anmelden", { name: "Ali", passwort: "geheim-456" })).code, 401);
  assert.equal((await post("anmelden", { name: "CHEF", passwort: "geheim-123" })).code, 200);
  for (let i = 0; i < 10; i++) await post("anmelden", { name: "Chef", passwort: "falsch-falsch" });
  assert.equal((await post("anmelden", { name: "Chef", passwort: "geheim-123" })).code, 429);
});

test("Standruf: Push-Verschlüsselung entspricht dem Beispiel aus RFC 8291", async () => {
  const pfad = "../standruf/push.mjs", { verschluesseln, gueltig, neueSchluessel, ausweis } = await import(pfad);
  const b = (s: string) => Buffer.from(s, "base64url");
  const p256dh = "BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4", auth = "BTBZMqHH6r4Tts7J_aSIgg";
  const aus = verschluesseln("When I grow up, I want to be a watermelon", p256dh, auth, { salz: b("DGv6ra1nlYgDCS1FRnbzlw"), privat: b("yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw") });
  assert.equal(aus.toString("base64url"), "DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN");
  const sub = (endpoint: string) => ({ endpoint, keys: { p256dh, auth } });
  assert.ok(gueltig(sub("https://web.push.apple.com/abc")));
  for (const e of ["https://127.0.0.1/", "http://web.push.apple.com/", "https://web.push.apple.com.example.org/"]) assert.ok(!gueltig(sub(e)));
  const s = neueSchluessel(), [, t, k] = /^vapid t=(.+), k=(.+)$/.exec(ausweis("https://web.push.apple.com/abc", s, "https://example.org"))!;
  const key = await crypto.subtle.importKey("raw", b(k!), { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]), [h, c, sig] = t!.split(".");
  assert.ok(await crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, key, b(sig!), Buffer.from(h + "." + c)));
  assert.equal(JSON.parse(b(c!).toString()).aud, "https://web.push.apple.com");
});

test("Standruf: Material, Freitext und Verlauf", async () => {
  const a = await post("registrieren", { name: "Material", passwort: "geheim-123" }), b = await post("registrieren", { name: "Andere", passwort: "geheim-123" });
  const lies = async (c: string, von: number, bis: number) => { const r = await fetch(`${URL_}/api/verlauf?von=${von}&bis=${bis}`, { headers: { cookie: c } }); return { code: r.status, z: ((await r.json()) as any).zeilen }; };
  assert.equal((await post("meldung", { id: "mat-00001", sorte: "servietten" }, a.c)).code, 200);
  assert.equal((await post("meldung", { id: "mat-00002", sorte: "text", text: "  Bitte\nWechselgeld <b> " }, a.c)).code, 200);
  assert.equal((await post("meldung", { id: "mat-00003", sorte: "teller" }, a.c)).code, 200);
  for (const x of [{ sorte: "text", text: "  " }, { sorte: "text", text: "x".repeat(201) }, { sorte: "toString" }]) assert.equal((await post("meldung", { id: "mat-00004", ...x }, a.c)).code, 400);
  await post("status", { id: "mat-00001", status: "fertig" }, a.c); await post("status", { id: "mat-00003", status: "storno" }, a.c);
  const jetzt = Date.now(), r = await lies(a.c, jetzt - 60000, jetzt + 60000);
  assert.deepEqual(r.z.map((x: any) => [x.sorte, x.text, x.status]), [["servietten", undefined, "fertig"], ["text", "Bitte Wechselgeld <b>", "offen"]]);
  assert.equal((await lies(b.c, jetzt - 60000, jetzt + 60000)).z.length, 0);
  assert.equal((await lies(a.c, jetzt - 4e9, jetzt)).code, 400);
  assert.equal((await lies("", jetzt - 60000, jetzt)).code, 401);
  const { satz, NAMEN } = await import("../standruf/texte.mjs" as string);
  for (const l of ["fr", "tr"]) assert.deepEqual(Object.keys(NAMEN[l]), Object.keys(NAMEN.de));
  assert.equal(satz("tr", "fertig", { sorte: "zucker" }), "Hazır: Şerbet");
  assert.equal(satz("toString", "ruf", { sorte: "text", text: "Eis" }), "Stand 2: Eis");
});
