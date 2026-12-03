import { userClient } from "@/lib/server";
import { Card, ErrorBox, PageTitle } from "@/lib/ui";
import { createPurchaseOrder } from "../../actions";
import { POForm } from "./POForm";

export const dynamic = "force-dynamic";

export default async function NeueBestellung({ searchParams }: { searchParams: Promise<{ fehler?: string }> }) {
  const sp = await searchParams;
  const db = await userClient();
  const [{ data: products }, { data: suppliers }] = await Promise.all([
    db.from("products").select("id, sku, name").eq("active", true).order("sku"),
    db.from("suppliers").select("id, name").order("name"),
  ]);
  return (
    <div className="space-y-4">
      <PageTitle>Einkaufsbestellung</PageTitle>
      <ErrorBox msg={sp.fehler} />
      <Card><POForm products={products ?? []} suppliers={suppliers ?? []} action={createPurchaseOrder} /></Card>
    </div>
  );
}
