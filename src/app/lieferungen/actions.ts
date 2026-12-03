"use server";
import { revalidatePath } from "next/cache";
import { userClient } from "@/lib/server";
import { saveFile } from "@/lib/files";
import { backWithError, backWithInfo, numOrNull, str } from "@/lib/forms";

/** Lieferung/Abholung abschließen: Unterschrift speichern, Bestand idempotent ausbuchen, Auftragsstatus aktualisieren */
export async function completeDelivery(deliveryId: string, f: FormData) {
  const path = `/lieferungen/${deliveryId}`;
  const db = await userClient();
  const { data: d } = await db.from("deliveries").select("id, order_id, status").eq("id", deliveryId).single();
  if (!d) backWithError(path, "Lieferung nicht gefunden");
  const sig = String(f.get("signature") || "");
  let signaturePath: string | null = null;
  if (sig.startsWith("data:image/png;base64,")) {
    const bytes = Buffer.from(sig.split(",")[1], "base64");
    signaturePath = `${deliveryId}/unterschrift.png`;
    try {
      await saveFile(`liefernachweise/${signaturePath}`, bytes);
    } catch (e) {
      backWithError(path, `Unterschrift konnte nicht gespeichert werden: ${(e as Error).message}`);
    }
  }
  await db.from("deliveries").update({ signed_by: str(f.get("signed_by")), signature_path: signaturePath, outbound_cost_net: numOrNull(f.get("outbound_cost_net")) ?? undefined }).eq("id", deliveryId);
  const { error } = await db.rpc("complete_delivery", { dlv: deliveryId });
  if (error) backWithError(path, error);
  await db.rpc("refresh_order_status", { o: d.order_id });
  revalidatePath(path);
  backWithInfo(path, "Abgeschlossen – Bestand wurde ausgebucht.");
}

export async function updateDelivery(deliveryId: string, f: FormData) {
  const db = await userClient();
  const { error } = await db
    .from("deliveries")
    .update({
      status: str(f.get("status")) ?? undefined, planned_date: str(f.get("planned_date")), tracking_no: str(f.get("tracking_no")), carrier_booking_no: str(f.get("carrier_booking_no")),
      outbound_cost_net: numOrNull(f.get("outbound_cost_net")) ?? 0,
      ...(f.has("vehicle_id") ? { vehicle_id: str(f.get("vehicle_id")), driver_id: str(f.get("driver_id")), distance_km: numOrNull(f.get("distance_km")) } : {}),
    })
    .eq("id", deliveryId);
  if (error) backWithError(`/lieferungen/${deliveryId}`, error);
  revalidatePath(`/lieferungen/${deliveryId}`);
}
