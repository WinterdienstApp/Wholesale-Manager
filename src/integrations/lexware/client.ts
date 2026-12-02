/**
 * Lexware Office Public API – serverseitiger Client.
 * Doku: https://developers.lexware.io/docs/
 * - Gateway https://api.lexware.io, Bearer-API-Key (erstellt in Lexware Office unter "Public API").
 * - Rate Limit 2 Requests/Sekunde -> Token-Bucket + Retry mit exponentiellem Backoff bei 429/5xx.
 * - Kontakte paginiert über ?page=N&size=…
 * Der API-Key wird ausschließlich serverseitig verwendet (verschlüsselt in Supabase Vault gespeichert).
 */
import { createVerify } from "node:crypto";
import type { LexwareContactsPort, LxContact, LxPage, LxWebhookEvent } from "./types";
import type { InvoicePort } from "../../domain/invoiceTransfer";

export const LEXWARE_BASE_URL = "https://api.lexware.io";
/** Öffentlicher Schlüssel für Webhook-Signaturen: https://developers.lexware.io/webhookSignature/public/public_key.pub */
export const LEXWARE_WEBHOOK_PUBLIC_KEY_URL = "https://developers.lexware.io/webhookSignature/public/public_key.pub";

export class LexwareApiError extends Error {
  constructor(public status: number, message: string, public body?: string) {
    super(message);
  }
}

type FetchLike = typeof fetch;

export class LexwareClient implements LexwareContactsPort, InvoicePort {
  private nextSlot = 0;
  constructor(
    private apiKey: string,
    private opts: { baseUrl?: string; fetchImpl?: FetchLike; maxRetries?: number; minIntervalMs?: number; pageSize?: number } = {},
  ) {}

  private get base() {
    return this.opts.baseUrl ?? LEXWARE_BASE_URL;
  }

  /** max. 2 Requests/s -> mindestens 500 ms Abstand (+ Sicherheitsabstand) */
  private async throttle() {
    const interval = this.opts.minIntervalMs ?? 550;
    const now = Date.now();
    const wait = Math.max(0, this.nextSlot - now);
    this.nextSlot = Math.max(now, this.nextSlot) + interval;
    if (wait) await new Promise((r) => setTimeout(r, wait));
  }

  async request<T>(method: string, path: string, body?: unknown): Promise<T> {
    const f = this.opts.fetchImpl ?? fetch;
    const max = this.opts.maxRetries ?? 5;
    for (let attempt = 0; ; attempt++) {
      await this.throttle();
      const res = await f(this.base + path, {
        method,
        headers: { Authorization: `Bearer ${this.apiKey}`, Accept: "application/json", ...(body ? { "Content-Type": "application/json" } : {}) },
        body: body ? JSON.stringify(body) : undefined,
      });
      if (res.ok) return (res.status === 204 ? undefined : await res.json()) as T;
      const text = await res.text().catch(() => "");
      const retryable = res.status === 429 || res.status >= 500;
      // POST ist nicht idempotent -> nur bei 429 (Anfrage wurde laut Doku NICHT ausgeführt) wiederholen
      const safeToRetry = res.status === 429 || method === "GET";
      if (retryable && safeToRetry && attempt < max) {
        await new Promise((r) => setTimeout(r, Math.min(30_000, 1000 * 2 ** attempt)));
        continue;
      }
      throw new LexwareApiError(res.status, `Lexware ${method} ${path} -> ${res.status}`, text);
    }
  }

  async listCustomers(onPage?: (page: number, total: number) => void): Promise<LxContact[]> {
    const size = this.opts.pageSize ?? 100;
    const all: LxContact[] = [];
    for (let page = 0; ; page++) {
      const p = await this.request<LxPage<LxContact>>("GET", `/v1/contacts?customer=true&page=${page}&size=${size}`);
      all.push(...p.content);
      onPage?.(page + 1, p.totalPages);
      if (p.last || p.content.length === 0) break;
    }
    return all;
  }

  getContact(id: string) {
    return this.request<LxContact>("GET", `/v1/contacts/${encodeURIComponent(id)}`);
  }

  async findContacts(filter: { name?: string; email?: string; number?: number }) {
    const q = new URLSearchParams({ customer: "true" });
    if (filter.name) q.set("name", filter.name);
    if (filter.email) q.set("email", filter.email);
    if (filter.number != null) q.set("number", String(filter.number));
    const p = await this.request<LxPage<LxContact>>("GET", `/v1/contacts?${q}`);
    return p.content;
  }

  createContact(c: LxContact) {
    return this.request<{ id: string; version: number }>("POST", "/v1/contacts", { ...c, version: 0 });
  }

  updateContact(id: string, c: LxContact) {
    return this.request<{ id: string; version: number }>("PUT", `/v1/contacts/${encodeURIComponent(id)}`, c);
  }

  createInvoice(payload: unknown, finalize: boolean) {
    return this.request<{ id: string }>("POST", `/v1/invoices${finalize ? "?finalize=true" : ""}`, payload);
  }

  getInvoice(id: string) {
    return this.request<Record<string, unknown>>("GET", `/v1/invoices/${encodeURIComponent(id)}`);
  }

  getPayments(voucherId: string) {
    return this.request<Record<string, unknown>>("GET", `/v1/payments/${encodeURIComponent(voucherId)}`);
  }

  /** Belegliste, z. B. offene/überfällige Rechnungen */
  voucherList(params: { voucherType: string; voucherStatus: string; page?: number; size?: number }) {
    const q = new URLSearchParams({ voucherType: params.voucherType, voucherStatus: params.voucherStatus, page: String(params.page ?? 0), size: String(params.size ?? 100) });
    return this.request<LxPage<Record<string, unknown>>>("GET", `/v1/voucherlist?${q}`);
  }

  /** Webhooks registrieren (409 = existiert bereits -> ok) */
  async subscribe(eventType: string, callbackUrl: string) {
    try {
      return await this.request("POST", "/v1/event-subscriptions", { eventType, callbackUrl });
    } catch (e) {
      if (e instanceof LexwareApiError && e.status === 409) return { alreadyExists: true };
      throw e;
    }
  }
}

/**
 * Webhook-Signatur prüfen: Header X-Lxo-Signature (base64), RSA-SHA512 über den Request-Body.
 * Laut Doku wird der Body ohne Leerzeichen/Zeilenumbrüche signiert – wir prüfen den Rohbody und
 * zusätzlich die kompakte JSON-Form.
 */
export function verifyLexwareSignature(rawBody: string, signatureB64: string | null, publicKeyPem: string): boolean {
  if (!signatureB64) return false;
  const sig = Buffer.from(signatureB64, "base64");
  const candidates = [rawBody];
  try {
    candidates.push(JSON.stringify(JSON.parse(rawBody)));
  } catch {
    /* ignore */
  }
  return candidates.some((body) => {
    const v = createVerify("RSA-SHA512");
    v.update(body);
    v.end();
    try {
      return v.verify(publicKeyPem, sig);
    } catch {
      return false;
    }
  });
}

export function parseWebhook(rawBody: string): LxWebhookEvent {
  const e = JSON.parse(rawBody) as LxWebhookEvent;
  if (!e.eventType || !e.resourceId) throw new Error("Ungültiges Lexware-Event");
  return e;
}

export const CONTACT_EVENTS = ["contact.created", "contact.changed", "contact.deleted"] as const;
export const INVOICE_EVENTS = ["invoice.created", "invoice.changed", "invoice.status.changed", "invoice.deleted", "payment.changed"] as const;
