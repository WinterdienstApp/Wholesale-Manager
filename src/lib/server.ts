import "server-only";
import { createClient } from "@supabase/supabase-js";
import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";
import { LexwareClient } from "../integrations/lexware/client";
import { CustomerSyncEngine } from "../domain/customerSync";
import { SupabaseConflictStore, SupabaseCustomerRepo } from "./supabaseCustomerRepo";
import type { Permission } from "../domain/permissions";

/** Service-Client: nur in Server-Routen, umgeht RLS – daher immer vorher Berechtigung prüfen. */
export function serviceClient() {
  return createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false } });
}

/** Client im Kontext des angemeldeten Benutzers (RLS greift). */
export async function userClient() {
  const store = await cookies();
  return createServerClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, {
    cookies: { getAll: () => store.getAll(), setAll: (list) => list.forEach((c) => store.set(c.name, c.value, c.options)) },
  });
}

export async function requirePermission(p: Permission) {
  const db = await userClient();
  const { data: user } = await db.auth.getUser();
  if (!user.user) return { ok: false as const, status: 401 };
  const { data, error } = await db.rpc("has_permission", { p });
  if (error || !data) return { ok: false as const, status: 403 };
  return { ok: true as const, userId: user.user.id };
}

export async function lexwareApiKey(): Promise<string> {
  if (process.env.LEXWARE_API_KEY) return process.env.LEXWARE_API_KEY;
  // Produktion: Schlüssel verschlüsselt in Supabase Vault (siehe docs/lexware.md)
  const { data, error } = await serviceClient().rpc("get_lexware_api_key");
  if (error || !data) throw new Error("Lexware-API-Schlüssel ist nicht hinterlegt.");
  return data as string;
}

export async function syncEngine() {
  const db = serviceClient();
  return new CustomerSyncEngine(new LexwareClient(await lexwareApiKey()), new SupabaseCustomerRepo(db), new SupabaseConflictStore(db));
}
