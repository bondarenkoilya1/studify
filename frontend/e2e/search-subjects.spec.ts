import { expect, test, type Page, type Route } from "@playwright/test";

const apiPath = (url: URL) => url.pathname.startsWith("/api/");
const subjectId = 31;
const taskId = 501;
const subject = {
  id: subjectId,
  user_id: 1,
  name: "Физика",
  note: "Учебные материалы",
  type: "university",
  scope: "science",
  exam_type: "exam",
  exam_date: "2027-01-15T00:00:00Z",
  course: 2,
  term: 1,
  thumbnail_url: null,
  lecturers: null,
  files: null,
};
const task = {
  id: taskId,
  subject_id: subjectId,
  name: "Расчёт тока",
  type: "other",
  description: "Проверить формулы",
  estimated_time: null,
  scheduled_at: null,
  deadline: null,
  scheduled_date: "2027-01-05",
  deadline_date: "2027-01-08",
  status: "ongoing",
  difficulty: "medium",
  priority: "low",
  created_at: "2026-12-01T00:00:00Z",
  updated_at: "2026-12-01T00:00:00Z",
};
const result = {
  id: task.id,
  subject_id: subjectId,
  subject_name: subject.name,
  kind: "task",
  name: task.name,
  status: "ongoing",
  deadline: null,
  deadline_date: task.deadline_date,
  exam_date: null,
};
const originalFile = {
  id: 8,
  name: "Лекция.txt",
  url: "/static/files/fixture-lecture.txt",
  size_bytes: "10",
  content_type: "text/plain",
};
const addedFile = {
  ...originalFile,
  id: 9,
  url: "/static/files/fixture-new-lecture.txt",
  name: "Новая лекция.txt",
};

function json(route: Route, data: unknown, status = 200) {
  const origin = route.request().headers().origin;
  return route.fulfill({
    status,
    headers: origin
      ? {
          "access-control-allow-origin": origin,
          "access-control-allow-credentials": "true",
        }
      : undefined,
    json: data,
  });
}

async function fixture(page: Page, empty = false) {
  const searches: URLSearchParams[] = [];
  const requests: string[] = [];
  const mutations = {
    subjectDeletes: 0,
    fileDeletes: 0,
    uploads: 0,
  };
  let subjectExists = !empty;
  let files = [originalFile];

  // Every API response, including all writes exercised below, is a fixture.
  // Requests outside the whitelist are blocked instead of reaching a server.
  await page.route(apiPath, (route) => {
    const url = new URL(route.request().url());
    const method = route.request().method();
    const path = url.pathname;
    requests.push(`${method} ${path}`);

    if (method === "GET") {
      if (path === "/api/auth/session") {
        return json(route, {
          authenticated: true,
          user: {
            id: 1,
            email: "fixture@example.test",
            avatar_url: null,
            is_email_verified: true,
            is_totp_enabled: false,
          },
        });
      }
      if (path === "/api/subjects") {
        return json(route, subjectExists ? [subject] : []);
      }
      if (path === `/api/subjects/${subjectId}`) {
        return subjectExists
          ? json(route, { ...subject, files })
          : json(route, {}, 404);
      }
      if (path === `/api/subjects/${subjectId}/tasks`) {
        return json(route, subjectExists ? [task] : []);
      }
      if (path === "/api/subjects/attachment-quota") {
        return json(route, {
          used_files: files.length,
          used_bytes: files.length * 10,
          max_files: 100,
          max_bytes: 500 * 1024 * 1024,
        });
      }
      if (path === "/api/search") {
        searches.push(url.searchParams);
        if (!subjectExists || url.searchParams.get("q") === "несуществующее") {
          return json(route, { items: [], has_more: false });
        }
        if (url.searchParams.get("q")) {
          const offset = Number(url.searchParams.get("offset") ?? 0);
          const items = offset
            ? [{ ...result, id: taskId + 25, name: "Расчёт серии 25" }]
            : Array.from({ length: 25 }, (_, index) => ({
                ...result,
                id: taskId + index,
                name: index ? `Расчёт серии ${index}` : task.name,
              }));
          return json(route, { items, has_more: offset === 0 });
        }
        return json(route, { items: [result], has_more: false });
      }
      if (/^\/api\/reminders\/(task|subject)\/\d+$/.test(path)) {
        return json(route, {
          verified: true,
          lead_minutes: null,
          event_at: null,
          send_at: null,
          outcome: null,
        });
      }
    }
    if (method === "DELETE" && path === `/api/subjects/${subjectId}`) {
      mutations.subjectDeletes++;
      subjectExists = false;
      return route.fulfill({ status: 204 });
    }
    if (method === "POST" && path === `/api/subjects/${subjectId}/file`) {
      mutations.uploads++;
      files = [...files, addedFile];
      return json(route, { file_url: addedFile.url }, 201);
    }
    if (
      method === "DELETE" &&
      path.startsWith(`/api/subjects/${subjectId}/files/`)
    ) {
      mutations.fileDeletes++;
      const fileId = Number(path.split("/").at(-1));
      files = files.filter(({ id }) => id !== fileId);
      return route.fulfill({ status: 204 });
    }
    return route.abort();
  });

  return { searches, requests, mutations };
}

