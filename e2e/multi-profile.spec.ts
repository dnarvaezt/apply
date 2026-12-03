import type { TrackingMetrics, Vacancy } from "@apply/shared";
import { expect, type Page, test } from "@playwright/test";

const API = `http://localhost:${process.env.E2E_API_PORT ?? 3101}/api`;

const VACANCY_TEXT =
  "Buscamos ingeniera backend senior con TypeScript y PostgreSQL para diseñar servicios, revisar código y operar APIs en producción. Trabajo remoto.";

const metricValue = (page: Page, label: string) =>
  page
    .locator('[data-id="metrics-view__metric"]')
    .filter({ has: page.getByText(label, { exact: true }) })
    .locator('[data-id="metrics-view__value"]');

test("AC-005 (#101): crear segundo perfil, aislar Mi perfil/Vacantes/Métricas, redirigir desde detalle y persistir tras recarga", async ({
  page,
  request,
}) => {
  // 1. Abrir la app y comprobar el selector en app-shell__topbar
  await page.goto("/");
  await expect(page).toHaveURL(/\/vacancies$/);

  const topbar = page.locator('[data-id="app-shell__topbar"]');
  const switcher = topbar.locator('[data-id="profile-switcher"]');
  const select = switcher.locator('[data-id="profile-switcher__select"]');
  await expect(switcher).toBeVisible();
  await expect(select).toBeVisible();

  const defaultProfileId = await select.inputValue();
  expect(defaultProfileId).toBeTruthy();

  // Contar métricas actuales del perfil por defecto antes de operar en el segundo perfil
  const defaultMetricsBefore = (await (
    await request.get(`${API}/metrics`, { headers: { "X-Profile-Id": defaultProfileId } })
  ).json()) as TrackingMetrics;

  // Comprobar ausencia de desbordamiento horizontal en topbar (escritorio y móvil)
  const hasHorizontalOverflow = async () =>
    topbar.evaluate((el) => el.scrollWidth > el.clientWidth + 1);
  expect(await hasHorizontalOverflow()).toBe(false);

  // 2. Crear segundo perfil desde el diálogo de ProfileSwitcher (validando nombre vacío primero)
  await switcher.locator('[data-id="profile-switcher__new"]').click();
  const dialog = page.locator('[data-id="profile-switcher__dialog"]');
  await expect(dialog).toBeVisible();

  await dialog.getByRole("button", { name: "Crear perfil" }).click();
  await expect(dialog.locator('[data-id="profile-switcher__error"]')).toBeVisible();

  await dialog.getByLabel("Nombre del perfil").fill("Perfil E2E 2");
  await dialog.getByRole("button", { name: "Crear perfil" }).click();
  await expect(dialog).toBeHidden();

  const secondProfileId = await select.inputValue();
  expect(secondProfileId).not.toBe(defaultProfileId);

  // Verificar persistencia únicamente en cookie apply_profile_id (sin localStorage ni ?profileId=)
  const cookies = await page.context().cookies();
  expect(cookies.find((c) => c.name === "apply_profile_id")?.value).toBe(secondProfileId);
  expect(await page.evaluate(() => window.localStorage.length)).toBe(0);
  expect(page.url()).not.toContain("profileId=");

  // 3. Aislamiento en /profile y redirección desde /profile/<archivo> -> /profile
  await page
    .getByRole("navigation", { name: "Secciones" })
    .getByRole("link", { name: /Mi perfil/ })
    .click();
  await expect(page).toHaveURL(/\/profile/);

  await page.getByPlaceholder("60-nuevo.md").fill("99-solo-perfil-2.md");
  await page.getByRole("button", { name: "Crear archivo" }).click();
  await expect(page).toHaveURL(/\/profile\/99-solo-perfil-2\.md$/);

  const editor = page.locator("textarea:not([placeholder])");
  await editor.fill("# Exclusivo Perfil 2\n\nContenido aislado.");
  await page.getByRole("button", { name: "Guardar" }).click();
  await expect(page.getByText("Guardado")).toBeVisible();

  // Cambiar a perfil 1 desde /profile/99-solo-perfil-2.md -> debe redirigir a /profile
  await select.selectOption(defaultProfileId);
  await expect(page).toHaveURL(/\/profile$/);
  await expect(page.getByRole("button", { name: "99-solo-perfil-2.md", exact: true })).toHaveCount(
    0,
  );

  // Volver a perfil 2: el archivo aislado sí existe aquí
  await select.selectOption(secondProfileId);
  await expect(
    page.getByRole("button", { name: "99-solo-perfil-2.md", exact: true }),
  ).toBeVisible();

  // 4. Aislamiento en /vacancies y redirección desde /vacancies/<id> -> /vacancies
  await page
    .getByRole("navigation", { name: "Secciones" })
    .getByRole("link", { name: /Vacantes/ })
    .click();
  await expect(page).toHaveURL(/\/vacancies$/);
  await expect(page.getByText("Aún no hay vacantes")).toBeVisible();

  await page.getByRole("link", { name: "Nueva vacante" }).first().click();
  await page
    .getByPlaceholder("Pega aquí la descripción completa de la vacante…")
    .fill(VACANCY_TEXT);
  await page.getByRole("button", { name: "Analizar vacante" }).click();
  await expect(page).toHaveURL(/\/vacancies\/[^/]+$/);
  await expect(page.getByRole("heading", { name: "Ingeniera Backend E2E" })).toBeVisible();

  const secondProfileVacancies = (await (
    await request.get(`${API}/vacancies`, { headers: { "X-Profile-Id": secondProfileId } })
  ).json()) as Vacancy[];
  expect(secondProfileVacancies).toHaveLength(1);
  const createdVacancyId = secondProfileVacancies[0].id;

  // Cambiar a perfil 1 desde /vacancies/<id> -> debe redirigir a /vacancies
  await select.selectOption(defaultProfileId);
  await expect(page).toHaveURL(/\/vacancies$/);

  const defaultProfileVacancies = (await (
    await request.get(`${API}/vacancies`, { headers: { "X-Profile-Id": defaultProfileId } })
  ).json()) as Vacancy[];
  expect(defaultProfileVacancies.some((v) => v.id === createdVacancyId)).toBe(false);

  // 5. Métricas independientes en /metrics
  const appRes = await request.post(`${API}/applications`, {
    headers: { "X-Profile-Id": secondProfileId },
    data: { vacancyId: createdVacancyId },
  });
  expect(appRes.status()).toBe(201);

  await page
    .getByRole("navigation", { name: "Secciones" })
    .getByRole("link", { name: /Métricas/ })
    .click();
  await expect(page).toHaveURL(/\/metrics$/);
  await expect(metricValue(page, "Postulaciones")).toHaveText(
    String(defaultMetricsBefore.applications),
  );

  await select.selectOption(secondProfileId);
  await expect(metricValue(page, "Postulaciones")).toHaveText("1");

  // 6. Persistencia del perfil elegido tras page.reload() y verificación móvil
  await page.reload();
  await expect(select).toHaveValue(secondProfileId);
  await expect(metricValue(page, "Postulaciones")).toHaveText("1");

  await page.setViewportSize({ width: 375, height: 812 });
  await expect(switcher).toBeVisible();
  expect(await hasHorizontalOverflow()).toBe(false);
});
