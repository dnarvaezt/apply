/** Perfil de candidato; aísla vacantes, CVs, contactos, empresas y fragmentos del RAG (#98, #107). */
export interface Profile {
  id: string;
  name: string;
  isDefault: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface ProfileSummary extends Profile {
  vacanciesCount: number;
  cvsCount: number;
  contactsCount: number;
  companiesCount: number;
  profileFilesCount: number;
}

export type ProfileWithSummary = ProfileSummary;

export interface CreateProfileRequest {
  name: string;
}

export interface UpdateProfileRequest {
  name?: string;
  isDefault?: true;
}

export interface DeleteProfileResponse {
  deletedId: string;
  fallbackProfileId: string;
  promotedDefaultId: string | null;
}
