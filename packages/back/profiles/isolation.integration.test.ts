import { access, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type {
  Application,
  ApplicationContact,
  ApplicationTimeline,
  CvDoc,
  EmailDraft,
  MatchReport,
  Profile,
  TrackingMetrics,
  Vacancy,
  VacancyProcess,
} from "@apply/shared";
import { eq, sql } from "drizzle-orm";
import { Hono } from "hono";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { outboundEmails, profiles } from "#db";
import { createApplicationsRepository } from "../applications/repository.ts";
import { applicationRoutes } from "../applications/routes.ts";
import { createContactsRepository } from "../contacts/repository.ts";
import { contactRoutes } from "../contacts/routes.ts";
import { createCvsRepository } from "../cvs/repository.ts";
import { cvRoutes } from "../cvs/routes.ts";
import { createEmailDraftsRepository } from "../emails/repository.ts";
import { emailDraftRoutes } from "../emails/routes.ts";
import { createEmailSender } from "../emails/send.ts";
import { emailSendRoutes } from "../emails/send-routes.ts";
import { createGmailConnection, type GmailConnection } from "../gmail/connection.ts";
import { createReplySync } from "../gmail/sync.ts";
import { createSyncRepository } from "../gmail/sync-repository.ts";
import { createTokenStore } from "../gmail/token-store.ts";
import { createMatchReportsRepository } from "../match-reports/repository.ts";
import { createCvMatcher } from "../match-reports/service.ts";
import { createMetricsRepository } from "../metrics/repository.ts";
import { metricRoutes } from "../metrics/routes.ts";
import { createProcessRepository } from "../process/repository.ts";
import { processRoutes } from "../process/routes.ts";
import { createRagIndex } from "../rag/index.ts";
import { ensureProfileDir } from "../storage.ts";
import { type FakeGoogle, startFakeGoogle } from "../test/fake-google.ts";
import { extracted } from "../test/fixtures.ts";
import { createIsolatedDb, type IsolatedDb } from "../test/test-db.ts";
import { createImageStore } from "../vacancies/image-store.ts";
import { createVacanciesRepository } from "../vacancies/repository.ts";
import { vacancyRoutes } from "../vacancies/routes.ts";
import { mountProfileMiddleware, PROFILE_HEADER } from "./middleware.ts";
import { createProfilesRepository } from "./repository.ts";
import { profilesRoutes } from "./routes.ts";

const PNG = Buffer.from("89504e470d0a1a0a", "hex").toString("base64");
const PDF = new Uint8Array([0x25, 0x50, 0x44, 0x46]);
const LONG_TEXT =
  "Buscamos un ingeniero backend con experiencia en TypeScript y PostgreSQL. Contacto: jobs@acme.example ".repeat(
    2,
  );
const MINUTE = 60_000;

let iso: IsolatedDb;
let dataDir: string;
let tokenDir: string;
let google: FakeGoogle;
let gmail: GmailConnection;
let app: Hono;
let profileA: number;
let profileB: number;
let profileC: number;

const renderPdf = vi.fn(async (_md: string, _title: string) => PDF);
const draftEmail = vi.fn(async () => ({
  subject: "Postulación Backend",
  body: "Adjunto mi CV para la vacante.",
  language: "es" as const,
}));
const streamCv = vi.fn(async function* () {
  yield "# Ana Pérez\n\nBackend TypeScript y PostgreSQL.";
});

function fakeEmbed(texts: string[]): Promise<number[][]> {
  return Promise.resolve(
    texts.map((t) => {
      const vec = new Array<number>(384).fill(0);
      vec[0] = 1;
      vec[1] = (t.length % 10) / 10;
      return vec;
    }),
  );
}

const COMPANY_HINTS = ["Globex", "Initech"] as const;
const companyFromText = (rawText: string) =>
  COMPANY_HINTS.find((name) => rawText.includes(name)) ?? "ACME S.A.";

const fileExists = (file: string) =>
  access(file).then(
    () => true,
    () => false,
  );

beforeAll(async () => {
  iso = await createIsolatedDb();
});

afterAll(async () => {
  await iso.drop();
});

beforeEach(async () => {
  vi.clearAllMocks();
  await iso.db.execute(
    sql`TRUNCATE gmail_sync_state, outbound_emails, vacancy_status_changes, vacancy_contacts, contacts, application_events, applications, match_reports, cvs, vacancies, companies, profile_chunks RESTART IDENTITY CASCADE`,
  );
  await iso.db.delete(profiles).where(eq(profiles.isDefault, false));

  dataDir = await mkdtemp(path.join(tmpdir(), "apply-isolation-"));
  tokenDir = await mkdtemp(path.join(tmpdir(), "apply-isolation-gmail-"));
  google = await startFakeGoogle();
  gmail = createGmailConnection({
    config: {
      clientId: "cliente-prueba",
      clientSecret: "secreto-prueba",
      tokenDir,
      authUrl: google.authUrl,
      tokenUrl: google.tokenUrl,
      apiRootUrl: google.url,
    },
    store: createTokenStore(tokenDir),
  });
  expect((await fetch((await gmail.start()).authUrl)).status).toBe(200);

  const profilesRepo = createProfilesRepository(iso.db);
  const defaultProfile = await profilesRepo.getDefault();
  if (!defaultProfile) throw new Error("falta perfil default");
  profileA = Number(defaultProfile.id);

  const vacanciesRepo = createVacanciesRepository(iso.db);
  const cvsRepo = createCvsRepository(iso.db);
  const applicationsRepo = createApplicationsRepository(iso.db);
  const contactsRepo = createContactsRepository(iso.db);
  const processRepo = createProcessRepository(iso.db);
  const emailsRepo = createEmailDraftsRepository(iso.db);
  const metricsRepo = createMetricsRepository(iso.db);

  const dirA = await ensureProfileDir(profileA, { dataDir });
  await writeFile(
    path.join(dirA, "90-solo-a.md"),
    "# Experiencia Perfil A\n\nTypeScript, PostgreSQL, Docker y TokenUnicoA.\n",
  );

  const retrieve = async (vacancy: Vacancy, profileId?: number): Promise<MatchReport> => {
    const resolved = profileId ?? profileA;
    const dir = await ensureProfileDir(resolved, { dataDir });
    const rag = createRagIndex({
      db: iso.db,
      profileId: resolved,
      profileDir: dir,
      model: "test/embed",
      embed: fakeEmbed,
    });
    return rag.retrieveForVacancy(vacancy);
  };

  app = new Hono().basePath("/api");
  app.route(
    "/",
    profilesRoutes({
      repo: profilesRepo,
      initDir: (id) => ensureProfileDir(id, { dataDir }),
    }),
  );

  mountProfileMiddleware(app, profilesRepo);

  app.route(
    "/",
    vacancyRoutes({
      repo: vacanciesRepo,
      imageStore: createImageStore(path.join(dataDir, "vacancy-images")),
      fetchText: async () => ({ text: LONG_TEXT, postedAt: null, company: null }),
      extract: async (rawText) => extracted({ company: companyFromText(rawText) }),
      extractFromImage: async () => ({ ...extracted(), transcription: LONG_TEXT }),
      extractFromWeb: async () => ({ ...extracted(), pageText: LONG_TEXT }),
      retrieve,
    }),
  );
  app.route(
    "/",
    cvRoutes({
      repo: cvsRepo,
      getVacancy: (id, pid) => vacanciesRepo.get(id, pid),
      retrieve,
      streamCv,
      cleanMarkdown: (md) => md.trim(),
      renderPdf,
      matchReport: createCvMatcher({
        repo: createMatchReportsRepository(iso.db),
        embedModel: "fijo",
        embed: async (texts) => texts.map(() => [1, 0]),
      }),
    }),
  );
  app.route("/", applicationRoutes({ repo: applicationsRepo }));
  app.route("/", contactRoutes({ repo: contactsRepo }));
  app.route("/", processRoutes({ repo: processRepo }));
  app.route("/", metricRoutes({ repo: metricsRepo }));
  app.route(
    "/",
    emailDraftRoutes({
      repo: emailsRepo,
      getCv: (id, pid) => cvsRepo.get(id, pid),
      getVacancy: (id, pid) => vacanciesRepo.get(id, pid),
      draft: draftEmail,
    }),
  );
  app.route(
    "/",
    emailSendRoutes({
      sender: createEmailSender({
        repo: emailsRepo,
        gmail,
        getCv: (id, pid) => cvsRepo.get(id, pid),
        renderPdf,
      }),
    }),
  );

  const createdB = (await (
    await app.request("/api/profiles", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: "Perfil B" }),
    })
  ).json()) as Profile;
  profileB = Number(createdB.id);
  const dirB = await ensureProfileDir(profileB, { dataDir });
  await writeFile(
    path.join(dirB, "90-solo-b.md"),
    "# Experiencia Perfil B\n\nTypeScript, PostgreSQL, Docker y TokenUnicoB.\n",
  );
  // Construir también el índice RAG de B para demostrar que A no lee fragmentos de B.
  await createRagIndex({
    db: iso.db,
    profileId: profileB,
    profileDir: dirB,
    model: "test/embed",
    embed: fakeEmbed,
  }).buildIndex();

  const createdC = (await (
    await app.request("/api/profiles", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: "Perfil C" }),
    })
  ).json()) as Profile;
  profileC = Number(createdC.id);
});

