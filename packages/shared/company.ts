import type { Contact } from "./contact.ts";
import type { Vacancy } from "./vacancy.ts";

/** Empresa aislada por perfil (#107). */
export interface Company {
  id: string;
  name: string;
  websiteUrl: string | null;
  sector: string | null;
  location: string | null;
  notes: string | null;
  archivedAt: string | null;
  createdAt: string;
}

export interface CompanyWithCounts extends Company {
  vacanciesCount: number;
  contactsCount: number;
}

export interface CompanyDetail extends Company {
  vacancies: Vacancy[];
  contacts: Contact[];
}

export interface CreateCompanyRequest {
  name: string;
  websiteUrl?: string | null;
  sector?: string | null;
  location?: string | null;
  notes?: string | null;
}

export interface UpdateCompanyRequest {
  name?: string;
  websiteUrl?: string | null;
  sector?: string | null;
  location?: string | null;
  notes?: string | null;
}
