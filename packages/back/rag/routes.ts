import type { IndexStatus } from "@apply/shared";
import { Hono } from "hono";

export interface IndexRoutesDeps {
  getStatus: (profileId: number) => Promise<IndexStatus>;
  rebuild: (profileId: number) => Promise<IndexStatus>;
}

/** Estado y reconstrucción del índice RAG del perfil activo (REQ-005 / REQ-006). */
export function indexRoutes({ getStatus, rebuild }: IndexRoutesDeps) {
  return new Hono()
    .get("/index/status", async (c) => c.json(await getStatus(c.get("profileId"))))
    .post("/index/rebuild", async (c) => c.json(await rebuild(c.get("profileId"))));
}
