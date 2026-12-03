/**
 * Hintergrundaufgaben im Server (nur Node, nur wenn AUTO_JOBS=1):
 *  - Lexware-Kundenabgleich alle 15 Minuten
 *  - Rechnungsstatus/Zahlungen aus Lexware alle 30 Minuten
 */
import { runLexwareSync } from "./lib/lexwareSync";
import { refreshInvoiceStatuses } from "./lib/invoiceStatus";

export function startJobs() {
  if (process.env.AUTO_JOBS !== "1") return;
  let busy = false;
  const guard = (name: string, fn: () => Promise<unknown>) => async () => {
    if (busy) return;
    busy = true;
    try {
      await fn();
    } catch (e) {
      console.error(`[${name}]`, (e as Error).message);
    } finally {
      busy = false;
    }
  };
  setTimeout(guard("lexware-sync", () => runLexwareSync("schedule")), 60_000);
  setInterval(guard("lexware-sync", () => runLexwareSync("schedule")), 15 * 60_000);
  setInterval(guard("rechnungsstatus", () => refreshInvoiceStatuses()), 30 * 60_000);
}
