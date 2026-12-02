/**
 * Ausschnitt der Lexware-Office-Public-API (https://developers.lexware.io/docs/), nur dokumentierte Felder.
 * Stand der Prüfung: Dezember 2026. Gateway: https://api.lexware.io, max. 2 Requests/Sekunde (sonst HTTP 429).
 */

export interface LxAddress {
  supplement?: string;
  street?: string;
  zip?: string;
  city?: string;
  countryCode: string; // ISO 3166 alpha-2, Pflicht
}

export interface LxContactPerson {
  salutation?: string;
  firstName?: string;
  lastName: string;
  primary?: boolean;
  emailAddress?: string;
  phoneNumber?: string;
}

export interface LxContact {
  id?: string;
  organizationId?: string;
  version: number;
  roles: { customer?: { number?: number }; vendor?: { number?: number } };
  company?: {
    name: string;
    taxNumber?: string;
    vatRegistrationId?: string;
    allowTaxFreeInvoices?: boolean;
    contactPersons?: LxContactPerson[];
  };
  person?: { salutation?: string; firstName?: string; lastName: string };
  addresses?: { billing?: LxAddress[]; shipping?: LxAddress[] };
  emailAddresses?: { business?: string[]; office?: string[]; private?: string[]; other?: string[] };
  phoneNumbers?: { business?: string[]; office?: string[]; mobile?: string[]; private?: string[]; fax?: string[]; other?: string[] };
  note?: string;
  archived?: boolean;
  updatedDate?: string;
}

export interface LxPage<T> {
  content: T[];
  first: boolean;
  last: boolean;
  totalPages: number;
  totalElements: number;
  number: number;
  size: number;
}

export interface LxWebhookEvent {
  organizationId: string;
  eventType: string; // z. B. contact.created, contact.changed, contact.deleted, invoice.status.changed, payment.changed
  resourceId: string;
  eventDate: string;
}

/** Port, den die Sync-Engine benutzt – real: LexwareClient, in Tests: In-Memory-Fake. */
export interface LexwareContactsPort {
  listCustomers(onPage?: (page: number, total: number) => void): Promise<LxContact[]>;
  getContact(id: string): Promise<LxContact>;
  findContacts(filter: { name?: string; email?: string; number?: number }): Promise<LxContact[]>;
  createContact(c: LxContact): Promise<{ id: string; version: number }>;
  updateContact(id: string, c: LxContact): Promise<{ id: string; version: number }>;
}
