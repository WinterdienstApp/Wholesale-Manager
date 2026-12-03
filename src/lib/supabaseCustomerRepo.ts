/**
 * Supabase-Adapter für die Kundensynchronisierung (serverseitig, Service-Role).
 * Bildet LocalCustomer <-> Tabelle customers / sync_conflicts ab.
 */
import type { PostgrestClient } from "@supabase/postgrest-js";
type SupabaseClient = PostgrestClient;
import { randomUUID } from "node:crypto";
import type { ConflictStore, CustomerRepo, FieldConflict, LocalCustomer, SyncField, SyncValues } from "../domain/customerSync";

const COLS: Record<keyof SyncValues, string> = {
  companyName: "company_name",
  vatId: "vat_id",
  billingStreet: "billing_street",
  billingSupplement: "billing_supplement",
  billingZip: "billing_zip",
  billingCity: "billing_city",
  billingCountry: "billing_country",
  email: "email",
  phone: "phone",
  contactFirstName: "contact_first_name",
  contactLastName: "contact_last_name",
};

type Row = Record<string, unknown>;

function toLocal(r: Row): LocalCustomer {
  const values = Object.fromEntries(Object.entries(COLS).map(([k, c]) => [k, (r[c] as string | null) ?? ""])) as SyncValues;
  return {
    id: r.id as string,
    lexwareId: (r.lexware_id as string) ?? undefined,
    lexwareVersion: (r.lexware_version as number) ?? undefined,
    customerNumber: (r.customer_number as number) ?? undefined,
    values,
    base: (r.sync_base as SyncValues) ?? undefined,
    syncStatus: r.sync_status as LocalCustomer["syncStatus"],
    lastSyncedAt: (r.last_synced_at as string) ?? undefined,
    syncError: (r.sync_error as string) ?? undefined,
    internal: {}, // interne Felder werden von der Sync nie gelesen oder geschrieben
  };
}

function toRow(c: LocalCustomer): Row {
  const row: Row = {
    id: c.id,
    lexware_id: c.lexwareId ?? null,
    lexware_version: c.lexwareVersion ?? null,
    customer_number: c.customerNumber ?? null,
    sync_base: c.base ?? null,
    sync_status: c.syncStatus,
    last_synced_at: c.lastSyncedAt ?? null,
    sync_error: c.syncError ?? null,
  };
  for (const [k, col] of Object.entries(COLS)) row[col] = c.values[k as keyof SyncValues] || null;
  if (!row.billing_country) row.billing_country = "DE";
  return row;
}

export class SupabaseCustomerRepo implements CustomerRepo {
  constructor(private db: SupabaseClient) {}
  async all() {
    const out: LocalCustomer[] = [];
    for (let from = 0; ; from += 1000) {
      const { data, error } = await this.db.from("customers").select("*").eq("archived", false).range(from, from + 999);
      if (error) throw error;
      out.push(...data.map(toLocal));
      if (data.length < 1000) break;
    }
    return out;
  }
  async save(c: LocalCustomer) {
    // upsert ohne interne Spalten -> interne Notizen/Bewertungen bleiben unberührt
    const { error } = await this.db.from("customers").upsert(toRow(c), { onConflict: "id" });
    if (error) throw error;
  }
  newId() {
    return randomUUID();
  }
}

export class SupabaseConflictStore implements ConflictStore {
  constructor(private db: SupabaseClient) {}
  async add(c: FieldConflict) {
    // Partieller Unique-Index (ein offener Konflikt je Feld) -> doppelte Meldung (23505) ignorieren
    const { error } = await this.db.from("sync_conflicts").insert({
      customer_id: c.customerId, field: c.field, base_value: c.base, local_value: c.local, remote_value: c.remote, remote_changed_at: c.remoteChangedAt ?? null,
    });
    if (error && error.code !== "23505") throw error;
  }
  async openFor(customerId: string) {
    const { data, error } = await this.db.from("sync_conflicts").select("*").eq("customer_id", customerId).is("resolved_at", null);
    if (error) throw error;
    return data.map((r) => ({ customerId, field: r.field as SyncField, base: r.base_value, local: r.local_value, remote: r.remote_value, remoteChangedAt: r.remote_changed_at, detectedAt: r.detected_at }));
  }
  async resolve(customerId: string, field: SyncField) {
    const { error } = await this.db.from("sync_conflicts").update({ resolved_at: new Date().toISOString() }).eq("customer_id", customerId).eq("field", field).is("resolved_at", null);
    if (error) throw error;
  }
}
