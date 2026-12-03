import type {
  CreateProfileRequest,
  DeleteProfileResponse,
  Profile,
  ProfileSummary,
  UpdateProfileRequest,
} from "@apply/shared";
import { json, request } from "./http.ts";

export const profilesApi = {
  list: () => request<Profile[]>("/profiles"),
  summaries: () => request<ProfileSummary[]>("/profiles/summaries"),
  create: (input: CreateProfileRequest) =>
    request<Profile>("/profiles", { method: "POST", body: json(input) }),
  update: (id: string, input: UpdateProfileRequest) =>
    request<Profile>(`/profiles/${encodeURIComponent(id)}`, {
      method: "PATCH",
      body: json(input),
    }),
  remove: (id: string) =>
    request<DeleteProfileResponse>(`/profiles/${encodeURIComponent(id)}`, {
      method: "DELETE",
    }),
};
