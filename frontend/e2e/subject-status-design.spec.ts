import { expect, test, type Page } from "@playwright/test";

const now = "2026-12-28T12:00:00Z";
const subject = {
  id: 1,
  user_id: 1,
  name: "Базы данных",
  note: "Семестровый курс",
  type: "university",
  scope: "technology",
  exam_type: "exam",
  exam_date: "2027-01-05",
  course: 2,
  term: 1,
  thumbnail_url: null,
  lecturers: null,
  files: null,
};
const personal = {
  ...subject,
  id: 2,
  name: "Английский",
  type: "personal",
  scope: "humanities",
  exam_date: null,
};
const task = (
  id: number,
  name: string,
  patch: Record<string, unknown> = {},
) => ({
  id,
  subject_id: 1,
  name,
  type: "project",
  description: "",
  estimated_time: 30,
  scheduled_at: null,
  deadline: null,
  scheduled_date: null,
  deadline_date: null,
  status: "not_completed",
  difficulty: "medium",
  priority: "low",
  created_at: `2026-12-0${id}T12:00:00Z`,
  updated_at: now,
  ...patch,
});
const tasks = [
  task(1, "Срок прошёл", { deadline_date: "2026-12-27", status: "ongoing" }),
  task(2, "Сегодня сдаём", { deadline_date: "2026-12-28" }),
  task(3, "Завтра работаем", {
    scheduled_date: "2026-12-29",
    deadline_date: "2026-12-31",
    priority: "high",
  }),
  task(4, "Без плана"),
  task(5, "Готовый проект", {
    status: "completed",
    deadline_date: "2026-12-25",
  }),
  task(6, "Пропущенный план", { scheduled_date: "2026-12-27" }),
];
async function fixture(page: Page) {
  await page.clock.setFixedTime(new Date(now));
  await page.route((url) => url.pathname.startsWith("/api/"), (route) => {
    const url = new URL(route.request().url()),
      path = url.pathname;
    const origin = route.request().headers().origin;
    const headers = origin
      ? {
          "access-control-allow-origin": origin,
          "access-control-allow-credentials": "true",
        }
      : undefined;
    if (route.request().method() !== "GET") return route.abort();
    let data: unknown;
    if (path === "/api/auth/session")
      data = {
        authenticated: true,
        user: {
          id: 1,
          email: "fixture@example.test",
          avatar_url: null,
          is_email_verified: true,
          is_totp_enabled: false,
        },
      };
    else if (path === "/api/subjects") data = [personal, subject];
    else if (path === "/api/subjects/1") data = subject;
    else if (path === "/api/subjects/1/tasks") data = tasks;
    else if (path === "/api/subjects/attachment-quota")
      data = {
        used_files: 0,
        used_bytes: 0,
        max_files: 100,
        max_bytes: 1000000,
      };
    else if (path.startsWith("/api/reminders/"))
      data = {
        verified: true,
        lead_minutes: null,
        event_at: null,
        send_at: null,
        outcome: null,
      };
    else if (path === "/api/calendar")
      data = {
        subjects: [subject],
        tasks: tasks.filter((t) => t.status !== "completed"),
      };
    else return route.abort();
    return route.fulfill({ status: 200, headers, json: data });
  });
}
async function noOverflow(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
    await page.evaluate(() => document.documentElement.clientWidth),
  );
}
for (const width of [320, 390, 1440])
  test(`subject status, sorting and colors at ${width}px`, async ({
    page,
  }, testInfo) => {
    await fixture(page);
    await page.setViewportSize({ width, height: 900 });
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.goto("/subjects");
    await expect(
      page.getByRole("region", { name: "Университетские предметы" }),
    ).toBeVisible();
    await expect(
      page.getByRole("region", { name: "Личные предметы" }),
    ).toBeVisible();
    await noOverflow(page);
    await page.getByRole("link", { name: /Базы данных/ }).click();
    const active = page.getByRole("region", {
      name: "Активные задачи",
      exact: true,
    });
    const completed = page.getByRole("region", {
      name: "Выполненные задачи",
      exact: true,
    });
    const cards = active.getByRole("heading", { level: 3 });
    await expect(cards).toHaveText([
      "Срок прошёл",
      "Пропущенный план",
      "Сегодня сдаём",
      "Завтра работаем",
      "Без плана",
    ]);
    await expect(completed.getByRole("article")).toHaveCount(1);
    await expect(
      page.getByRole("progressbar", { name: "Прогресс предмета" }),
    ).toHaveAttribute("aria-valuenow", "17");
    const tones = await page
      .getByRole("article")
      .evaluateAll((items) =>
        items.map(
          (item) =>
            getComputedStyle(item.querySelector("[data-timing-label]")!).color,
        ),
      );
    expect(new Set(tones).size).toBeGreaterThanOrEqual(5);
    const surfaces = await active
      .getByRole("article")
      .evaluateAll((items) =>
        items.map((item) => getComputedStyle(item).backgroundColor),
      );
    expect(new Set(surfaces).size).toBe(1);
    await expect(
      page.getByRole("article", { name: "Готовый проект" }),
    ).toHaveAttribute("data-task-timing", "completed");
    await expect(
      page.getByRole("article", { name: "Сегодня сдаём" }),
    ).toContainText("Сегодня");
    await expect(
      page.getByRole("article", { name: "Срок прошёл" }),
    ).toContainText("Просрочено");
    await expect(
      page.getByRole("article", { name: "Без плана" }),
    ).toContainText("Без даты");
    await noOverflow(page);
    await page.screenshot({
      path: testInfo.outputPath("subject-status.png"),
      fullPage: true,
      animations: "disabled",
    });
    const sort = page.getByLabel("Сортировка", { exact: true });
    await sort.selectOption("priority");
    await expect(cards.first()).toHaveText("Завтра работаем");
    await page.reload();
    await expect(sort).toHaveValue("priority");
    await expect(cards.first()).toHaveText("Завтра работаем");
    await page
      .getByRole("group", { name: "По состоянию" })
      .getByRole("button", { name: /^Выполненные/ })
      .click();
    await expect(active).toHaveCount(0);
    await expect(completed.getByRole("article")).toHaveCount(1);
    await noOverflow(page);
    await page.goto("/subjects/1?state=completed&task=1");
    await expect(
      page.getByRole("article", { name: "Срок прошёл" }),
    ).toBeFocused();
    await expect(
      page.getByRole("article", { name: "Готовый проект" }),
    ).toBeVisible();
    expect(errors).toEqual([]);
  });
