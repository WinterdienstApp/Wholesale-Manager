"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { userClient } from "@/lib/server";
import { backWithError, numOrNull, str } from "@/lib/forms";

const syncFields = (f: FormData) => ({
  company_name: str(f.get("company_name")),
  vat_id: str(f.get("vat_id")),
  billing_street: str(f.get("billing_street")),
  billing_supplement: str(f.get("billing_supplement")),
  billing_zip: str(f.get("billing_zip")),
  billing_city: str(f.get("billing_city")),
  billing_country: (str(f.get("billing_country")) ?? "DE").toUpperCase().slice(0, 2),
  email: str(f.get("email")),
  phone: str(f.get("phone")),
  contact_first_name: str(f.get("contact_first_name")),
  contact_last_name: str(f.get("contact_last_name")),
});

export async function createCustomer(f: FormData) {
  let id: string;
  try {
    const row = syncFields(f);
    if (!row.company_name) throw new Error("Firmenname ist Pflicht");
    const db = await userClient();
    // Dublettenprüfung vor dem Anlegen (Name, E-Mail, USt-ID) – Hinweis statt stiller Zusammenführung
    if (f.get("trotzdem") !== "1") {
      const ors = [`company_name.ilike.${row.company_name.replace(/[,()]/g, " ")}`];
      if (row.email) ors.push(`email.ilike.${row.email.replace(/[,()]/g, " ")}`);
      if (row.vat_id) ors.push(`vat_id.ilike.${row.vat_id.replace(/[,()]/g, " ")}`);
      const { data: dups } = await db.from("customers").select("company_name").or(ors.join(",")).limit(3);
      if (dups?.length) throw new Error(`Möglicher bestehender Kunde: ${dups.map((d) => d.company_name).join(", ")}. Zum Anlegen trotzdem das Häkchen „Trotzdem anlegen“ setzen.`);
    }
    const { data, error } = await db
      .from("customers")
      .insert({ ...row, sync_status: "pending_push", payment_terms_days: numOrNull(f.get("payment_terms_days")), internal_notes: str(f.get("internal_notes")) })
      .select("id")
      .single();
    if (error) throw new Error(error.message);
    id = data.id;
  } catch (e) {
    backWithError("/kunden/neu", e);
  }
  revalidatePath("/kunden");
  redirect(`/kunden/${id}?info=${encodeURIComponent("Kunde angelegt – wird beim nächsten Abgleich in Lexware angelegt.")}`);
}

export async function updateCustomer(id: string, f: FormData) {
  try {
    const row = syncFields(f);
    if (!row.company_name) throw new Error("Firmenname ist Pflicht");
    const { error } = await (await userClient())
      .from("customers")
      .update({
        ...row,
        group_id: str(f.get("group_id")),
        payment_terms_days: numOrNull(f.get("payment_terms_days")),
        internal_notes: str(f.get("internal_notes")),
        internal_rating: numOrNull(f.get("internal_rating")),
      })
      .eq("id", id);
    if (error) throw new Error(error.message);
  } catch (e) {
    backWithError(`/kunden/${id}`, e);
  }
  revalidatePath(`/kunden/${id}`);
  redirect(`/kunden/${id}?info=Gespeichert`);
}

export async function addAddress(id: string, f: FormData) {
  try {
    const { error } = await (await userClient()).from("customer_delivery_addresses").insert({
      customer_id: id,
      label: str(f.get("label")),
      street: str(f.get("street")),
      zip: str(f.get("zip")),
      city: str(f.get("city")),
      country: (str(f.get("country")) ?? "DE").toUpperCase().slice(0, 2),
      is_default: f.get("is_default") === "on",
    });
    if (error) throw new Error(error.message);
  } catch (e) {
    backWithError(`/kunden/${id}`, e);
  }
  revalidatePath(`/kunden/${id}`);
}

export async function deleteAddress(id: string, addressId: string) {
  await (await userClient()).from("customer_delivery_addresses").delete().eq("id", addressId);
  revalidatePath(`/kunden/${id}`);
}

export async function addVisit(id: string, f: FormData) {
  await (await userClient()).from("customer_visits").insert({ customer_id: id, note: str(f.get("note")) });
  revalidatePath(`/kunden/${id}`);
}

export async function addGroup(f: FormData) {
  const name = str(f.get("name"));
  if (name) await (await userClient()).from("customer_groups").insert({ name });
  revalidatePath("/kunden");
}

export async function resolveConflict(conflictId: string, choice: "local" | "remote") {
  const { error } = await (await userClient()).rpc("resolve_sync_conflict", { conflict: conflictId, choice });
  if (error) backWithError("/kunden/abgleich", error);
  revalidatePath("/kunden/abgleich");
}

/** Dublettenprüfung: verknüpfen, neu anlegen (beim nächsten Abgleich) oder ignorieren */
export async function decideReview(reviewId: string, f: FormData) {
  const decision = String(f.get("decision"));
  const db = await userClient();
  const { data: r } = await db.from("sync_review_queue").select("*").eq("id", reviewId).single();
  if (!r) return;
  if (decision === "link") {
    const target = str(f.get("customer_id"));
    if (!target) backWithError("/kunden/abgleich", "Bitte den App-Kunden wählen, mit dem verknüpft werden soll.");
    // Lexware-ID setzen; der nächste Abgleich führt die Daten per Drei-Wege-Abgleich zusammen
    const { error } = await db.from("customers").update({ lexware_id: r.lexware_id, sync_base: null, sync_status: "pending_push" }).eq("id", target);
    if (error) backWithError("/kunden/abgleich", error);
  }
  if (decision === "create_new" && !r.lexware_id) backWithError("/kunden/abgleich", "Keine Lexware-ID vorhanden.");
  if (decision === "create_new") {
    // markiert: beim nächsten Abgleich als eigener Kunde übernehmen
    await db.from("customers").insert({ company_name: r.remote_name || "Unbenannt", lexware_id: r.lexware_id, sync_status: "synced" });
  }
  await db.from("sync_review_queue").update({ decision, decided_at: new Date().toISOString() }).eq("id", reviewId);
  revalidatePath("/kunden/abgleich");
}

/** Letzte Bestellung erneut verwenden: kopiert Positionen in einen neuen Entwurf (aktuelle Preise bleiben prüfbar) */
export async function reorderLast(customerId: string) {
  const db = await userClient();
  const { data: last } = await db.from("orders").select("id, warehouse_id").eq("customer_id", customerId).neq("status", "storniert").order("created_at", { ascending: false }).limit(1).single();
  if (!last) backWithError(`/kunden/${customerId}`, "Dieser Kunde hat noch keine Bestellung.");
  redirect(`/auftraege/neu?kunde=${customerId}&kopie=${last.id}`);
}
