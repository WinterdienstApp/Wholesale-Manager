/**
 * Speditions-Schnittstelle (Abschnitte 19, 20). Weitere Anbieter werden als weitere Adapter ergänzt.
 *
 * Pamyra: Bei der Prüfung (Dez. 2026) wurde KEINE öffentlich dokumentierte Versender-API gefunden
 * (Pamyra.de ist eine Vergleichs-/Buchungsplattform; "Pamyra Connect" richtet sich an Speditionen).
 * Der Adapter ist deshalb bewusst nicht implementiert und wirft CarrierNotConfiguredError, bis
 * Pamyra API-Doku und Zugang bereitstellt. Es werden KEINE simulierten Angebote oder Buchungen erzeugt.
 */

export interface Address { name?: string; street: string; zip: string; city: string; countryCode: string }

export interface QuoteRequest {
  pickup: Address;
  delivery: Address;
  pickupDate: string;
  pallets: { count: number; lengthCm: number; widthCm: number; heightCm: number; weightKg: number }[];
}

export interface Quote {
  provider: string;
  quoteId: string;
  carrierName: string;
  priceNet: number;
  surchargesNet: number;
  transitDays?: number;
  validUntil?: string;
}

export interface Booking { provider: string; bookingNumber: string; trackingNumber?: string; documents: { name: string; url: string }[] }

export interface CarrierAdapter {
  readonly provider: string;
  isConfigured(): boolean;
  getQuotes(req: QuoteRequest): Promise<Quote[]>;
  /** Wird nur nach ausdrücklicher manueller Freigabe in der UI aufgerufen. */
  book(quoteId: string, approvedBy: string): Promise<Booking>;
  status(bookingNumber: string): Promise<{ status: string; updatedAt: string }>;
}

export class CarrierNotConfiguredError extends Error {
  constructor(provider: string) {
    super(`${provider}: Keine API-Zugangsdaten/Dokumentation hinterlegt. Bitte Angebot manuell auf der Website einholen und Buchungsdaten von Hand erfassen.`);
  }
}

export class PamyraAdapter implements CarrierAdapter {
  readonly provider = "pamyra";
  constructor(private apiKey?: string) {}
  isConfigured() {
    return false; // erst nach Freischaltung durch Pamyra implementieren
  }
  async getQuotes(): Promise<Quote[]> {
    throw new CarrierNotConfiguredError("Pamyra");
  }
  async book(): Promise<Booking> {
    throw new CarrierNotConfiguredError("Pamyra");
  }
  async status(): Promise<{ status: string; updatedAt: string }> {
    throw new CarrierNotConfiguredError("Pamyra");
  }
}

/** Eigene Lieferung vs. Spedition (Abschnitt 20) – Entscheidung bleibt beim Benutzer. */
export function compareOwnVsCarrier(own: { fuel: number; toll: number; staff: number; vehicle: number; maintenance: number; other: number }, carrier: { price: number; extras: number; surcharges: number }) {
  const ownTotal = own.fuel + own.toll + own.staff + own.vehicle + own.maintenance + own.other;
  const carrierTotal = carrier.price + carrier.extras + carrier.surcharges;
  return { ownTotal, carrierTotal, cheaper: ownTotal <= carrierTotal ? ("own" as const) : ("carrier" as const), difference: Math.abs(ownTotal - carrierTotal) };
}