async function expectNoOverflow(page: Page) {
  const size = await page.evaluate(() => ({
    width: document.documentElement.scrollWidth,
    viewport: document.documentElement.clientWidth,
  }));
  expect(size.width).toBeLessThanOrEqual(size.viewport);
}

test("mobile search prioritizes matches and preserves applied filters across navigation", async ({
  page,
}, testInfo) => {
  const f = await fixture(page);
  await page.setViewportSize({ width: 320, height: 844 });
  await page.goto("/search");

  const toggle = page.getByRole("button", { name: /^Фильтры/ });
  const resultRegion = page.getByRole("region", { name: "Результаты поиска" });
  const search = page.getByLabel("Название или описание");
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  await expect(page.getByLabel("Статус задачи", { exact: true })).toBeHidden();
  await expect(resultRegion.getByRole("link").first()).toBeInViewport();
  await expectNoOverflow(page);
  await page.screenshot({
    path: testInfo.outputPath("mobile-search.png"),
    fullPage: true,
    animations: "disabled",
  });

  await search.fill("РАСЧЁТ");
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-expanded", "true");
  await page.getByLabel("Искать в").selectOption("task");
  await page
    .getByLabel("Предмет", { exact: true })
    .selectOption(String(subjectId));
  await page
    .getByLabel("Статус задачи", { exact: true })
    .selectOption("ongoing");
  await page.getByLabel("Срок сдачи", { exact: true }).selectOption("week");
  await page.getByLabel("Сортировка", { exact: true }).selectOption("due");
  await page.getByRole("button", { name: "Применить фильтры" }).press("Enter");
  await expect(toggle).toBeFocused();

  await expect(resultRegion.getByRole("link")).toHaveCount(25);
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  await expect(toggle).toContainText("5");
  await expect(
    page.getByRole("list", { name: "Применённые фильтры" }).getByRole("button"),
  ).toHaveCount(5);
  await expectNoOverflow(page);
  const appliedUrl = page.url();
  expect(Object.fromEntries(new URL(appliedUrl).searchParams)).toMatchObject({
    q: "РАСЧЁТ",
    kind: "task",
    subject: String(subjectId),
    status: "ongoing",
    due: "week",
    sort: "due",
  });
  expect(Object.fromEntries(f.searches.at(-1)!)).toMatchObject({
    q: "РАСЧЁТ",
    subject_id: String(subjectId),
    status: "ongoing",
    due: "week",
    sort: "due",
    offset: "0",
  });
  await resultRegion.getByRole("button", { name: "Дальше" }).click();
  await expect(page).toHaveURL((url) => url.searchParams.get("page") === "2");
  await expect(resultRegion.getByRole("link")).toHaveCount(1);

  await page.reload();
  await toggle.click();
  await expect(page.getByLabel("Статус задачи", { exact: true })).toHaveValue(
    "ongoing",
  );
  await expect(page.getByLabel("Сортировка", { exact: true })).toHaveValue(
    "due",
  );
  await page.goBack();
  await expect(page).toHaveURL(appliedUrl);
  await expect(resultRegion.getByRole("link")).toHaveCount(25);

  await page
    .getByRole("button", { name: "Убрать фильтр: Статус: В процессе" })
    .click();
  await expect(page).toHaveURL((url) => !url.searchParams.has("status"));
  expect(Object.fromEntries(new URL(page.url()).searchParams)).toMatchObject({
    q: "РАСЧЁТ",
    subject: String(subjectId),
    due: "week",
    sort: "due",
  });
  await expect(toggle).toContainText("4");
  const reset = page.getByRole("button", { name: "Сбросить", exact: true });
  await expect(reset).toBeFocused();
  await page
    .getByRole("button", { name: "Убрать фильтр: Задачи", exact: true })
    .click();
  await expect(page).toHaveURL((url) => url.searchParams.get("kind") === "all");
  expect(new URL(page.url()).searchParams.get("subject")).toBe(
    String(subjectId),
  );
  await expect(toggle).toContainText("3");
  await reset.click();
  await expect(page).toHaveURL((url) => !url.search);
  await expect(search).toHaveValue("");
  await expectNoOverflow(page);
});

