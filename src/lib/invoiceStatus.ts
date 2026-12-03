import "server-only";
import { LexwareClient } from "../integrations/lexware/client";
import { lexwareApiKey, serviceClient } from "./server";

/**
 * Rechnungsstatus aus Lexware zurücklesen (Belegliste): Nummer, Status, Fälligkeit, offener Betrag.
 * Grundlage für Zahlungsüberwachung, offene Forderungen und Warnungen bei Neubestellungen.
 * Felder laut Lexware-Belegliste: id, voucherNumber, voucherStatus, dueDate, totalAmount, openAmount.
 * (Defensiv gelesen – vor dem Produktivbetrieb mit echtem Konto prüfen, siehe docs/OFFENE-PUNKTE.md)
 */
export async function refreshInvoiceStatuses(onlyIds?: string[]) {
  const db = await serviceClient();
  let q = db.from("invoice_drafts").select("id, lexware_invoice_id").eq("state", "transferred").not("lexware_invoice_id", "is", null);
  if (onlyIds?.length) q = q.in("lexware_invoice_id", onlyIds);
  const { data: drafts } = await q;
  if (!drafts?.length) return { updated: 0 };
  const wanted = new Map(drafts.map((d: { id: string; lexware_invoice_id: string }) => [d.lexware_invoice_id, d.id]));
  const lx = new LexwareClient(await lexwareApiKey());
  let updated = 0;
  for (const status of ["draft", "open", "overdue", "paid", "paidoff", "voided"]) {
    for (let page = 0; page < 50; page++) {
      const p = await lx.voucherList({ voucherType: "invoice", voucherStatus: status, page, size: 250 });
      for (const v of p.content as Record<string, unknown>[]) {
        const draftId = wanted.get(String(v.id));
        if (!draftId) continue;
        const num = (x: unknown) => (x == null || x === "" ? null : Number(x));
        await db
          .from("invoice_drafts")
          .update({
            lexware_status: status,
            lexware_voucher_number: (v.voucherNumber as string) ?? null,
            due_date: typeof v.dueDate === "string" ? v.dueDate.slice(0, 10) : null,
            open_amount: num(v.openAmount) ?? (status === "paid" || status === "paidoff" ? 0 : null),
            total_gross: num(v.totalAmount) ?? undefined,
          })
          .eq("id", draftId);
        updated++;
      }
      if (p.last || !p.content.length) break;
    }
  }
  return { updated };
}
