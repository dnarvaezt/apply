import type {
  CvDoc,
  CvMatchReport,
  GenerateCvRequest,
  MatchReport,
  RetrievedChunk,
  Vacancy,
} from "@apply/shared";
import { Hono } from "hono";
import { streamSSE } from "hono/streaming";
import { cvPdfFilename } from "../storage.ts";
import type { CvsRepository } from "./repository.ts";

export interface CvRoutesDeps {
  repo: CvsRepository;
  getVacancy: (id: string, profileId: number) => Promise<Vacancy | null>;
  retrieve: (vacancy: Vacancy, profileId: number) => Promise<MatchReport>;
  /** Frontera externa: redacta el CV con Claude, por fragmentos de Markdown; `signal` cancela la generación. */
  streamCv: (
    vacancy: Vacancy,
    chunks: RetrievedChunk[],
    instructions?: string,
    signal?: AbortSignal,
  ) => AsyncIterable<string>;
  cleanMarkdown: (markdown: string) => string;
  /** Genera el PDF en memoria; la API no lo guarda (C1). */
  renderPdf: (markdown: string, title: string) => Promise<Uint8Array>;
  /** Informe de match del CV generado frente a su vacante (D6). */
  matchReport: (cv: CvDoc, vacancy: Vacancy) => Promise<CvMatchReport>;
}

const NOT_FOUND = { error: "CV no encontrado" };

export function cvRoutes({
  repo,
  getVacancy,
  retrieve,
  streamCv,
  cleanMarkdown,
  renderPdf,
  matchReport,
}: CvRoutesDeps) {
  return new Hono()
    .get("/cvs", async (c) => c.json(await repo.list(c.get("profileId"))))

    .get("/cvs/:id", async (c) => {
      const cv = await repo.get(c.req.param("id"), c.get("profileId"));
      return cv ? c.json(cv) : c.json(NOT_FOUND, 404);
    })

    .get("/cvs/:id/match", async (c) => {
      const profileId = c.get("profileId");
      const cv = await repo.get(c.req.param("id"), profileId);
      if (!cv) return c.json(NOT_FOUND, 404);
      const vacancy = cv.vacancyId === null ? null : await getVacancy(cv.vacancyId, profileId);
      if (!vacancy) return c.json({ error: "El CV no tiene vacante con la cual medirlo" }, 404);
      return c.json(await matchReport(cv, vacancy));
    })

    .put("/cvs/:id", async (c) => {
      const body = await c.req.json<{ markdown: string; title?: string }>();
      const updated = await repo.update(c.req.param("id"), body, c.get("profileId"));
      return updated ? c.json(updated) : c.json(NOT_FOUND, 404);
    })

    .delete("/cvs/:id", async (c) => {
      await repo.remove(c.req.param("id"), c.get("profileId"));
      return c.json({ ok: true });
    })

    .post("/cvs/generate", async (c) => {
      const profileId = c.get("profileId");
      const { vacancyId, instructions } = await c.req.json<GenerateCvRequest>();
      const vacancy = await getVacancy(vacancyId, profileId);
      if (!vacancy) return c.json({ error: "Vacante no encontrada" }, 404);

      return streamSSE(c, async (stream) => {
        // Si el cliente se desconecta, se cancela la CLI: no se paga un CV que nadie va a leer.
        const generation = new AbortController();
        stream.onAbort(() => generation.abort());
        try {
          await stream.writeSSE({ event: "status", data: "Recuperando evidencia del perfil…" });
          const report = await retrieve(vacancy, profileId);
          await stream.writeSSE({ event: "match", data: JSON.stringify(report) });
          await stream.writeSSE({ event: "status", data: "Redactando CV con Claude…" });

          let markdown = "";
          for await (const delta of streamCv(
            vacancy,
            report.chunks,
            instructions,
            generation.signal,
          )) {
            markdown += delta;
            await stream.writeSSE({ event: "delta", data: JSON.stringify(delta) });
          }
          if (generation.signal.aborted) return;

          const doc = await repo.saveForVacancy(
            {
              vacancyId: vacancy.id,
              title: `${vacancy.title} — ${vacancy.company}`,
              markdown: cleanMarkdown(markdown),
              language: vacancy.language,
            },
            profileId,
          );
          await stream.writeSSE({ event: "done", data: JSON.stringify(doc) });
        } catch (err) {
          console.error(err);
          const message = err instanceof Error ? err.message : String(err);
          await stream.writeSSE({ event: "error", data: message });
        }
      });
    })

    .get("/cvs/:id/pdf", async (c) => {
      const cv = await repo.get(c.req.param("id"), c.get("profileId"));
      if (!cv) return c.json(NOT_FOUND, 404);
      const pdf = await renderPdf(cv.markdown, cv.title);
      const filename = cvPdfFilename(cv.markdown, cv.title);
      // `inline` lo muestra en la vista previa antes de enviarlo (#21); si no, se descarga.
      const disposition = c.req.query("inline") === "1" ? "inline" : "attachment";
      return c.body(pdf as Uint8Array<ArrayBuffer>, 200, {
        "Content-Type": "application/pdf",
        "Content-Disposition": `${disposition}; filename="${filename}"`,
      });
    });
}
