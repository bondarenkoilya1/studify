import { expect, test, type Locator, type Page } from "@playwright/test";

/** Browser regression fixture. All API requests are intercepted; no accounts or
 * writes in a running stack are involved. */
const fixedNow = new Date("2026-12-28T12:00:00Z");
const user = {
  id: 1,
  email: "calendar@example.test",
  is_email_verified: true,
  is_totp_enabled: false,
  avatar_url: null,
};
const subject = {
  id: 1,
  user_id: 1,
  name: "Математика",
  note: null,
  type: "university",
  scope: "science",
  exam_type: "exam",
  exam_date: "2026-12-30",
  course: 1,
  term: 1,
  thumbnail_url: null,
  lecturers: null,
  files: null,
};
const longName =
  "Подготовить отчёт по дискретной математике с очень длинным названием";
const task = (
  id: number,
  name: string,
  scheduled_date: string | null,
  deadline_date: string | null,
) => ({
  id,
  subject_id: 1,
  name,
  type: "other",
  description: "",
  estimated_time: 60,
  scheduled_date,
  deadline_date,
  scheduled_at: null,
  deadline: null,
  status: "not_completed",
  priority: "medium",
  difficulty: "medium",
  created_at: fixedNow.toISOString(),
  updated_at: fixedNow.toISOString(),
});
const tasks = [
  task(1, longName, "2026-12-28", "2026-12-30"),
  ...Array.from({ length: 6 }, (_, index) =>
    task(index + 2, `Задание ${index + 1}`, null, "2026-12-28"),
  ),
  task(8, "Повторить темы", "2026-12-30", "2026-12-30"),
  task(9, "Будущее задание", null, "2027-01-04"),
  {
    ...task(10, "Ночная работа", null, null),
    scheduled_at: "2026-12-28T23:30:00Z",
    estimated_time: 120,
  },
];

async function calendarFixture(page: Page, width: number, height: number) {
  const ranges: string[] = [];
  const pageErrors: string[] = [];
  const unexpected: string[] = [];
  await page.setViewportSize({ width, height });
  page.on("pageerror", (error) => pageErrors.push(error.message));
  await page.clock.setFixedTime(fixedNow);
  await page.route((url) => url.pathname.startsWith("/api/"), async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const origin = req.headers().origin;
    const headers = origin
      ? {
          "access-control-allow-origin": origin,
          "access-control-allow-credentials": "true",
          "access-control-allow-methods": "GET, OPTIONS",
          "access-control-allow-headers": "content-type",
        }
      : undefined;
    if (req.method() === "OPTIONS") {
      return route.fulfill({ status: 204, headers });
    }
    if (req.method() !== "GET") {
      unexpected.push(req.method() + " " + url.pathname);
      return route.fulfill({
        status: 405,
        headers,
        json: { message: "Mutation blocked" },
      });
    }
    let body;
    switch (url.pathname) {
      case "/api/auth/session":
        body = { authenticated: true, user };
        break;
      case "/api/users/me":
        body = user;
        break;
      case "/api/subjects":
        body = [subject];
        break;
      case "/api/subjects/1":
        body = subject;
        break;
      case "/api/subjects/1/tasks":
        body = tasks;
        break;
      case "/api/subjects/attachment-quota":
        body = { max_files: 10, max_bytes: 1000, used_files: 0, used_bytes: 0 };
        break;
      case "/api/calendar": {
        const start = url.searchParams.get("start_date")!;
        const end = url.searchParams.get("end_date")!;
        ranges.push(start + "/" + end);
        const inRange = (date: string | null) =>
          date !== null && date >= start && date < end;
        body = {
          subjects: [
            {
              ...subject,
              exam_date: inRange(subject.exam_date) ? subject.exam_date : null,
            },
          ],
          tasks: tasks.filter(
            (entry) =>
              inRange(entry.scheduled_date) ||
              inRange(entry.deadline_date) ||
              (entry.id === 10 && "2026-12-28" < end && "2026-12-29" >= start),
          ),
        };
        break;
      }
      default:
        unexpected.push(req.method() + " " + url.pathname);
        return route.fulfill({
          status: 404,
          headers,
          json: { message: "Unmocked test endpoint" },
        });
    }
    return route.fulfill({ status: 200, headers, json: body });
  });
  await page.goto("/calendar");
  await expect(
    page.getByRole("heading", { name: "Календарь", exact: true }),
  ).toBeVisible();
  return { ranges, pageErrors, unexpected };
}

