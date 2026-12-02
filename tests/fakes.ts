/**
 * Test-Doubles. Sie bilden das dokumentierte Verhalten der Lexware-API nach (Versionierung, Filter,
 * Update-Sperre bei Mehrfachlisten) und sind AUSSCHLIESSLICH für automatisierte Tests gedacht –
 * keine Simulation im Produktivbetrieb.
 */
import type { LexwareContactsPort, LxContact } from "../src/integrations/lexware/types";
import type { ConflictStore, CustomerRepo, FieldConflict, LocalCustomer, SyncField } from "../src/domain/customerSync";
import { isRemoteUpdatable } from "../src/domain/customerSync";

export class FakeLexware implements LexwareContactsPort {
  contacts = new Map<string, LxContact>();
  calls = { create: 0, update: 0, list: 0 };
  private n = 1;
  private nextNumber = 10001;

  seed(c: Omit<LxContact, "id" | "version" | "roles"> & { number?: number }) {
    const id = `lx-${this.n++}`;
    const { number, ...rest } = c;
    this.contacts.set(id, { ...structuredClone(rest), id, version: 1, roles: { customer: { number: number ?? this.nextNumber++ } }, updatedDate: new Date().toISOString() });
    return id;
  }

  /** Änderung „in Lexware durch den Benutzer“ */
  editInLexware(id: string, mut: (c: LxContact) => void) {
    const c = this.contacts.get(id)!;
    mut(c);
    c.version++;
    c.updatedDate = new Date().toISOString();
  }

  async listCustomers() {
    this.calls.list++;
    return [...this.contacts.values()].map((c) => structuredClone(c));
  }
  async getContact(id: string) {
    const c = this.contacts.get(id);
    if (!c) throw new Error("404");
    return structuredClone(c);
  }
  async findContacts(f: { name?: string; email?: string; number?: number }) {
    return [...this.contacts.values()].filter(
      (c) =>
        (!f.name || (c.company?.name ?? "").toLowerCase().includes(f.name.toLowerCase())) &&
        (!f.email || Object.values(c.emailAddresses ?? {}).flat().some((e) => e?.toLowerCase().includes(f.email!.toLowerCase()))) &&
        (f.number == null || c.roles.customer?.number === f.number),
    );
  }
  async createContact(c: LxContact) {
    this.calls.create++;
    const id = `lx-${this.n++}`;
    this.contacts.set(id, { ...structuredClone(c), id, version: 1, roles: { customer: { number: this.nextNumber++ } } });
    return { id, version: 1 };
  }
  async updateContact(id: string, c: LxContact) {
    this.calls.update++;
    const cur = this.contacts.get(id)!;
    if (c.version !== cur.version) throw new Error("409 Conflict – version mismatch");
    if (!isRemoteUpdatable(cur)) throw new Error("406 validation");
    const next = { ...structuredClone(c), id, version: cur.version + 1, roles: cur.roles };
    this.contacts.set(id, next);
    return { id, version: next.version };
  }
}

export class MemRepo implements CustomerRepo {
  items = new Map<string, LocalCustomer>();
  private n = 1;
  async all() {
    return [...this.items.values()];
  }
  async save(c: LocalCustomer) {
    this.items.set(c.id, c);
  }
  newId() {
    return `cust-${this.n++}`;
  }
}

export class MemConflicts implements ConflictStore {
  list: (FieldConflict & { resolved?: boolean })[] = [];
  async add(c: FieldConflict) {
    this.list.push(c);
  }
  async openFor(id: string) {
    return this.list.filter((c) => c.customerId === id && !c.resolved);
  }
  async resolve(id: string, f: SyncField) {
    for (const c of this.list) if (c.customerId === id && c.field === f) c.resolved = true;
  }
}