afterEach(async () => {
  gmail.close();
  await google.close();
  await rm(dataDir, { recursive: true, force: true });
  await rm(tokenDir, { recursive: true, force: true });
});

const callAs = (profileId: number, method: string, url: string, body?: unknown) =>
  app.request(`/api${url}`, {
    method,
    headers: {
      [PROFILE_HEADER]: String(profileId),
      ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });

async function createVacancyAs(
  profileId: number,
  body: Record<string, unknown> = { text: LONG_TEXT },
): Promise<Vacancy> {
  const res = await callAs(profileId, "POST", "/vacancies", body);
  expect(res.status).toBe(200);
  return (await res.json()) as Vacancy;
}

async function generateCvAs(
  profileId: number,
  vacancyId: string,
): Promise<{ cv: CvDoc; match: MatchReport }> {
  const res = await callAs(profileId, "POST", "/cvs/generate", { vacancyId });
  expect(res.status).toBe(200);
  const text = await res.text();
  const matchRaw = text.match(/event: match\ndata: (.*)/)?.[1];
  const doneRaw = text.match(/event: done\ndata: (.*)/)?.[1];
  if (!matchRaw || !doneRaw) throw new Error(`SSE incompleto: ${text}`);
  return { cv: JSON.parse(doneRaw) as CvDoc, match: JSON.parse(matchRaw) as MatchReport };
}

describe("AC-001 (REQ-001): aislamiento de vacantes e imágenes en disco", () => {
  it("perfil B no ve, edita, obtiene imagen/match ni borra la vacante o imagen en disco de A", async () => {
    const vacA = await createVacancyAs(profileA, {
      image: { mediaType: "image/png", data: PNG },
    });
    const imgPath = path.join(dataDir, "vacancy-images", `${vacA.id}.png`);
    expect(await fileExists(imgPath)).toBe(true);

    // Perfil B no ve la vacante de A
    expect(await (await callAs(profileB, "GET", "/vacancies")).json()).toEqual([]);
    expect((await callAs(profileB, "GET", `/vacancies/${vacA.id}`)).status).toBe(404);
    expect(
      (await callAs(profileB, "PATCH", `/vacancies/${vacA.id}`, { title: "Hackeada" })).status,
    ).toBe(404);
    expect((await callAs(profileB, "GET", `/vacancies/${vacA.id}/match`)).status).toBe(404);
    expect((await callAs(profileB, "GET", `/vacancies/${vacA.id}/image`)).status).toBe(404);

    // DELETE desde B no elimina la fila ni el archivo en disco
    const delB = await callAs(profileB, "DELETE", `/vacancies/${vacA.id}`);
    expect(delB.status).toBe(200);
    expect(await fileExists(imgPath)).toBe(true);

    // Bajo A la vacante y su imagen siguen intactas y el match usa el RAG de A
    const gotA = await callAs(profileA, "GET", `/vacancies/${vacA.id}`);
    expect(gotA.status).toBe(200);
    expect(((await gotA.json()) as Vacancy).title).toBe(vacA.title);

    const imgA = await callAs(profileA, "GET", `/vacancies/${vacA.id}/image`);
    expect(imgA.status).toBe(200);
    expect(Buffer.from(await imgA.arrayBuffer())).toEqual(Buffer.from(PNG, "base64"));

    const matchA = (await (
      await callAs(profileA, "GET", `/vacancies/${vacA.id}/match`)
    ).json()) as MatchReport;
    const sourcesA = matchA.chunks.map((c) => c.file);
    expect(sourcesA).toContain("90-solo-a.md");
    expect(sourcesA).not.toContain("90-solo-b.md");

    // Borrar desde A sí elimina la vacante y el archivo en disco
    expect((await callAs(profileA, "DELETE", `/vacancies/${vacA.id}`)).status).toBe(200);
    expect(await fileExists(imgPath)).toBe(false);
    expect((await callAs(profileA, "GET", `/vacancies/${vacA.id}`)).status).toBe(404);
  });
});

describe("AC-002 (REQ-002): aislamiento de CVs, PDF, match y generación con RAG del perfil", () => {
  it("perfil B no accede a CVs/PDF/match de A ni genera sobre vacante de A; A usa solo RAG de A", async () => {
    const vacA = await createVacancyAs(profileA);
    const { cv: cvA, match } = await generateCvAs(profileA, vacA.id);
    const ragSources = match.chunks.map((c) => c.file);
    expect(ragSources).toContain("90-solo-a.md");
    expect(ragSources).not.toContain("90-solo-b.md");

    renderPdf.mockClear();
    streamCv.mockClear();

    // Perfil B no lista ni accede al CV de A
    expect(await (await callAs(profileB, "GET", "/cvs")).json()).toEqual([]);
    expect((await callAs(profileB, "GET", `/cvs/${cvA.id}`)).status).toBe(404);
    expect((await callAs(profileB, "PUT", `/cvs/${cvA.id}`, { markdown: "# Hack" })).status).toBe(
      404,
    );
    expect((await callAs(profileB, "GET", `/cvs/${cvA.id}/pdf`)).status).toBe(404);
    expect(renderPdf).not.toHaveBeenCalled();
    expect((await callAs(profileB, "GET", `/cvs/${cvA.id}/match`)).status).toBe(404);
    expect((await callAs(profileB, "POST", "/cvs/generate", { vacancyId: vacA.id })).status).toBe(
      404,
    );
    expect(streamCv).not.toHaveBeenCalled();

    // DELETE desde B no borra el CV de A
    await callAs(profileB, "DELETE", `/cvs/${cvA.id}`);

    // Bajo A todo sigue disponible e intacto
    const gotA = await callAs(profileA, "GET", `/cvs/${cvA.id}`);
    expect(gotA.status).toBe(200);
    expect(((await gotA.json()) as CvDoc).markdown).toBe(cvA.markdown);
    expect((await callAs(profileA, "GET", `/cvs/${cvA.id}/pdf`)).status).toBe(200);
    expect((await callAs(profileA, "GET", `/cvs/${cvA.id}/match`)).status).toBe(200);
  });
});

describe("AC-003 (REQ-003, REQ-004): aislamiento de postulaciones, proceso y contactos", () => {
  it("rechaza cruces entre perfiles en postulaciones, eventos, proceso y contactos", async () => {
    const vacA = await createVacancyAs(profileA);
    const { cv: cvA } = await generateCvAs(profileA, vacA.id);
    const appA = (await (
      await callAs(profileA, "POST", "/applications", { vacancyId: vacA.id, cvId: cvA.id })
    ).json()) as Application;
    const contactA = (await (
      await callAs(profileA, "POST", `/vacancies/${vacA.id}/contacts`, {
        name: "Laura A",
        email: "laura@acme.example",
      })
    ).json()) as ApplicationContact;
    expect(
      (await callAs(profileA, "POST", `/vacancies/${vacA.id}/status`, { to: "interview" })).status,
    ).toBe(201);

    const vacB = await createVacancyAs(profileB);

    // Postulaciones: B no lista ni ve las de A, no crea en vacA ni con cvA
    expect(await (await callAs(profileB, "GET", "/applications")).json()).toEqual([]);
    expect(
      await (await callAs(profileB, "GET", `/applications?vacancyId=${vacA.id}`)).json(),
    ).toEqual([]);
    expect((await callAs(profileB, "POST", "/applications", { vacancyId: vacA.id })).status).toBe(
      404,
    );
    expect(
      (
        await callAs(profileB, "POST", "/applications", {
          vacancyId: vacB.id,
          cvId: cvA.id,
        })
      ).status,
    ).toBe(400);
    expect(await (await callAs(profileB, "GET", "/applications")).json()).toEqual([]);
    expect((await callAs(profileB, "GET", `/applications/${appA.id}`)).status).toBe(404);
    expect(
      (
        await callAs(profileB, "POST", `/applications/${appA.id}/events`, {
          type: "interview",
          source: "manual",
        })
      ).status,
    ).toBe(404);

    // Proceso: B no ve ni mueve vacA
    expect((await callAs(profileB, "GET", `/vacancies/${vacA.id}/process`)).status).toBe(404);
    expect(
      (await callAs(profileB, "POST", `/vacancies/${vacA.id}/status`, { to: "offer" })).status,
    ).toBe(404);

    // Contactos: B no crea en vacA, no edita contactA, no marca markProcessStart
    expect(
      (
        await callAs(profileB, "POST", `/vacancies/${vacA.id}/contacts`, {
          name: "Intruso",
        })
      ).status,
    ).toBe(404);
    expect(
      (await callAs(profileB, "PUT", `/contacts/${contactA.id}`, { name: "Modificado" })).status,
    ).toBe(404);
    expect(
      (
        await callAs(profileB, "PATCH", `/vacancies/${vacA.id}/contacts/${contactA.id}`, {
          isProcessStart: true,
        })
      ).status,
    ).toBe(404);
    expect(
      (
        await callAs(profileB, "PATCH", `/vacancies/${vacB.id}/contacts/${contactA.id}`, {
          isProcessStart: true,
        })
      ).status,
    ).toBe(404);

    // Evento en appB con contactA debe ser rechazado
    const appB = (await (
      await callAs(profileB, "POST", "/applications", { vacancyId: vacB.id })
    ).json()) as Application;
    expect(
      (
        await callAs(profileB, "POST", `/applications/${appB.id}/events`, {
          type: "contacted",
          source: "manual",
          contactId: contactA.id,
        })
      ).status,
    ).toBe(400);

    // Estado de A permanece intacto
    const processA = (await (
      await callAs(profileA, "GET", `/vacancies/${vacA.id}/process`)
    ).json()) as VacancyProcess;
    expect(processA.status).toBe("interview");
    expect(processA.contacts).toHaveLength(1);
    expect(processA.contacts[0]).toMatchObject({ name: "Laura A", isProcessStart: false });
    const timelineA = (await (
      await callAs(profileA, "GET", `/applications/${appA.id}`)
    ).json()) as ApplicationTimeline;
    expect(timelineA.events).toHaveLength(1);
  });
});

describe("AC-004 (REQ-005): aislamiento de borradores y envío de correos", () => {
  it("perfil B recibe 404 al consultar, redactar, editar, enviar o resolver borradores de A", async () => {
    const vacA = await createVacancyAs(profileA);
    const { cv: cvA } = await generateCvAs(profileA, vacA.id);
    const draftRes = await callAs(profileA, "POST", `/cvs/${cvA.id}/email-draft`, {
      to: "talento@acme.example",
    });
    expect(draftRes.status).toBe(201);
    const draftA = (await draftRes.json()) as EmailDraft;
    draftEmail.mockClear();

    // Perfil B recibe 404 en todas las operaciones sobre el CV/borrador de A
    expect((await callAs(profileB, "GET", `/cvs/${cvA.id}/email-draft`)).status).toBe(404);
    expect((await callAs(profileB, "POST", `/cvs/${cvA.id}/email-draft`, {})).status).toBe(404);
    expect(draftEmail).not.toHaveBeenCalled();

    expect(
      (
        await callAs(profileB, "PUT", `/email-drafts/${draftA.id}`, {
          to: "b@example.com",
          subject: "Hack",
          body: "Hack",
        })
      ).status,
    ).toBe(404);
    expect(
      (await callAs(profileB, "POST", `/email-drafts/${draftA.id}/send`, { confirmed: true }))
        .status,
    ).toBe(404);
    expect(google.sent).toHaveLength(0);

    // Incluso en estado sending, B recibe 404 (no 409) en PUT y 404 en resolve
    await iso.db
      .update(outboundEmails)
      .set({ status: "sending" })
      .where(eq(outboundEmails.id, Number(draftA.id)));
    expect(
      (
        await callAs(profileB, "PUT", `/email-drafts/${draftA.id}`, {
          to: "b@example.com",
          subject: "Hack",
          body: "Hack",
        })
      ).status,
    ).toBe(404);
    expect(
      (await callAs(profileB, "POST", `/email-drafts/${draftA.id}/resolve`, { sent: true })).status,
    ).toBe(404);

    // Perfil A sí puede resolver su propio correo
    const resolvedA = await callAs(profileA, "POST", `/email-drafts/${draftA.id}/resolve`, {
      sent: true,
    });
    expect(resolvedA.status).toBe(200);
    expect(((await resolvedA.json()) as EmailDraft).status).toBe("sent");
  });
});

describe("AC-005 (REQ-006): SyncRepository.sentSince y replySync con múltiples perfiles", () => {
  async function sendEmailAs(profileId: number) {
    const vac = await createVacancyAs(profileId);
    const { cv } = await generateCvAs(profileId, vac.id);
    const draft = (await (
      await callAs(profileId, "POST", `/cvs/${cv.id}/email-draft`, {
        to: `hr-${profileId}@acme.example`,
      })
    ).json()) as EmailDraft;
    const before = google.sent.length;
    const sentRes = await callAs(profileId, "POST", `/email-drafts/${draft.id}/send`, {
      confirmed: true,
    });
    expect(sentRes.status).toBe(200);
    const sent = (await sentRes.json()) as EmailDraft;
    const message = google.sent[before];
    if (!sent.applicationId || !sent.sentAt || !message) {
      throw new Error("envío incompleto");
    }
    return {
      vacancyId: vac.id,
      applicationId: sent.applicationId,
      sentAt: new Date(sent.sentAt),
      threadId: message.threadId,
    };
  }

  it("sentSince devuelve el profileId correcto y replySync registra respuestas para A y B", async () => {
    const sentA = await sendEmailAs(profileA);
    const sentB = await sendEmailAs(profileB);

    const syncRepo = createSyncRepository(iso.db);
    const since = new Date(Date.now() - 60 * MINUTE);
    const sentList = await syncRepo.sentSince(since);
    expect(sentList).toHaveLength(2);
    expect(
      sentList.map((s) => ({
        applicationId: s.applicationId,
        profileId: s.profileId,
      })),
    ).toEqual(
      expect.arrayContaining([
        { applicationId: sentA.applicationId, profileId: profileA },
        { applicationId: sentB.applicationId, profileId: profileB },
      ]),
    );

    google.inbox.push(
      {
        id: "reply-profile-a",
        threadId: sentA.threadId,
        from: "recruiter-a@acme.example",
        internalDate: sentA.sentAt.getTime() + 5 * MINUTE,
      },
      {
        id: "reply-profile-b",
        threadId: sentB.threadId,
        from: "recruiter-b@acme.example",
        internalDate: sentB.sentAt.getTime() + 5 * MINUTE,
      },
    );

    const replySync = createReplySync({
      gmail,
      repo: syncRepo,
      applications: createApplicationsRepository(iso.db),
      intervalMinutes: 15,
    });
    expect(await replySync.run()).toMatchObject({ state: "synced", recorded: 2 });

    const timelineA = (await (
      await callAs(profileA, "GET", `/applications/${sentA.applicationId}`)
    ).json()) as ApplicationTimeline;
    expect(timelineA.application.status).toBe("contacted");
    expect(timelineA.events.map((e) => e.gmailMessageId)).toContain("reply-profile-a");
    expect(timelineA.events.map((e) => e.gmailMessageId)).not.toContain("reply-profile-b");

    const timelineB = (await (
      await callAs(profileB, "GET", `/applications/${sentB.applicationId}`)
    ).json()) as ApplicationTimeline;
    expect(timelineB.application.status).toBe("contacted");
    expect(timelineB.events.map((e) => e.gmailMessageId)).toContain("reply-profile-b");
    expect(timelineB.events.map((e) => e.gmailMessageId)).not.toContain("reply-profile-a");
  });
});

describe("AC-006 (REQ-007): aislamiento de las 5 métricas en GET /api/metrics", () => {
  async function applyAs(profileId: number, company: string): Promise<Application> {
    const vac = await createVacancyAs(profileId, {
      text: `${LONG_TEXT} Empresa: ${company}`,
    });
    const res = await callAs(profileId, "POST", "/applications", {
      vacancyId: vac.id,
      appliedAt: "2026-11-01T09:00:00.000Z",
    });
    expect(res.status).toBe(201);
    return (await res.json()) as Application;
  }

  async function addEventAs(
    profileId: number,
    applicationId: string,
    type: string,
    day: number,
    extra: Record<string, unknown> = {},
  ) {
    const res = await callAs(profileId, "POST", `/applications/${applicationId}/events`, {
      type,
      source: "manual",
      occurredAt: `2026-11-${String(day).padStart(2, "0")}T10:00:00.000Z`,
      ...extra,
    });
    expect(res.status).toBe(201);
  }

  it("calcula las métricas exclusivamente para cada perfil y devuelve ceros en perfil vacío", async () => {
    // Perfil A: 3 postulaciones (ACME x2, Globex x1)
    const a1 = await applyAs(profileA, "ACME S.A.");
    await addEventAs(profileA, a1.id, "contacted", 2, { channel: "linkedin" });
    await addEventAs(profileA, a1.id, "interview", 3, { channel: "phone" });

    const a2 = await applyAs(profileA, "ACME S.A.");
    await addEventAs(profileA, a2.id, "contacted", 2, { channel: "email" });
    await addEventAs(profileA, a2.id, "rejected", 4);

    const a3 = await applyAs(profileA, "Globex");
    expect(
      (
        await callAs(profileA, "POST", `/vacancies/${a3.vacancyId}/contacts`, {
          name: "Laura",
          isProcessStart: true,
        })
      ).status,
    ).toBe(201);

    // Perfil B: 2 postulaciones (Initech x1 oferta aceptada vía whatsapp, Globex x1 solo applied)
    const b1 = await applyAs(profileB, "Initech");
    await addEventAs(profileB, b1.id, "offer", 2, { channel: "whatsapp" });
    await addEventAs(profileB, b1.id, "offer_accepted", 3);

    await applyAs(profileB, "Globex");

    const metricsA = (await (await callAs(profileA, "GET", "/metrics")).json()) as TrackingMetrics;
    expect(metricsA).toEqual({
      applications: 3,
      companiesContacted: 1,
      activeProcesses: 1,
      classified: 2,
      contactOrigin: [
        { channel: "email", count: 1 },
        { channel: "linkedin", count: 1 },
      ],
      open: 2,
      closed: 1,
    });

    const metricsB = (await (await callAs(profileB, "GET", "/metrics")).json()) as TrackingMetrics;
    expect(metricsB).toEqual({
      applications: 2,
      companiesContacted: 1,
      activeProcesses: 0,
      classified: 1,
      contactOrigin: [{ channel: "whatsapp", count: 1 }],
      open: 1,
      closed: 1,
    });

    const metricsC = (await (await callAs(profileC, "GET", "/metrics")).json()) as TrackingMetrics;
    expect(metricsC).toEqual({
      applications: 0,
      companiesContacted: 0,
      activeProcesses: 0,
      classified: 0,
      contactOrigin: [],
      open: 0,
      closed: 0,
    });
  });
});
