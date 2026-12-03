import "server-only";
import { createClient } from "@supabase/supabase-js";
import { createServerClient, type CookieOptions } from "@supabase/ssr";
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
    cookies: {
      getAll: () => store.getAll(),
      setAll: (list: { name: string; value: string; options?: CookieOptions }[]) => {
        try {
          list.forEach((c) => store.set(c.name, c.value, c.options));
        } catch {
          /* in Server Components nicht setzbar – Middleware erneuert die Sitzung */
        }
      },
    },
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

/** Rolle/Rechte des angemeldeten Benutzers für die Oberfläche */
export async function currentUser() {
  const db = await userClient();
  const { data } = await db.auth.getUser();
  if (!data.user) return null;
  const { data: prof } = await db.from("profiles").select("full_name, role").eq("id", data.user.id).single();
  const { data: perms } = await db.from("role_permissions").select("permission").eq("role", prof?.role ?? "");
  const set = new Set((perms ?? []).map((p: { permission: string }) => p.permission));
  return { id: data.user.id, email: data.user.email, name: prof?.full_name ?? "", role: (prof?.role ?? null) as string | null, can: (p: Permission) => set.has(p) };
}
