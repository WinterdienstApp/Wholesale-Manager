/**
 * Bidirektionale Kundensynchronisierung mit Lexware Office (Abschnitt 4).
 *
 * Prinzip: Drei-Wege-Abgleich je Feld mit dem zuletzt synchronisierten Stand ("base").
 *   nur App geändert     -> an Lexware übertragen
 *   nur Lexware geändert -> in App übernehmen
 *   beide unterschiedlich geändert -> KONFLIKT, nichts wird überschrieben, Entscheidung durch Benutzer
 *
 * Feldregeln:
 *   SYNC_FIELDS  – werden abgeglichen (Rechnungs-/Stammdaten)
 *   App-intern   – Notizen, Bewertungen, Kundengruppe, Preise, Lieferadressen-Liste … werden NIE übertragen.
 *   Einkaufspreise / Lieferanten liegen in anderen Tabellen und sind technisch nicht Teil dieses Mappings.
 *
 * Lexware-Einschränkung (dokumentiert): Ein Kontakt kann per API nicht aktualisiert werden, wenn er mehr als
 * eine Rechnungs- oder Lieferadresse, mehr als eine E-Mail/Telefonnummer je Liste oder mehr als einen
 * Ansprechpartner hat. Solche Kunden werden nur gelesen; App-Änderungen erzeugen einen klar markierten
 * Sync-Fehler "In Lexware manuell pflegen".
 */
import type { LexwareContactsPort, LxContact } from "../integrations/lexware/types";

export const SYNC_FIELDS = [
  "companyName",
  "vatId",
  "billingStreet",
  "billingSupplement",
  "billingZip",
  "billingCity",
  "billingCountry",
  "email",
  "phone",
  "contactFirstName",
  "contactLastName",
] as const;
export type SyncField = (typeof SYNC_FIELDS)[number];
export type SyncValues = Record<SyncField, string>;

export type SyncStatus = "synced" | "pending_push" | "conflict" | "error" | "needs_review" | "read_only_remote";

export interface LocalCustomer {
  id: string;
  lexwareId?: string;
  lexwareVersion?: number;
  customerNumber?: number;
  values: SyncValues;
  /** Stand beim letzten erfolgreichen Abgleich – Grundlage für Konflikterkennung */
  base?: SyncValues;
  syncStatus: SyncStatus;
  lastSyncedAt?: string;
  syncError?: string;
  /** App-interne Felder – werden nie übertragen */
  internal: { notes?: string; rating?: number; group?: string };
}

export interface FieldConflict {
  customerId: string;
  field: SyncField;
  base: string;
  local: string;
  remote: string;
  remoteChangedAt?: string;
  detectedAt: string;
}

export interface ReviewCandidate {
  lexwareId: string;
  remoteName: string;
  matchedLocalIds: string[];
  reason: string;
}

export interface SyncReport {
  imported: number;
  linked: number;
  updatedLocal: number;
  pushedNew: number;
  pushedUpdates: number;
  conflicts: FieldConflict[];
  review: ReviewCandidate[];
  errors: { customerId?: string; lexwareId?: string; message: string }[];
  readOnly: string[];
}

const emptyReport = (): SyncReport => ({ imported: 0, linked: 0, updatedLocal: 0, pushedNew: 0, pushedUpdates: 0, conflicts: [], review: [], errors: [], readOnly: [] });

/* ---------- Mapping ---------- */

const first = <T>(a?: T[]) => (a && a.length ? a[0] : undefined);
const norm = (s?: string) => (s ?? "").trim();
export const normName = (s: string) => s.toLowerCase().replace(/\b(gmbh|ug|ag|kg|ohg|e\.k\.|sarl|sas|bv)\b/g, "").replace(/[^a-z0-9äöüß]/g, "");
export const normVat = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]/g, "");

export function fromLexware(c: LxContact): SyncValues {
  const billing = first(c.addresses?.billing);
  const cp = c.company?.contactPersons?.find((p) => p.primary) ?? first(c.company?.contactPersons);
  return {
    companyName: norm(c.company?.name ?? [c.person?.firstName, c.person?.lastName].filter(Boolean).join(" ")),
    vatId: norm(c.company?.vatRegistrationId),
    billingStreet: norm(billing?.street),
    billingSupplement: norm(billing?.supplement),
    billingZip: norm(billing?.zip),
    billingCity: norm(billing?.city),
    billingCountry: norm(billing?.countryCode) || "DE",
    email: norm(first(c.emailAddresses?.business) ?? first(c.emailAddresses?.office) ?? first(c.emailAddresses?.other)),
    phone: norm(first(c.phoneNumbers?.business) ?? first(c.phoneNumbers?.mobile) ?? first(c.phoneNumbers?.office)),
    contactFirstName: norm(cp?.firstName),
    contactLastName: norm(cp?.lastName),
  };
}

