import type { Profile, Vacancy } from "@apply/shared";
import { expect, test } from "@playwright/test";
import { confirmInDialog } from "./support/vacancy-ui.ts";

const API = `http://localhost:${process.env.E2E_API_PORT ?? 3101}/api`;

const VACANCY_TEXT =
  "Buscamos ingeniera backend senior con TypeScript y PostgreSQL para diseñar servicios, revisar código y operar APIs en producción. Trabajo remoto.";

test("AC-005..AC-008 (#110): gestión de empresas, conflictos 409, redirección de perfil y archivado/ordenamiento de vacantes", async ({
  page,
  request,
}) => {
  // Crear un perfil limpio dedicado para esta prueba E2E
  const createdProfileRes = await request.post(`${API}/profiles`, {
    data: { name: `Empresas E2E ${Date.now()}` },
  });
  expect(createdProfileRes.status()).toBe(201);
  const testProfile = (await createdProfileRes.json()) as Profile;

  // Abrir /vacancies y seleccionar el perfil recién creado
  await page.goto("/vacancies");
  const profileSelect = page.locator('[data-id="profile-switcher__select"]');
  await expect(profileSelect).toBeVisible();
  await profileSelect.selectOption(testProfile.id);
  await expect(profileSelect).toHaveValue(testProfile.id);

  // 1. Navegar a Empresas desde la barra lateral (AC-005)
  await page.getByRole("link", { name: "Empresas" }).click();
  await expect(page).toHaveURL(/\/companies$/);
  await expect(page.getByRole("heading", { name: "Empresas" })).toBeVisible();

  // 2. Crear una empresa nueva (AC-006)
  await page.getByRole("button", { name: "Nueva empresa" }).click();
  await page.getByLabel("Nombre *").fill("Nubank E2E");
  await page.getByLabel("Sector").fill("Fintech");
  await page.getByLabel("Ubicación").fill("Bogotá");
  await page.getByRole("button", { name: "Crear empresa" }).click();
  await expect(page).toHaveURL(/\/companies\/[^/]+$/);
  await expect(page.getByRole("heading", { name: "Nubank E2E" })).toBeVisible();
  const companyUrl = page.url();

  // 3. Editar datos y archivar con confirmación (AC-006)
  await page.getByLabel("Sector").fill("Banca Digital");
  await page.getByRole("button", { name: "Guardar cambios" }).click();
  await expect(page.getByText("Cambios guardados")).toBeVisible();

  await page.getByRole("button", { name: "Archivar" }).click();
  await confirmInDialog(page, "Archivar empresa");
  await expect(page.getByText("Empresa archivada")).toBeVisible();
  await expect(page.getByText("Archivada", { exact: true })).toBeVisible();

  // 4. Cambiar de perfil desde /companies/:id debe redirigir a /companies (AC-005)
  const allProfiles = (await (await request.get(`${API}/profiles`)).json()) as Profile[];
  const defaultProfile = allProfiles.find((p) => p.isDefault);
  if (!defaultProfile) throw new Error("Falta perfil por defecto");
  await profileSelect.selectOption(defaultProfile.id);
  await expect(page).toHaveURL(/\/companies$/);

  // Volver al perfil de prueba
  await profileSelect.selectOption(testProfile.id);
  await expect(page).toHaveURL(/\/companies$/);

  // 5. Filtrar por Archivadas y buscar (AC-006)
  await page.getByLabel("Mostrar").selectOption("archived");
  await expect(page.getByText("Nubank E2E", { exact: true })).toBeVisible();

  // 6. Intentar crear duplicado archivado -> 409 -> Restaurar empresa (AC-006)
  await page.getByRole("button", { name: "Nueva empresa" }).click();
  await page.getByLabel("Nombre *").fill("nubank e2e");
  await page.getByRole("button", { name: "Crear empresa" }).click();
  await expect(
    page.getByText("Ya existe una empresa archivada con ese nombre en este perfil"),
  ).toBeVisible();
  await page.getByRole("button", { name: "Restaurar empresa" }).click();
  await expect(page).toHaveURL(companyUrl);
  await expect(page.getByRole("heading", { name: "Nubank E2E" })).toBeVisible();
  await expect(page.getByText("Archivada", { exact: true })).toHaveCount(0);

  // 7. Crear una vacante en el perfil de prueba y verificar enlace en VacancyMeta (AC-007)
  const vacancyRes = await request.post(`${API}/vacancies`, {
    headers: { "X-Profile-Id": testProfile.id },
    data: { text: VACANCY_TEXT, url: `https://example.com/jobs/${Date.now()}` },
  });
  expect(vacancyRes.status()).toBe(200);
  const createdVacancy = (await vacancyRes.json()) as Vacancy;
  expect(createdVacancy.companyId).toBeTruthy();

  await page.goto(`/vacancies/${createdVacancy.id}`);
  const companyLink = page.locator('[data-id="vacancy-meta__company-link"]');
  await expect(companyLink).toBeVisible();
  await expect(companyLink).toHaveAttribute("href", `/companies/${createdVacancy.companyId}`);

  // 8. Archivar vacante preservando botón exacto Eliminar y luego restaurarla (AC-008)
  await expect(page.getByRole("button", { name: "Eliminar", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Archivar", exact: true }).click();
  await confirmInDialog(page, "Archivar vacante");
  await expect(page.getByText("Vacante archivada")).toBeVisible();
  await expect(page.getByText("Archivada", { exact: true })).toBeVisible();

  // Verificar filtros Activas / Archivadas / Todas y ordenamiento en /vacancies (AC-008)
  await page.goto("/vacancies");
  await expect(page.getByText("Aún no hay vacantes")).toBeVisible();
  await page.getByLabel("Mostrar").selectOption("archived");
  await expect(page.getByText(createdVacancy.title)).toBeVisible();
  await page.getByLabel("Orden").selectOption("company");
  await expect(page.getByText(createdVacancy.title)).toBeVisible();

  // Abrir desde el listado y restaurar
  await page.getByText(createdVacancy.title).click();
  await expect(page).toHaveURL(new RegExp(`/vacancies/${createdVacancy.id}$`));
  await page.getByRole("button", { name: "Restaurar", exact: true }).click();
  await expect(page.getByText("Vacante restaurada")).toBeVisible();
  await expect(page.getByRole("button", { name: "Archivar", exact: true })).toBeVisible();

  // Verificar desde /companies/[id] que aparece la vacante asociada (AC-006)
  await page.locator('[data-id="vacancy-meta__company-link"]').click();
  await expect(page).toHaveURL(new RegExp(`/companies/${createdVacancy.companyId}$`));
  await expect(page.getByText(createdVacancy.title)).toBeVisible();
});
