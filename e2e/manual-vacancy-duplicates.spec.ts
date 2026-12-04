import type { Profile } from "@apply/shared";
import { expect, test } from "@playwright/test";

const API = `http://localhost:${process.env.E2E_API_PORT ?? 3101}/api`;

test("AC-006..AC-008 (#111): alta manual sin IA, aviso consultivo y 409 por URL duplicada, edición y detalle de salary/modality/sourceUrl", async ({
  page,
  request,
}) => {
  // Perfil dedicado para aislar el flujo integral MVP
  const profileRes = await request.post(`${API}/profiles`, {
    data: { name: `Manual MVP ${Date.now()}` },
  });
  expect(profileRes.status()).toBe(201);
  const profile = (await profileRes.json()) as Profile;

  await page.goto("/vacancies");
  const profileSelect = page.locator('[data-id="profile-switcher__select"]');
  await profileSelect.selectOption(profile.id);
  await expect(profileSelect).toHaveValue(profile.id);

  const jobId = String(Date.now()).slice(-7);
  const searchUrl = `https://www.linkedin.com/jobs/search/?currentJobId=${jobId}&trk=e2e`;
  const canonicalUrl = `https://www.linkedin.com/jobs/view/${jobId}/`;

  // 1. Alta manual sin IA con salario, modalidad y URL normalizada
  await page.getByRole("link", { name: "Nueva vacante" }).first().click();
  await expect(page).toHaveURL(/\/vacancies\/new$/);
  await page.getByRole("tab", { name: "Registro manual" }).click();
  await page.getByLabel("Título *").fill("Staff Platform Engineer");
  await page.getByLabel("Empresa").fill("Rappi E2E");
  await page.getByLabel("Ubicación").fill("Bogotá");
  await page.getByLabel("Seniority").fill("Staff");
  await page.getByLabel("Salario").fill("USD 7k - 8k");
  await page.getByLabel("Modalidad").selectOption("hybrid");
  await page.getByLabel("URL original").fill(searchUrl);
  await page.getByLabel("Resumen").fill("Construir plataforma multi-región.");
  await page.getByRole("button", { name: "Guardar vacante" }).click();

  await expect(page.getByText("Vacante registrada: Staff Platform Engineer")).toBeVisible();
  await expect(page).toHaveURL(/\/vacancies\/[^/]+$/);
  const firstVacancyUrl = page.url();

  // 2. Verificar detalle: salary, modality, URL normalizada y enlace a la empresa
  const meta = page.locator('[data-id="vacancy-meta"]');
  await expect(meta.getByText("USD 7k - 8k")).toBeVisible();
  await expect(meta.getByText("Híbrido")).toBeVisible();
  await expect(meta.getByRole("link", { name: /Ver en Linkedin/ })).toHaveAttribute(
    "href",
    canonicalUrl,
  );
  await expect(meta.locator('[data-id="vacancy-meta__company-link"]')).toHaveText("Rappi E2E");

  // 3. Intentar crear duplicado manual con la misma URL -> aviso consultivo no bloqueante + rechazo 409 con enlace
  await page.goto("/vacancies/new");
  await page.getByRole("tab", { name: "Registro manual" }).click();
  await page.getByLabel("Título *").fill("Otra Staff");
  await page.getByLabel("URL original").fill(canonicalUrl);
  await expect(page.locator('[data-id="vacancy-create__duplicate-advisory"]')).toBeVisible();

  await page.getByRole("button", { name: "Guardar vacante" }).click();
  const conflictAlert = page.locator('[data-id="vacancy-create__conflict"]');
  await expect(conflictAlert).toBeVisible();
  await conflictAlert.getByRole("link", { name: /Abrir vacante existente/ }).click();
  await expect(page).toHaveURL(firstVacancyUrl);

  // 4. Editar salary, modality y sourceUrl y confirmar en detalle
  await page.getByRole("link", { name: "Editar" }).click();
  await expect(page).toHaveURL(/\/edit$/);
  await page.getByLabel("Salario").fill("USD 8.5k");
  await page.getByLabel("Modalidad").selectOption("remote");
  await page.getByLabel("URL original").fill("https://careers.rappi.example/jobs/99");
  await page.getByRole("button", { name: "Guardar cambios" }).click();

  await expect(page).toHaveURL(firstVacancyUrl);
  await expect(meta.getByText("USD 8.5k")).toBeVisible();
  await expect(meta.getByText("Remoto")).toBeVisible();
  await expect(meta.getByRole("link", { name: /Ver en / })).toHaveAttribute(
    "href",
    "https://careers.rappi.example/jobs/99",
  );
});
