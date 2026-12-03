"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { userClient } from "@/lib/server";
import { backWithError, numOrNull, str } from "@/lib/forms";

function productFields(f: FormData) {
  const weight = numOrNull(f.get("unit_weight_kg"));
  if (!weight || weight <= 0) throw new Error("Gewicht je Einheit ist Pflicht");
  return {
    sku: str(f.get("sku")),
    name: str(f.get("name")),
    brand: str(f.get("brand")) ?? "Callebaut",
    ean: str(f.get("ean")),
    description: str(f.get("description")),
    unit_name: str(f.get("unit_name")) ?? "Sack",
    unit_weight_kg: weight,
    carton_weight_kg: numOrNull(f.get("carton_weight_kg")),
    units_per_pallet: numOrNull(f.get("units_per_pallet")),
    vat_rate: numOrNull(f.get("vat_rate")) ?? 7,
    list_price_net: numOrNull(f.get("list_price_net")),
    min_stock_units: numOrNull(f.get("min_stock_units")) ?? 0,
  };
}

export async function createProduct(f: FormData) {
  let id: string;
  try {
    const row = productFields(f);
    if (!row.sku || !row.name) throw new Error("Artikelnummer und Name sind Pflicht");
    const { data, error } = await (await userClient()).from("products").insert(row).select("id").single();
    if (error) throw new Error(error.code === "23505" ? "Artikelnummer existiert bereits" : error.message);
    id = data.id;
  } catch (e) {
    backWithError("/produkte", e);
  }
  revalidatePath("/produkte");
  redirect(`/produkte/${id}`);
}

export async function updateProduct(id: string, f: FormData) {
  try {
    const { error } = await (await userClient()).from("products").update({ ...productFields(f), active: f.get("active") === "on" }).eq("id", id);
    if (error) throw new Error(error.message);
  } catch (e) {
    backWithError(`/produkte/${id}`, e);
  }
  revalidatePath(`/produkte/${id}`);
  redirect(`/produkte/${id}?info=Gespeichert`);
}

export async function addPrice(productId: string, f: FormData) {
  try {
    const price = numOrNull(f.get("price_net"));
    const disc = numOrNull(f.get("discount_pct"));
    if (price == null && disc == null) throw new Error("Preis oder Rabatt angeben");
    const customer = str(f.get("customer_id"));
    const group = str(f.get("customer_group_id"));
    const { error } = await (await userClient()).from("sales_prices").insert({
      product_id: productId,
      customer_id: customer,
      customer_group_id: customer ? null : group,
      min_qty: numOrNull(f.get("min_qty")) ?? 1,
      price_net: price,
      discount_pct: disc,
      valid_from: str(f.get("valid_from")),
      valid_to: str(f.get("valid_to")),
      kind: str(f.get("kind")) ?? (customer ? "customer" : "tier"),
    });
    if (error) throw new Error(error.message);
  } catch (e) {
    backWithError(`/produkte/${productId}`, e);
  }
  revalidatePath(`/produkte/${productId}`);
}

export async function deletePrice(productId: string, priceId: string) {
  await (await userClient()).from("sales_prices").delete().eq("id", priceId);
  revalidatePath(`/produkte/${productId}`);
}
