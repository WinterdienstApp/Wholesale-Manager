/**
 * Rechnungsentwurf -> Lexware Office (Abschnitt 21).
 * - Übertragung nur nach Freigabe.
 * - Doppelte Übertragung ausgeschlossen: pro Entwurf genau ein Transfer-Datensatz (DB: UNIQUE(draft_id)),
 *   Zustandsautomat mit atomarem Übergang approved -> transferring.
 * - Standard: Lexware-Rechnung wird als ENTWURF angelegt (finalize=false). Finalisieren nur auf ausdrücklichen Wunsch.
 */

export type DraftState = "draft" | "approved" | "transferring" | "transferred" | "failed";

export interface InvoiceDraft {
  id: string;
  orderId: string;
  customerLexwareId: string;
  lines: { name: string; quantity: number; unitName: string; netPrice: number; taxRatePct: number }[];
  state: DraftState;
  approvedBy?: string;
  approvedAt?: string;
  lexwareInvoiceId?: string;
  lexwareVoucherNumber?: string;
  error?: string;
  attempts: number;
}

export interface InvoicePort {
  /** POST /v1/invoices (finalize optional) */
  createInvoice(payload: unknown, finalize: boolean): Promise<{ id: string }>;
}

export class InvoiceTransferError extends Error {}

export function approveDraft(d: InvoiceDraft, userId: string, now: string) {
  if (d.state !== "draft" && d.state !== "failed") throw new InvoiceTransferError(`Entwurf im Status "${d.state}" kann nicht freigegeben werden.`);
  if (!d.customerLexwareId) throw new InvoiceTransferError("Kunde ist nicht mit Lexware verknüpft.");
  if (d.lines.length === 0) throw new InvoiceTransferError("Keine Positionen.");
  d.state = "approved";
  d.approvedBy = userId;
  d.approvedAt = now;
}

export function toLexwareInvoice(d: InvoiceDraft, voucherDate: string) {
  return {
    voucherDate,
    address: { contactId: d.customerLexwareId },
    lineItems: d.lines.map((l) => ({
      type: "custom",
      name: l.name,
      quantity: l.quantity,
      unitName: l.unitName,
      unitPrice: { currency: "EUR", netAmount: Number(l.netPrice.toFixed(2)), taxRatePercentage: l.taxRatePct },
    })),
    totalPrice: { currency: "EUR" },
    taxConditions: { taxType: "net" },
    shippingConditions: { shippingType: "none" },
  };
}

/**
 * Übertragen. Ein zweiter (paralleler oder wiederholter) Aufruf liefert das bestehende Ergebnis zurück
 * und ruft die API NICHT erneut auf. In Produktion ist "claim" ein atomares
 * UPDATE ... SET state='transferring' WHERE id=$1 AND state='approved' RETURNING *.
 */
export async function transferDraft(d: InvoiceDraft, port: InvoicePort, voucherDate: string, finalize = false) {
  if (d.state === "transferred") return { duplicate: true, lexwareInvoiceId: d.lexwareInvoiceId };
  if (d.state === "transferring") return { duplicate: true, lexwareInvoiceId: undefined };
  if (d.state !== "approved") throw new InvoiceTransferError("Rechnung muss vor der Übertragung freigegeben werden.");
  d.state = "transferring"; // claim
  d.attempts++;
  try {
    const res = await port.createInvoice(toLexwareInvoice(d, voucherDate), finalize);
    d.lexwareInvoiceId = res.id;
    d.state = "transferred";
    return { duplicate: false, lexwareInvoiceId: res.id };
  } catch (e) {
    // Bei Netzwerkfehler ist unklar, ob Lexware angelegt hat -> "failed" + manuelle Prüfung, kein Auto-Retry
    d.state = "failed";
    d.error = (e as Error).message;
    throw e;
  }
}
