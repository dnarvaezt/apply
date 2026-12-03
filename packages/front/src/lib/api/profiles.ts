import type { CreateProfileRequest, Profile } from "@apply/shared";
import { json, request } from "./http.ts";

export const profilesApi = {
  list: () => request<Profile[]>("/profiles"),
  create: (input: CreateProfileRequest) =>
    request<Profile>("/profiles", { method: "POST", body: json(input) }),
};
