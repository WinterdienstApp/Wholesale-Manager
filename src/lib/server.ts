import "server-only";
import { cookies } from "next/headers";
import { PostgrestClient } from "@supabase/postgrest-js";
import { LexwareClient } from "../integrations/lexware/client";
import { CustomerSyncEngine } from "../domain/customerSync";
import { SupabaseConflictStore, SupabaseCustomerRepo } from "./supabaseCustomerRepo";
import type { Permission } from "../domain/permissions";
import { SESSION_COOKIE, signJwt, verifyJwt, type Claims } from "./jwt";
import { decryptSecret } from "./secrets";

/**
 * Datenzugriff über die interne Datenschnittstelle (PostgREST, nur im Server-Netz erreichbar).
 * Jede Anfrage trägt ein signiertes Token: Rolle "authenticated" + Benutzer-ID → Row-Level-Security greift.
 */
const REST_URL = () => process.env.POSTGREST_URL ?? "http://127.0.0.1:3001";
const SECRET = () => process.env.JWT_SECRET ?? "";

export type Db = PostgrestClient;

function client(token: string): Db {
  return new PostgrestClient(REST_URL(), { headers: { Authorization: `Bearer ${token}` } });
}

/** Dienst-Zugang (umgeht RLS) – nur für Anmeldung, Lexware-Abgleich und Hintergrundaufgaben. */
export async function serviceClient(): Promise<Db> {
  return client(await signJwt({ role: "service_role", exp: Math.floor(Date.now() / 1000) + 300 }, SECRET()));
}

export async function session(): Promise<Claims | null> {
  const store = await cookies();
  return verifyJwt(store.get(SESSION_COOKIE)?.value, SECRET());
}

/** Zugang im Namen des angemeldeten Benutzers (RLS greift). Ohne Anmeldung: Rolle ohne Rechte. */
export async function userClient(): Promise<Db> {
  const s = await session();
  const token = s?.sub
    ? await signJwt({ role: "authenticated", sub: s.sub, exp: Math.floor(Date.now() / 1000) + 300 }, SECRET())
    : await signJwt({ role: "authenticated", sub: "00000000-0000-0000-0000-000000000000", exp: Math.floor(Date.now() / 1000) + 60 }, SECRET());
  return client(token);
}

export async function requirePermission(p: Permission) {
  const s = await session();
  if (!s?.sub) return { ok: false as const, status: 401 };
  const { data, error } = await (await userClient()).rpc("has_permission", { p });
  if (error || !data) return { ok: false as const, status: 403 };
  return { ok: true as const, userId: s.sub };
}

/** Rolle/Rechte des angemeldeten Benutzers für die Oberfläche */
export async function currentUser() {
  const s = await session();
  if (!s?.sub) return null;
  const db = await userClient();
  const { data: prof } = await db.from("profiles").select("full_name, role, active").eq("id", s.sub).single();
  if (!prof?.active) return null;
  const { data: perms } = await db.from("role_permissions").select("permission").eq("role", prof.role);
  const set = new Set((perms ?? []).map((p: { permission: string }) => p.permission));
  return { id: s.sub, name: prof.full_name as string, role: prof.role as string, can: (p: Permission) => set.has(p) };
}

export async function lexwareApiKey(): Promise<string> {
  const { data } = await (await serviceClient()).from("integration_settings").select("secret_enc").eq("provider", "lexware").maybeSingle();
  if (data?.secret_enc) return decryptSecret(data.secret_enc);
  if (process.env.LEXWARE_API_KEY) return process.env.LEXWARE_API_KEY;
  throw new Error("Lexware-API-Schlüssel ist nicht hinterlegt (Einstellungen → Lexware).");
}

export async function syncEngine() {
  const db = await serviceClient();
  return new CustomerSyncEngine(new LexwareClient(await lexwareApiKey()), new SupabaseCustomerRepo(db), new SupabaseConflictStore(db));
}