const eventAccent = (link: Locator) =>
  link
    .locator("[data-event-accent]")
    .evaluate((el) => getComputedStyle(el).backgroundColor);

const eventColor = (link: Locator) =>
  link.evaluate((el) =>
    getComputedStyle(el).getPropertyValue("--fc-event-color").trim(),
  );

async function expectNoOverflow(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
    await page.evaluate(() => document.documentElement.clientWidth),
  );
}

test("mobile agenda, month and aligned week keep every event and deep link", async ({
  page,
}) => {
  const { ranges, pageErrors, unexpected } = await calendarFixture(
    page,
    390,
    844,
  );
  const calendar = page.locator(".exam-calendar");
  const list = calendar.getByRole("button", { name: "Список", exact: true });
  const month = calendar.getByRole("button", { name: "Месяц", exact: true });
  const week = calendar.getByRole("button", { name: "Неделя", exact: true });
  const today = calendar.getByRole("button", { name: "Сегодня", exact: true });
  const next = calendar.getByRole("button", { name: "Следующий период" });
  await expect(list).toHaveAttribute("aria-pressed", "true");
  const busy = calendar.locator('[data-date="2026-12-28"]');
  await expect(busy.getByRole("link")).toHaveCount(8);
  const plan = busy.getByRole("link", { name: new RegExp(longName) });
  await expect(plan).toContainText(longName);
  expect(
    await plan.evaluate((el) => el.getBoundingClientRect().height),
  ).toBeGreaterThanOrEqual(44);
  await expectNoOverflow(page);
  await next.click();
  await expect(
    calendar.getByRole("link", { name: /Будущее задание/ }),
  ).toBeVisible();
  await expect(plan).toHaveCount(0);
  await today.click();
  await expect(plan).toBeVisible();

  await month.click();
  const day28 = calendar.locator('[data-month-day="2026-12-28"]');
  await expect(day28).toHaveAttribute("aria-current", "date");
  await expect(day28).toHaveAttribute("aria-pressed", "true");
  expect(
    await day28.evaluate((el) =>
      Math.min(
        el.getBoundingClientRect().width,
        el.getBoundingClientRect().height,
      ),
    ),
  ).toBeGreaterThanOrEqual(44);
  await expect(busy.getByRole("link")).toHaveCount(8);
  await day28.focus();
  await day28.press("ArrowRight");
  await expect(calendar.locator('[data-month-day="2026-12-29"]')).toBeFocused();
  await expect(
    calendar
      .locator('[data-date="2026-12-29"]')
      .getByRole("link", { name: /Ночная работа/ }),
  ).toBeVisible();
  await page.keyboard.press("ArrowRight");
  const day30 = calendar.locator('[data-month-day="2026-12-30"]');
  await expect(day30).toHaveAttribute("aria-pressed", "true");
  const details = calendar.locator('[data-date="2026-12-30"]');
  await expect(
    details.getByRole("link", { name: /План и срок сдачи: Повторить темы/ }),
  ).toHaveCount(1);
  const exam = details.getByRole("link", { name: /Экзамен: Математика/ });
  await expect(exam).toHaveAttribute("href", /\/subjects\/1\?event=true/);
  await next.click();
  await expect(
    calendar.getByRole("heading", { name: /январь 2027/i }),
  ).toBeVisible();
  await today.click();
  await expect(day28).toHaveAttribute("aria-pressed", "true");

  await week.click();
  await expect(week).toHaveAttribute("aria-pressed", "true");
  await expect(
    calendar.getByRole("heading", { name: "28 декабря 2026 — 3 января 2027" }),
  ).toBeVisible();
  await expect(
    calendar
      .locator('[data-date="2026-12-29"]')
      .getByRole("link", { name: /Ночная работа/ }),
  ).toBeVisible();
  await expect(
    calendar.locator('[data-date="2026-12-28"]').getByRole("link"),
  ).toHaveCount(8);
  await next.click();
  await expect(
    calendar.getByRole("link", { name: /Будущее задание/ }),
  ).toBeVisible();
  await today.click();
  await expect(plan).toBeVisible();
  await expectNoOverflow(page);
  expect(ranges).toContain("2026-12-01/2027-01-01");
  expect(ranges).toContain("2027-01-01/2027-02-01");
  expect(ranges).toContain("2027-01-04/2027-01-11");

  await plan.focus();
  await plan.press("Enter");
  await expect(page).toHaveURL(/\/subjects\/1\?task=1/);
  await expect(page.getByRole("article", { name: longName })).toBeFocused();
  expect(pageErrors).toEqual([]);
  expect(unexpected).toEqual([]);
});