test("differentiates empty account from a search with no match", async ({
  page,
}) => {
  await fixture(page, true);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/search");
  await expect(
    page.getByText("У вас пока нет учебных предметов."),
  ).toBeVisible();
  await expect(
    page.getByRole("link", { name: "Перейти к предметам" }),
  ).toBeVisible();

  await page.unroute(apiPath);
  await fixture(page);
  await page.goto("/search?q=несуществующее");
  await expect(
    page.getByText("Ничего не найдено.", { exact: false }),
  ).toBeVisible();
  await expect(page.getByText("У вас пока нет учебных предметов.")).toHaveCount(
    0,
  );
});

test("desktop search keeps filters visible", async ({ page }) => {
  await fixture(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/search");
  await expect(page.getByRole("button", { name: /^Фильтры/ })).toBeHidden();
  await expect(page.getByLabel("Статус задачи", { exact: true })).toBeVisible();
  await expectNoOverflow(page);
});

test("subject-card action menu requires confirmation and restores focus on cancel", async ({
  page,
}, testInfo) => {
  const f = await fixture(page);
  await page.setViewportSize({ width: 320, height: 844 });
  await page.goto("/subjects");

  const trigger = page.getByRole("button", {
    name: "Действия предмета «Физика»",
  });
  await expect(trigger).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Удалить предмет" }),
  ).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Физика" })).toBeVisible();
  // The list response has no task totals; do not make one query per subject.
  expect(f.requests.some((request) => request.endsWith("/tasks"))).toBe(false);
  await expectNoOverflow(page);
  await page.screenshot({
    path: testInfo.outputPath("subject-card.png"),
    fullPage: true,
    animations: "disabled",
  });

  await trigger.focus();
  await trigger.press("Enter");
  const remove = page.getByRole("menuitem", { name: "Удалить предмет" });
  await expect(remove).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(trigger).toBeFocused();
  await expect(remove).toBeHidden();

  await trigger.press("Enter");
  await remove.click();
  const confirm = page.getByRole("dialog", { name: "Удалить предмет?" });
  await expect(confirm).toContainText("Физика");
  expect(f.mutations.subjectDeletes).toBe(0);
  await confirm.getByRole("button", { name: "Отмена" }).click();
  await expect(trigger).toBeFocused();
  await expect(page.getByRole("heading", { name: "Физика" })).toBeVisible();
  expect(f.mutations.subjectDeletes).toBe(0);

  await trigger.press("Enter");
  await remove.click();
  await confirm.getByRole("button", { name: "Удалить", exact: true }).click();
  await expect(
    page.getByText("Предметов пока нет", { exact: true }),
  ).toBeVisible();
  expect(f.mutations.subjectDeletes).toBe(1);
});

