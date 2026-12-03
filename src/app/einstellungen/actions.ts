"use server";
import { revalidatePath } from "next/cache";
import { currentUser, serviceClient, userClient } from "@/lib/server";
import { encryptSecret } from "@/lib/secrets";
import { hashPassword } from "@/lib/password";
import { LexwareClient } from "@/integrations/lexware/client";
import { AnthropicClient, DEFAULT_MODEL } from "@/integrations/ai/anthropic";
import { backWithError, backWithInfo, numOrNull, str } from "@/lib/forms";

export async function saveLexwareKey(f: FormData) {
  const path = "/einstellungen/lexware";
  const me = await currentUser();
  if (!me?.can("integrations.manage")) backWithError(path, "Keine Berechtigung");
  const key = String(f.get("api_key") ?? "").trim();
  if (key.length < 20) backWithError(path, "Bitte den vollständigen API-Schlüssel einfügen.");
  // Schlüssel prüfen, bevor er gespeichert wird (eine Leseanfrage)
  try {
    await new LexwareClient(key, { maxRetries: 1 }).request("GET", "/v1/contacts?customer=true&page=0&size=1");
  } catch (e) {
    backWithError(path, `Lexware lehnt den Schlüssel ab: ${(e as Error).message}`);
  }
  const { error } = await (await userClient())
    .from("integration_settings")
    .upsert({ provider: "lexware", secret_enc: encryptSecret(key), secret_hint: key.slice(-4), enabled: true, updated_at: new Date().toISOString() });
  if (error) backWithError(path, error);
  revalidatePath(path);
  backWithInfo(path, "Schlüssel geprüft und verschlüsselt gespeichert. Jetzt „Erstimport starten“.");
}

export async function saveMinMargin(f: FormData) {
  const v = numOrNull(f.get("min_margin_pct"));
  if (v == null || v < 0 || v > 90) backWithError("/einstellungen/benutzer", "Mindestmarge zwischen 0 und 90 %");
  const { error } = await (await userClient()).from("app_settings").upsert({ key: "min_margin_pct", value: v });
  if (error) backWithError("/einstellungen/benutzer", error);
  revalidatePath("/einstellungen/benutzer");
}

export async function createUser(f: FormData) {
  const path = "/einstellungen/benutzer";
  const me = await currentUser();
  if (!me?.can("users.manage")) backWithError(path, "Keine Berechtigung");
  const role = String(f.get("role"));
  if (role === "owner") backWithError(path, "Es gibt nur einen Inhaber.");
  let hash = "";
  try {
    hash = await hashPassword(String(f.get("password") ?? ""));
  } catch (e) {
    backWithError(path, e);
  }
  const { error } = await (await serviceClient()).rpc("auth_create_user", { p_email: str(f.get("email")), p_password_hash: hash, p_name: str(f.get("name")) ?? "", p_role: role });
  if (error) backWithError(path, error.code === "23505" ? "E-Mail existiert bereits" : error);
  revalidatePath(path);
  backWithInfo(path, "Benutzer angelegt.");
}

export async function setActive(userId: string, active: boolean) {
  const me = await currentUser();
  if (!me?.can("users.manage") || userId === me.id) backWithError("/einstellungen/benutzer", "Nicht möglich");
  await (await userClient()).from("profiles").update({ active }).eq("id", userId);
  revalidatePath("/einstellungen/benutzer");
}

export async function changeOwnPassword(f: FormData) {
  const path = "/einstellungen/benutzer";
  const me = await currentUser();
  if (!me) backWithError(path, "Nicht angemeldet");
  const pw = String(f.get("password") ?? "");
  if (pw !== String(f.get("password2") ?? "")) backWithError(path, "Passwörter stimmen nicht überein");
  let hash = "";
  try {
    hash = await hashPassword(pw);
  } catch (e) {
    backWithError(path, e);
  }
  await (await serviceClient()).rpc("auth_set_password", { p_user: me.id, p_password_hash: hash });
  backWithInfo(path, "Passwort geändert.");
}

export async function saveAiKey(f: FormData) {
  const path = "/einstellungen/benutzer";
  const me = await currentUser();
  if (!me?.can("integrations.manage")) backWithError(path, "Keine Berechtigung");
  const key = String(f.get("api_key") ?? "").trim();
  if (f.get("off") === "1") {
    await (await userClient()).from("integration_settings").update({ enabled: false }).eq("provider", "anthropic");
    revalidatePath(path);
    backWithInfo(path, "KI-Anbieter ausgeschaltet.");
  }
  if (key.length < 20) backWithError(path, "Bitte den vollständigen API-Schlüssel einfügen.");
  try {
    await new AnthropicClient(key).check();
  } catch (e) {
    backWithError(path, (e as Error).message);
  }
  const { error } = await (await userClient()).from("integration_settings").upsert({
    provider: "anthropic", secret_enc: encryptSecret(key), secret_hint: key.slice(-4), enabled: true,
    config: { model: str(f.get("model")) ?? DEFAULT_MODEL }, updated_at: new Date().toISOString(),
  });
  if (error) backWithError(path, error);
  revalidatePath(path);
  backWithInfo(path, "KI-Schlüssel geprüft und verschlüsselt gespeichert.");
}