test("320px month has a full-size day selector and readable links", async ({
  page,
}) => {
  const { pageErrors, unexpected } = await calendarFixture(page, 320, 680);
  const calendar = page.locator(".exam-calendar");
  await calendar.getByRole("button", { name: "Месяц", exact: true }).click();
  const select = calendar.getByLabel("День месяца");
  await expect(select).toBeVisible();
  expect(
    await select.evaluate((el) => el.getBoundingClientRect().height),
  ).toBeGreaterThanOrEqual(44);
  await select.selectOption("2026-12-30");
  await expect(
    calendar.locator('[data-date="2026-12-30"]').getByRole("link"),
  ).toHaveCount(3);
  const due = calendar.getByRole("link", { name: new RegExp(longName) });
  await expect(due).toContainText(longName);
  await expectNoOverflow(page);
  expect(pageErrors).toEqual([]);
  expect(unexpected).toEqual([]);
});

test("desktop month uses neutral tiles, distinct small markers and a visible more control", async ({
  page,
}) => {
  const { pageErrors, unexpected } = await calendarFixture(page, 1440, 900);
  const calendar = page.locator(".exam-calendar");
  await expect(
    calendar.getByRole("button", { name: "Месяц", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
  const exam = calendar.getByRole("link", { name: /Экзамен: Математика/ });
  const combined = calendar.getByRole("link", {
    name: /План и срок сдачи: Повторить темы/,
  });
  await expect(exam).toBeVisible();
  await expect(combined).toBeVisible();
  expect(await eventColor(exam)).toEqual(await eventColor(combined));
  expect(await eventAccent(exam)).not.toEqual(await eventAccent(combined));
  expect(await eventColor(exam)).not.toBe("");
  const eventBounds = await exam.boundingBox();
  expect(eventBounds!.y + eventBounds!.height).toBeLessThanOrEqual(900);
  await expectNoOverflow(page);
  await calendar
    .getByText(/^ещё \d+$/)
    .first()
    .click();
  // FullCalendar v7 portals the crowded-day popover outside the card.
  const hiddenPlan = page.getByRole("link", {
    name: new RegExp("^План: " + longName),
  });
  await expect(hiddenPlan).toBeVisible();
  await hiddenPlan.focus();
  await hiddenPlan.press("Enter");
  await expect(page).toHaveURL(/\/subjects\/1\?task=1/);
  await expect(page.getByRole("article", { name: longName })).toBeFocused();
  expect(pageErrors).toEqual([]);
  expect(unexpected).toEqual([]);
});