test("mobile material tabs, task deep links and attachment actions work without duplicate panels", async ({
  page,
}, testInfo) => {
  const f = await fixture(page);
  await page.setViewportSize({ width: 320, height: 844 });
  await page.goto(`/subjects/${subjectId}?task=${taskId}`);

  const tabs = page.getByRole("tablist", { name: "Разделы предмета" });
  const taskTab = tabs.getByRole("tab", { name: /^Задачи/ });
  const materialTab = tabs.getByRole("tab", { name: /^Материалы/ });
  const card = page.getByRole("article", { name: task.name, exact: true });
  const materials = page.getByRole("complementary", {
    name: "Материалы курса",
  });
  await expect(taskTab).toHaveAttribute("aria-selected", "true");
  await expect(taskTab).toHaveText(/Задачи\s*1/);
  await expect(card).toBeFocused();
  await expect(materials).toBeHidden();

  await taskTab.focus();
  await taskTab.press("ArrowRight");
  await expect(materialTab).toBeFocused();
  await expect(materialTab).toHaveAttribute("aria-selected", "true");
  await expect(page).toHaveURL(
    (url) => url.searchParams.get("view") === "materials",
  );
  expect(new URL(page.url()).searchParams.has("task")).toBe(false);
  await expect(card).toBeHidden();
  await expect(materials).toBeVisible();
  await expect(
    materials.getByRole("button", { name: "Добавить файл" }),
  ).toBeInViewport();
  await expectNoOverflow(page);
  await page.screenshot({
    path: testInfo.outputPath("mobile-materials.png"),
    fullPage: true,
    animations: "disabled",
  });

  await page.reload();
  await expect(materialTab).toHaveAttribute("aria-selected", "true");
  await expect(
    materials.getByRole("link", { name: /Лекция.txt/ }),
  ).toBeVisible();
  await materials.locator('input[type="file"]').setInputFiles({
    name: addedFile.name,
    mimeType: "text/plain",
    buffer: Buffer.from("synthetic"),
  });
  await expect(
    materials.getByRole("link", { name: /Новая лекция.txt/ }),
  ).toBeVisible();
  await expect(materialTab).toHaveText(/Материалы\s*2/);
  expect(f.mutations.uploads).toBe(1);

  const remove = materials.getByRole("button", {
    name: "Удалить файл «Новая лекция.txt»",
  });
  await remove.click();
  const confirm = page.getByRole("dialog", { name: "Удалить файл?" });
  expect(f.mutations.fileDeletes).toBe(0);
  await confirm.getByRole("button", { name: "Отмена" }).click();
  await expect(remove).toBeVisible();
  await remove.click();
  await confirm.getByRole("button", { name: "Удалить", exact: true }).click();
  await expect(remove).toHaveCount(0);
  await expect(materialTab).toHaveText(/Материалы\s*1/);
  expect(f.mutations.fileDeletes).toBe(1);

  await page.setViewportSize({ width: 1440, height: 900 });
  await expect(tabs).toBeHidden();
  await expect(card).toBeVisible();
  await expect(materials).toBeVisible();
  await expect(materials).toHaveCount(1);
  await expectNoOverflow(page);

  await page.setViewportSize({ width: 320, height: 844 });
  await expect(materialTab).toHaveAttribute("aria-selected", "true");
  await page.goBack();
  await expect(page).toHaveURL(
    (url) => url.searchParams.get("task") === String(taskId),
  );
  await expect(taskTab).toHaveAttribute("aria-selected", "true");
  await expect(card).toBeFocused();
  await page.goto(`/subjects/${subjectId}?event=true&view=materials`);
  await expect(taskTab).toHaveAttribute("aria-selected", "true");
  await expect(
    page.getByRole("region", { name: "Событие предмета" }),
  ).toBeFocused();
});
