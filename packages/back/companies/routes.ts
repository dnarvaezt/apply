import { Hono } from "hono";
import { parseCompanyListQuery, parseCreateCompany, parseUpdateCompany } from "./fields.ts";
import type { CompaniesRepository } from "./repository.ts";

export interface CompanyRoutesDeps {
  repo: CompaniesRepository;
}

const NOT_FOUND = { error: "Empresa no encontrada" };

async function readBody(c: { req: { json: () => Promise<unknown> } }): Promise<unknown> {
  return c.req.json().catch(() => null);
}

function conflictPayload(existingId: string, archived: boolean) {
  return {
    error: archived
      ? "Ya existe una empresa archivada con ese nombre en este perfil"
      : "Ya existe una empresa con ese nombre en este perfil",
    existingId,
    archived,
  };
}

/** Rutas HTTP de empresas aisladas por perfil (#109). No expone DELETE (RF-03). */
export function companyRoutes({ repo }: CompanyRoutesDeps) {
  return new Hono()
    .get("/companies", async (c) => {
      const query = parseCompanyListQuery({
        archived: c.req.query("archived"),
        q: c.req.query("q"),
      });
      if (!query.ok) return c.json({ error: query.error }, 400);
      return c.json(await repo.list(c.get("profileId"), query.value));
    })

    .post("/companies", async (c) => {
      const parsed = parseCreateCompany(await readBody(c));
      if (!parsed.ok) return c.json({ error: parsed.error }, 400);
      const result = await repo.create(parsed.value, c.get("profileId"));
      if (result.status === "conflict") {
        return c.json(conflictPayload(result.existingId, result.archived), 409);
      }
      return c.json(result.company, 201);
    })

    .get("/companies/:id", async (c) => {
      const detail = await repo.getDetail(c.req.param("id"), c.get("profileId"));
      return detail ? c.json(detail) : c.json(NOT_FOUND, 404);
    })

    .patch("/companies/:id", async (c) => {
      const parsed = parseUpdateCompany(await readBody(c));
      if (!parsed.ok) return c.json({ error: parsed.error }, 400);
      const result = await repo.update(c.req.param("id"), parsed.value, c.get("profileId"));
      if (result.status === "not_found") return c.json(NOT_FOUND, 404);
      if (result.status === "conflict") {
        return c.json(conflictPayload(result.existingId, result.archived), 409);
      }
      return c.json(result.company);
    })

    .post("/companies/:id/archive", async (c) => {
      const archived = await repo.archive(c.req.param("id"), c.get("profileId"));
      return archived ? c.json(archived) : c.json(NOT_FOUND, 404);
    })

    .post("/companies/:id/unarchive", async (c) => {
      const unarchived = await repo.unarchive(c.req.param("id"), c.get("profileId"));
      return unarchived ? c.json(unarchived) : c.json(NOT_FOUND, 404);
    });
}
