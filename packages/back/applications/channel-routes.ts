import { Hono } from "hono";
import type { ApplicationsRepository } from "./repository.ts";

export interface ChannelRoutesDeps {
  repo: Pick<ApplicationsRepository, "channels">;
}

/** Catálogo global de canales de contacto (REQ-002; independiente del perfil activo). */
export function channelRoutes({ repo }: ChannelRoutesDeps) {
  return new Hono().get("/channels", async (c) => c.json(await repo.channels()));
}
