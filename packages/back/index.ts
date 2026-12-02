import path from "node:path";
import { serve } from "@hono/node-server";
import { Hono } from "hono";
import { createApplicationsRepository } from "./applications/repository.ts";
import { applicationRoutes } from "./applications/routes.ts";
import { claudeBinaryExists } from "./claude/binary.ts";
import { readClaudeConfig } from "./claude/cli.ts";
import { createContactsRepository } from "./contacts/repository.ts";
import { contactRoutes } from "./contacts/routes.ts";
import { createCvsRepository } from "./cvs/repository.ts";
import { cvRoutes } from "./cvs/routes.ts";
import { closeDb, getDb } from "./db.ts";
import { createEmailDraftsRepository } from "./emails/repository.ts";
import { emailDraftRoutes } from "./emails/routes.ts";
import { createEmailSender } from "./emails/send.ts";
import { emailSendRoutes } from "./emails/send-routes.ts";
import { apiErrorHandler } from "./errors.ts";
import { fetchVacancyText } from "./fetch-url.ts";
import { readGmailConfig, readSyncMinutes } from "./gmail/config.ts";
import { createGmailConnection } from "./gmail/connection.ts";
import { gmailRoutes } from "./gmail/routes.ts";
import { createReplySync } from "./gmail/sync.ts";
import { createSyncRepository } from "./gmail/sync-repository.ts";
import { gmailSyncRoutes } from "./gmail/sync-routes.ts";
import { createTokenStore } from "./gmail/token-store.ts";
import { healthRoutes } from "./health/routes.ts";
import {
  cleanMarkdown,
  draftApplicationEmail,
  extractVacancy,
  extractVacancyFromImage,
  extractVacancyFromWeb,
  streamCv,
} from "./llm.ts";
import { createMatchReportsRepository } from "./match-reports/repository.ts";
import { createCvMatcher } from "./match-reports/service.ts";
import { createMetricsRepository } from "./metrics/repository.ts";
import { metricRoutes } from "./metrics/routes.ts";
import { ENV_FILE } from "./paths.ts";
import { closeBrowser, markdownToPdf } from "./pdf.ts";
import { createProcessRepository } from "./process/repository.ts";
import { processRoutes } from "./process/routes.ts";
import { profileRoutes } from "./profile/routes.ts";
import { attachQuizWebSocket, quizRoutes } from "./quiz/routes.ts";
import { QuizSession } from "./quiz/session.ts";
import { QuizWsHub } from "./quiz/ws-hub.ts";
import { EMBED_MODEL, embed } from "./rag/embed.ts";
import { buildIndex, getIndexStatus, retrieveForVacancy } from "./rag/index.ts";
import { DATA_DIR, ensureDataDirs, PROFILE_DIR } from "./storage.ts";
import { createImageStore } from "./vacancies/image-store.ts";
import { createVacanciesRepository } from "./vacancies/repository.ts";
import { vacancyRoutes } from "./vacancies/routes.ts";

try {
  process.loadEnvFile(ENV_FILE);
} catch {
  // sin .env: se usan las variables de entorno del proceso
}

await ensureDataDirs();

const app = new Hono().basePath("/api");

app.onError(apiErrorHandler);

app.route(
  "/",
  healthRoutes({
    config: () => readClaudeConfig(process.env),
    binaryExists: (bin) => claudeBinaryExists(bin, process.env.PATH ?? ""),
  }),
);

// ───────────── Perfil (base de conocimiento del RAG) ─────────────

app.route("/", profileRoutes({ dir: PROFILE_DIR }));

app.get("/index/status", async (c) => c.json(await getIndexStatus()));
app.post("/index/rebuild", async (c) => c.json(await buildIndex()));

// ───────────── Vacantes, CVs y postulaciones (Postgres) ─────────────

const vacanciesRepo = createVacanciesRepository(getDb());
const cvsRepo = createCvsRepository(getDb());

