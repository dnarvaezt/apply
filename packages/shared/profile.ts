/** Perfil de candidato; aísla vacantes, CVs, contactos y fragmentos del RAG (#98). */
export interface Profile {
  id: string;
  name: string;
  isDefault: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface CreateProfileRequest {
  name: string;
}