/** Prüft die dokumentierte Lexware-Einschränkung für Updates. */
export function isRemoteUpdatable(c: LxContact): boolean {
  const many = (a?: unknown[]) => (a?.length ?? 0) > 1;
  return !(
    many(c.addresses?.billing) ||
    many(c.addresses?.shipping) ||
    Object.values(c.emailAddresses ?? {}).some((l) => many(l)) ||
    Object.values(c.phoneNumbers ?? {}).some((l) => many(l)) ||
    many(c.company?.contactPersons)
  );
}

/** Überträgt nur Sync-Felder in einen vorhandenen Lexware-Kontakt; alle anderen Lexware-Daten bleiben unverändert. */
export function toLexware(v: SyncValues, existing?: LxContact): LxContact {
  const base: LxContact = existing ? structuredClone(existing) : { version: 0, roles: { customer: {} } };
  const contactPersons = v.contactLastName
    ? [{ firstName: v.contactFirstName || undefined, lastName: v.contactLastName, primary: true, emailAddress: v.email || undefined, phoneNumber: v.phone || undefined }]
    : existing?.company?.contactPersons;
  base.company = {
    ...(base.company ?? { name: v.companyName }),
    name: v.companyName,
    vatRegistrationId: v.vatId || undefined,
    contactPersons,
  };
  delete base.person;
  base.addresses = {
    ...base.addresses,
    billing: [{ street: v.billingStreet || undefined, supplement: v.billingSupplement || undefined, zip: v.billingZip || undefined, city: v.billingCity || undefined, countryCode: v.billingCountry || "DE" }],
  };
  base.emailAddresses = { ...base.emailAddresses, business: v.email ? [v.email] : [] };
  base.phoneNumbers = { ...base.phoneNumbers, business: v.phone ? [v.phone] : [] };
  if (!base.roles.customer) base.roles.customer = {};
  return base;
}

/* ---------- Drei-Wege-Abgleich ---------- */

export interface MergeResult {
  merged: SyncValues;
  pushFields: SyncField[];
  pullFields: SyncField[];
  conflicts: SyncField[];
}

export function threeWayMerge(base: SyncValues, local: SyncValues, remote: SyncValues): MergeResult {
  const merged = { ...local };
  const pushFields: SyncField[] = [];
  const pullFields: SyncField[] = [];
  const conflicts: SyncField[] = [];
  for (const f of SYNC_FIELDS) {
    const b = base[f] ?? "";
    const l = local[f] ?? "";
    const r = remote[f] ?? "";
    if (l === r) continue;
    if (l === b) {
      merged[f] = r;
      pullFields.push(f);
    } else if (r === b) {
      pushFields.push(f);
    } else {
      conflicts.push(f);
      merged[f] = l; // App-Wert bleibt lokal stehen, wird aber nicht übertragen (Status "conflict" blockiert push)
    }
  }
  return { merged, pushFields, pullFields, conflicts };
}

/**
 * Basis für die erste Verknüpfung eines App-Kunden mit einem Lexware-Kontakt (noch kein gemeinsamer Stand):
 * - App-Feld leer      -> Lexware-Wert übernehmen
 * - gleiche Werte      -> nichts tun
 * - unterschiedlich    -> Konflikt (keine Seite gewinnt automatisch)
 */
const NO_BASE = "\u0000";
export function initialLinkBase(local: SyncValues, remote: SyncValues): SyncValues {
  const b = {} as SyncValues;
  for (const f of SYNC_FIELDS) b[f] = !local[f] ? "" : local[f] === remote[f] ? remote[f] : NO_BASE;
  return b;
}

/* ---------- Repository-Port ---------- */

export interface CustomerRepo {
  all(): Promise<LocalCustomer[]>;
  save(c: LocalCustomer): Promise<void>;
  newId(): string;
}

export interface ConflictStore {
  add(c: FieldConflict): Promise<void>;
  openFor(customerId: string): Promise<FieldConflict[]>;
  resolve(customerId: string, field: SyncField): Promise<void>;
}

/* ---------- Sync-Engine ---------- */

export class CustomerSyncEngine {
  constructor(
    private lx: LexwareContactsPort,
    private repo: CustomerRepo,
    private conflicts: ConflictStore,
    private now: () => string = () => new Date().toISOString(),
  ) {}

