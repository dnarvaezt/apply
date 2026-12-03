import type { Profile, TrackingMetrics, Vacancy } from "@apply/shared";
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

test("AC-008 & AC-009 (#108): administrar perfiles en /profiles (resúmenes, renombrar, predeterminado y eliminar perfil activo)", async ({
  page,
  request,
}) => {
  await page.goto("/");
  await expect(page).toHaveURL(/\/vacancies$/);

  const topbar = page.locator('[data-id="app-shell__topbar"]');
  const switcher = topbar.locator('[data-id="profile-switcher"]');
  const select = switcher.locator('[data-id="profile-switcher__select"]');

  // Crear un perfil temporal exclusivo para esta prueba con una vacante
  const createRes = await request.post(`${API}/profiles`, {
    data: { name: "Perfil Gestión E2E" },
  });
  expect(createRes.status()).toBe(201);
  const created = (await createRes.json()) as Profile;

  const vacRes = await request.post(`${API}/vacancies`, {
    headers: { "X-Profile-Id": created.id },
    data: { text: VACANCY_TEXT },
  });
  expect(vacRes.ok()).toBe(true);

  // Recargar para ver el perfil nuevo, seleccionarlo como activo y navegar a /profiles desde el switcher
  await page.reload();
  await select.selectOption(created.id);
  await switcher.locator('[data-id="profile-switcher__manage"]').click();
  await expect(page).toHaveURL(/\/profiles$/);

  const targetCard = page
    .locator('[data-id="profiles-page__card"]')
    .filter({ hasText: "Perfil Gestión E2E" });
  await expect(targetCard).toBeVisible();
  await expect(targetCard.locator('[data-id="profiles-page__stat-vacancies"]')).toContainText("1");
  await expect(targetCard.locator('[data-id="profiles-page__active-badge"]')).toBeVisible();

  // Renombrar el perfil desde el diálogo (validando nombre vacío primero)
  await targetCard.locator('[data-id="profiles-page__rename"]').click();
  const renameDialog = page.locator('[data-id="rename-profile-dialog"]');
  await expect(renameDialog).toBeVisible();
  await renameDialog.getByLabel("Nombre del perfil").fill("   ");
  await renameDialog.getByRole("button", { name: "Guardar" }).click();
  await expect(renameDialog.locator('[data-id="rename-profile-dialog__error"]')).toBeVisible();

  await renameDialog.getByLabel("Nombre del perfil").fill("Perfil Renombrado E2E");
  await renameDialog.getByRole("button", { name: "Guardar" }).click();
  await expect(renameDialog).toBeHidden();

  const renamedCard = page
    .locator('[data-id="profiles-page__card"]')
    .filter({ hasText: "Perfil Renombrado E2E" });
  await expect(renamedCard).toBeVisible();

  // Promover a predeterminado
  await renamedCard.locator('[data-id="profiles-page__promote"]').click();
  await expect(renamedCard.locator('[data-id="profiles-page__default-badge"]')).toBeVisible();

  // Eliminar el perfil activo (y predeterminado) mediante ConfirmDialog
  await renamedCard.locator('[data-id="profiles-page__delete"]').click();
  const confirmDialog = page.locator('[data-id="confirm-dialog"]');
  await expect(confirmDialog).toBeVisible();
  await expect(confirmDialog).toContainText("Perfil Renombrado E2E");
  await confirmDialog.getByRole("button", { name: "Eliminar perfil" }).click();
  await expect(confirmDialog).toBeHidden();

  // El perfil borrado desaparece y el fallback queda activo en cookie y selector, sin localStorage ni ?profileId=
  await expect(renamedCard).toHaveCount(0);
  const activeAfterDelete = await select.inputValue();
  expect(activeAfterDelete).not.toBe(created.id);
  const cookies = await page.context().cookies();
  expect(cookies.find((c) => c.name === "apply_profile_id")?.value).toBe(activeAfterDelete);
  expect(await page.evaluate(() => window.localStorage.length)).toBe(0);
  expect(page.url()).not.toContain("profileId=");

  // Confirmar que el API ya no lista el perfil borrado y que sigue existiendo exactamente 1 predeterminado
  const remainingProfiles = (await (await request.get(`${API}/profiles`)).json()) as Profile[];
  expect(remainingProfiles.some((p) => p.id === created.id)).toBe(false);
  expect(remainingProfiles.filter((p) => p.isDefault)).toHaveLength(1);
});
