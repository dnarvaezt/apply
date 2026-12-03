import { rm } from "node:fs/promises";
import path from "node:path";
import { serve } from "@hono/node-server";
import { Hono } from "hono";
import { channelRoutes } from "./applications/channel-routes.ts";
import { createApplicationsRepository } from "./applications/repository.ts";
import { applicationRoutes } from "./applications/routes.ts";
import { claudeBinaryExists } from "./claude/binary.ts";
import { readClaudeConfig } from "./claude/cli.ts";
import { createCompaniesRepository } from "./companies/repository.ts";
import { companyRoutes } from "./companies/routes.ts";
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
import { mountProfileMiddleware } from "./profiles/middleware.ts";
import { createProfilesRepository } from "./profiles/repository.ts";
import { profilesRoutes } from "./profiles/routes.ts";
import { attachQuizWebSocket, quizRoutes } from "./quiz/routes.ts";
import { QuizSession } from "./quiz/session.ts";
import { QuizWsHub } from "./quiz/ws-hub.ts";
import { EMBED_MODEL, embed } from "./rag/embed.ts";
import { buildIndex, evictProfileIndex, getIndexStatus, retrieveForVacancy } from "./rag/index.ts";
import { indexRoutes } from "./rag/routes.ts";
import { DATA_DIR, ensureDataDirs, ensureProfileDir, PROFILE_DIR, profileDir } from "./storage.ts";
import { createImageStore } from "./vacancies/image-store.ts";
import { createVacanciesRepository } from "./vacancies/repository.ts";
import { vacancyRoutes } from "./vacancies/routes.ts";

try {
  process.loadEnvFile(ENV_FILE);
} catch {
  // sin .env: se usan las variables de entorno del proceso
}

await ensureDataDirs();

const db = getDb();
const profilesRepo = createProfilesRepository(db);
const defaultProfile = await profilesRepo.getDefault();
if (!defaultProfile) {
  throw new Error("No existe un perfil por defecto; corre `npm run db:migrate`");
}
await ensureProfileDir(Number(defaultProfile.id), { legacyDir: PROFILE_DIR });

const imageStore = createImageStore(path.join(DATA_DIR, "vacancy-images"));

const vacanciesRepo = createVacanciesRepository(db);
const cvsRepo = createCvsRepository(db);
const applicationsRepo = createApplicationsRepository(db);

const gmailConfig = readGmailConfig();
const gmail =
  gmailConfig &&
  createGmailConnection({ config: gmailConfig, store: createTokenStore(gmailConfig.tokenDir) });

// Detección de respuestas (#22): al iniciar y cada N minutos; sin cuenta usable no llama a Gmail.
const syncMinutes = readSyncMinutes();
const replySync = createReplySync({
  gmail,
  repo: createSyncRepository(db),
  applications: applicationsRepo,
  intervalMinutes: syncMinutes,
});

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

const app = new Hono().basePath("/api");

app.onError(apiErrorHandler);

// ───────────── Rutas globales (sin middleware de perfil, REQ-002 / REQ-003) ─────────────

app.route(
  "/",
  healthRoutes({
    config: () => readClaudeConfig(process.env),
    binaryExists: (bin) => claudeBinaryExists(bin, process.env.PATH ?? ""),
  }),
);
app.route(
  "/",
  profilesRoutes({
    repo: profilesRepo,
    removeProfileDir: (id) => rm(profileDir(id), { recursive: true, force: true }),
    removeVacancyImage: (vacancyId) => imageStore.remove(vacancyId),
    evictIndex: evictProfileIndex,
  }),
);
app.route("/", channelRoutes({ repo: applicationsRepo }));
app.route("/", gmailRoutes({ gmail }));
app.route("/", gmailSyncRoutes({ sync: replySync }));
app.route("/", quizRoutes({ session: quizSession, port }));

// ───────────── Rutas con alcance de perfil (REQ-003 / REQ-004) ─────────────

mountProfileMiddleware(app, profilesRepo);

app.route(
  "/",
  profileRoutes({
    resolveDir: (profileId) => ensureProfileDir(profileId),
  }),
);
app.route("/", indexRoutes({ getStatus: getIndexStatus, rebuild: buildIndex }));

// ───────────── Vacantes, CVs y postulaciones (Postgres) ─────────────

app.route(
  "/",
  vacancyRoutes({
    repo: vacanciesRepo,
    imageStore,
    fetchText: fetchVacancyText,
    extract: extractVacancy,
    extractFromImage: extractVacancyFromImage,
    extractFromWeb: extractVacancyFromWeb,
    retrieve: (vacancy, profileId) => retrieveForVacancy(vacancy, profileId),
  }),
);
app.route(
  "/",
  cvRoutes({
    repo: cvsRepo,
    getVacancy: (id, profileId) => vacanciesRepo.get(id, profileId),
    retrieve: (vacancy, profileId) => retrieveForVacancy(vacancy, profileId),
    streamCv,
    cleanMarkdown,
    renderPdf: markdownToPdf,
    matchReport: createCvMatcher({
      repo: createMatchReportsRepository(db),
      embedModel: EMBED_MODEL,
      embed,
    }),
  }),
);
app.route("/", applicationRoutes({ repo: applicationsRepo }));
app.route("/", companyRoutes({ repo: createCompaniesRepository(db) }));
app.route("/", contactRoutes({ repo: createContactsRepository(db) }));
app.route("/", metricRoutes({ repo: createMetricsRepository(db) }));
app.route("/", processRoutes({ repo: createProcessRepository(db) }));
app.route(
  "/",
  emailDraftRoutes({
    repo: createEmailDraftsRepository(db),
    getCv: (id, profileId) => cvsRepo.get(id, profileId),
    getVacancy: (id, profileId) => vacanciesRepo.get(id, profileId),
    draft: (input) => draftApplicationEmail(input),
  }),
);
app.route(
  "/",
  emailSendRoutes({
    sender: createEmailSender({
      repo: createEmailDraftsRepository(db),
      gmail,
      getCv: (id, profileId) => cvsRepo.get(id, profileId),
      renderPdf: markdownToPdf,
    }),
  }),
);

const syncReplies = () =>
  replySync.run().catch((e: unknown) => {
    console.error("Gmail: la detección de respuestas falló:", e instanceof Error ? e.message : e);
  });
const syncTimer = setInterval(syncReplies, syncMinutes * 60_000);
syncTimer.unref();
void syncReplies();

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