  private matchLocal(remote: LxContact, locals: LocalCustomer[]): { strong?: LocalCustomer; weak: LocalCustomer[] } {
    const byId = locals.find((l) => l.lexwareId && l.lexwareId === remote.id);
    if (byId) return { strong: byId, weak: [] };
    const num = remote.roles.customer?.number;
    const byNum = num != null ? locals.find((l) => !l.lexwareId && l.customerNumber === num) : undefined;
    if (byNum) return { strong: byNum, weak: [] };
    const v = fromLexware(remote);
    const byVat = v.vatId ? locals.find((l) => !l.lexwareId && l.values.vatId && normVat(l.values.vatId) === normVat(v.vatId)) : undefined;
    if (byVat) return { strong: byVat, weak: [] };
    // Name oder E-Mail allein => nur Prüfkandidat, keine automatische Zusammenführung
    const weak = locals.filter(
      (l) =>
        !l.lexwareId &&
        ((v.companyName && normName(l.values.companyName) === normName(v.companyName)) ||
          (v.email && l.values.email.toLowerCase() === v.email.toLowerCase())),
    );
    return { weak };
  }

  /** Lexware -> App (Erstimport und regelmäßiger Abgleich nutzen dieselbe Routine). */
  async pull(report = emptyReport()): Promise<SyncReport> {
    const remotes = await this.lx.listCustomers();
    const locals = await this.repo.all();
    for (const r of remotes) {
      if (!r.id || r.archived) continue;
      try {
        const { strong, weak } = this.matchLocal(r, locals);
        const remoteVals = fromLexware(r);
        if (!strong && weak.length) {
          report.review.push({ lexwareId: r.id, remoteName: remoteVals.companyName, matchedLocalIds: weak.map((w) => w.id), reason: "Gleicher Firmenname oder gleiche E-Mail – bitte manuell prüfen" });
          continue;
        }
        if (!strong) {
          const c: LocalCustomer = {
            id: this.repo.newId(),
            lexwareId: r.id,
            lexwareVersion: r.version,
            customerNumber: r.roles.customer?.number,
            values: remoteVals,
            base: remoteVals,
            syncStatus: isRemoteUpdatable(r) ? "synced" : "read_only_remote",
            lastSyncedAt: this.now(),
            internal: {},
          };
          await this.repo.save(c);
          locals.push(c);
          report.imported++;
          continue;
        }
        if (!strong.lexwareId) {
          // Verknüpfen eines bestehenden lokalen Kunden (Kundennummer / USt-ID)
          strong.lexwareId = r.id;
          strong.customerNumber = r.roles.customer?.number ?? strong.customerNumber;
          strong.base = undefined; // sichere Erstbasis in applyRemote: abweichende Werte -> Konflikt statt Überschreiben
          report.linked++;
        }
        if (strong.lexwareVersion === r.version && strong.base) {
          // Lexware unverändert; ggf. lokale Änderungen werden in push() übertragen
          continue;
        }
        await this.applyRemote(strong, r, remoteVals, report);
      } catch (e) {
        report.errors.push({ lexwareId: r.id, message: (e as Error).message });
      }
    }
    return report;
  }

  private async applyRemote(local: LocalCustomer, r: LxContact, remoteVals: SyncValues, report: SyncReport) {
    const base = local.base ?? initialLinkBase(local.values, remoteVals);
    const m = threeWayMerge(base, local.values, remoteVals);
    local.values = m.merged;
    local.lexwareVersion = r.version;
    local.customerNumber = r.roles.customer?.number ?? local.customerNumber;
    if (m.conflicts.length) {
      for (const f of m.conflicts) {
        const c: FieldConflict = { customerId: local.id, field: f, base: base[f], local: local.values[f], remote: remoteVals[f], remoteChangedAt: r.updatedDate, detectedAt: this.now() };
        await this.conflicts.add(c);
        report.conflicts.push(c);
      }
      local.syncStatus = "conflict";
    } else {
      local.syncStatus = m.pushFields.length ? "pending_push" : isRemoteUpdatable(r) ? "synced" : "read_only_remote";
      local.base = { ...remoteVals };
      // bei pushFields bleibt base = remote, damit push() die App-Änderung erkennt
      local.lastSyncedAt = this.now();
    }
    if (m.conflicts.length) {
      // Basis für nicht konfliktbehaftete Felder fortschreiben
      const nb = { ...base };
      for (const f of m.pullFields) nb[f] = remoteVals[f];
      local.base = nb;
    }
    if (m.pullFields.length) report.updatedLocal++;
    await this.repo.save(local);
  }