app.route(
  "/",
  vacancyRoutes({
    repo: vacanciesRepo,
    imageStore: createImageStore(path.join(DATA_DIR, "vacancy-images")),
    fetchText: fetchVacancyText,
    extract: extractVacancy,
    extractFromImage: extractVacancyFromImage,
    extractFromWeb: extractVacancyFromWeb,
    retrieve: retrieveForVacancy,
  }),
);
app.route(
  "/",
  cvRoutes({
    repo: cvsRepo,
    getVacancy: (id) => vacanciesRepo.get(id),
    retrieve: retrieveForVacancy,
    streamCv,
    cleanMarkdown,
    renderPdf: markdownToPdf,
    matchReport: createCvMatcher({
      repo: createMatchReportsRepository(getDb()),
      embedModel: EMBED_MODEL,
      embed,
    }),
  }),
);
app.route("/", applicationRoutes({ repo: createApplicationsRepository(getDb()) }));
app.route("/", contactRoutes({ repo: createContactsRepository(getDb()) }));
app.route("/", metricRoutes({ repo: createMetricsRepository(getDb()) }));
app.route("/", processRoutes({ repo: createProcessRepository(getDb()) }));
app.route(
  "/",
  emailDraftRoutes({
    repo: createEmailDraftsRepository(getDb()),
    getCv: (id) => cvsRepo.get(id),
    getVacancy: (id) => vacanciesRepo.get(id),
    draft: (input) => draftApplicationEmail(input),
  }),
);

// ───────────── Gmail (opcional: sin credenciales la app sigue funcionando) ─────────────

const gmailConfig = readGmailConfig();
const gmail =
  gmailConfig &&
  createGmailConnection({ config: gmailConfig, store: createTokenStore(gmailConfig.tokenDir) });
app.route("/", gmailRoutes({ gmail }));
app.route(
  "/",
  emailSendRoutes({
    sender: createEmailSender({
      repo: createEmailDraftsRepository(getDb()),
      gmail,
      getCv: (id) => cvsRepo.get(id),
      renderPdf: markdownToPdf,
    }),
  }),
);

// Detección de respuestas (#22): al iniciar y cada N minutos; sin cuenta usable no llama a Gmail.
const syncMinutes = readSyncMinutes();
const replySync = createReplySync({
  gmail,
  repo: createSyncRepository(getDb()),
  applications: createApplicationsRepository(getDb()),
  intervalMinutes: syncMinutes,
});
app.route("/", gmailSyncRoutes({ sync: replySync }));
const syncReplies = () =>
  replySync.run().catch((e: unknown) => {
    console.error("Gmail: la detección de respuestas falló:", e instanceof Error ? e.message : e);
  });
const syncTimer = setInterval(syncReplies, syncMinutes * 60_000);
syncTimer.unref();
void syncReplies();

const port = Number(process.env.PORT ?? 3001);

let quizSession: QuizSession;
const quizHub = new QuizWsHub({
  onConnect: (socket) => quizHub.send(socket, { type: "state", ...quizSession.getState() }),
  onMessage: (msg) => {
    if (msg.type === "start") void quizSession.start(msg.url);
    else if (msg.type === "stop") void quizSession.stop();
    else if (msg.type === "retry") void quizSession.retry();
  },
});
quizSession = new QuizSession({ emit: (msg) => quizHub.broadcast(msg) });
app.route("/", quizRoutes({ session: quizSession, port }));

const server = serve({ fetch: app.fetch, port }, () => {
  console.log(
    `API local en http://localhost:${port}/api  ·  modelo: ${readClaudeConfig(process.env).model}`,
  );
});
attachQuizWebSocket(server, quizHub);

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, async () => {
    clearInterval(syncTimer);
    quizHub.closeAll();
    await quizSession.close();
    gmail?.close();
    await closeBrowser();
    await closeDb();
    process.exit(0);
  });
}
