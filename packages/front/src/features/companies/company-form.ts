import type { Company, CreateCompanyRequest, UpdateCompanyRequest } from "@apply/shared";

export interface CompanyFormValues {
  name: string;
  sector: string;
  location: string;
  websiteUrl: string;
  notes: string;
}

export const EMPTY_COMPANY_FORM: CompanyFormValues = {
  name: "",
  sector: "",
  location: "",
  websiteUrl: "",
  notes: "",
};

export function companyToFormValues(company: Company): CompanyFormValues {
  return {
    name: company.name,
    sector: company.sector ?? "",
    location: company.location ?? "",
    websiteUrl: company.websiteUrl ?? "",
    notes: company.notes ?? "",
  };
}

const optional = (value: string): string | null => {
  const trimmed = value.trim();
  return trimmed === "" ? null : trimmed;
};

export function toCreateCompanyPayload(values: CompanyFormValues): CreateCompanyRequest {
  return {
    name: values.name.trim(),
    sector: optional(values.sector),
    location: optional(values.location),
    websiteUrl: optional(values.websiteUrl),
    notes: optional(values.notes),
  };
}

export function toUpdateCompanyPayload(values: CompanyFormValues): UpdateCompanyRequest {
  return toCreateCompanyPayload(values);
}