  /** Lokale Änderung erfassen (wird von der UI/API aufgerufen). */
  async editLocal(customerId: string, change: Partial<SyncValues>) {
    const c = (await this.repo.all()).find((x) => x.id === customerId);
    if (!c) throw new Error("Kunde nicht gefunden");
    c.values = { ...c.values, ...change };
    if (c.syncStatus !== "conflict") c.syncStatus = "pending_push";
    await this.repo.save(c);
  }

  /** App -> Lexware */
  async push(report = emptyReport()): Promise<SyncReport> {
    const locals = await this.repo.all();
    for (const c of locals) {
      if (c.syncStatus === "conflict" || c.syncStatus === "needs_review") continue;
      try {
        if (!c.lexwareId) {
          // Vor dem Anlegen: Gibt es den Kunden in Lexware schon? (verhindert Dubletten, auch bei Wiederholungen)
          const found = [
            ...(c.values.companyName.length >= 3 ? await this.lx.findContacts({ name: c.values.companyName }) : []),
            ...(c.values.email.length >= 3 ? await this.lx.findContacts({ email: c.values.email }) : []),
          ];
          if (found.length) {
            c.syncStatus = "needs_review";
            c.syncError = `Möglicher bestehender Lexware-Kunde: ${[...new Set(found.map((f) => f.company?.name ?? f.id))].join(", ")}`;
            report.review.push({ lexwareId: found[0].id!, remoteName: found[0].company?.name ?? "", matchedLocalIds: [c.id], reason: "Neuer App-Kunde ähnelt bestehendem Lexware-Kunden" });
            await this.repo.save(c);
            continue;
          }
          const res = await this.lx.createContact(toLexware(c.values));
          const created = await this.lx.getContact(res.id);
          c.lexwareId = res.id;
          c.lexwareVersion = created.version;
          c.customerNumber = created.roles.customer?.number;
          c.base = { ...c.values };
          c.syncStatus = "synced";
          c.lastSyncedAt = this.now();
          c.syncError = undefined;
          report.pushedNew++;
          await this.repo.save(c);
          continue;
        }
        if (c.syncStatus !== "pending_push") continue;
        const remote = await this.lx.getContact(c.lexwareId);
        if (remote.version !== c.lexwareVersion) {
          // Lexware wurde zwischenzeitlich geändert -> erst Drei-Wege-Abgleich
          await this.applyRemote(c, remote, fromLexware(remote), report);
          if (c.syncStatus !== "pending_push") continue;
        }
        if (!isRemoteUpdatable(remote)) {
          c.syncStatus = "error";
          c.syncError = "Lexware-Kontakt hat mehrere Adressen/E-Mails/Telefonnummern/Ansprechpartner und kann per API nicht geändert werden – bitte in Lexware manuell pflegen.";
          report.readOnly.push(c.id);
          await this.repo.save(c);
          continue;
        }
        const res = await this.lx.updateContact(c.lexwareId, toLexware(c.values, remote));
        c.lexwareVersion = res.version;
        c.base = { ...c.values };
        c.syncStatus = "synced";
        c.lastSyncedAt = this.now();
        c.syncError = undefined;
        report.pushedUpdates++;
        await this.repo.save(c);
      } catch (e) {
        c.syncStatus = "error";
        c.syncError = (e as Error).message;
        report.errors.push({ customerId: c.id, message: c.syncError });
        await this.repo.save(c);
      }
    }
    return report;
  }

  /** „Jetzt mit Lexware synchronisieren“ */
  async syncNow(): Promise<SyncReport> {
    const report = emptyReport();
    await this.pull(report);
    await this.push(report);
    return report;
  }

  /** Konflikt auflösen: Benutzer wählt je Feld Lexware- oder App-Wert. */
  async resolveConflict(customerId: string, field: SyncField, choice: "local" | "remote") {
    const c = (await this.repo.all()).find((x) => x.id === customerId);
    if (!c) throw new Error("Kunde nicht gefunden");
    const open = await this.conflicts.openFor(customerId);
    const conf = open.find((x) => x.field === field);
    if (!conf) return;
    c.values[field] = choice === "local" ? conf.local : conf.remote;
    if (c.base) c.base[field] = conf.remote; // Lexware-Stand ist bekannt
    await this.conflicts.resolve(customerId, field);
    const remaining = await this.conflicts.openFor(customerId);
    if (remaining.length === 0) {
      const differs = SYNC_FIELDS.some((f) => c.values[f] !== (c.base?.[f] ?? ""));
      c.syncStatus = differs ? "pending_push" : "synced";
    }
    await this.repo.save(c);
  }
}
