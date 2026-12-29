import { expect, test, type Page, type Route } from "@playwright/test";

const now = "2030-01-07T12:00:00Z"; // Monday
const user = {
  id: 1,
  email: "fixture@example.test",
  is_email_verified: true,
  is_totp_enabled: false,
  avatar_url: null,
};
const subjects = [
  { id: 1, name: "Алгебра" },
  { id: 2, name: "Физика" },
  { id: 3, name: "Базы данных" },
];
const base = {
  status: "not_completed",
  subject_id: 1,
  estimated_time: null,
  scheduled_at: null,
  scheduled_date: null,
  deadline: null,
  deadline_date: null,
  type: "other",
  description: "",
  priority: "medium",
  difficulty: "medium",
  created_at: now,
  updated_at: now,
};
const samples = [
  {
    ...base,
    id: 1,
    name: "А — сдача сегодня",
    subject_id: 2,
    scheduled_date: "2030-01-08",
    deadline_date: "2030-01-07",
  },
  {
    ...base,
    id: 2,
    name: "Б — работа сегодня",
    subject_id: 3,
    status: "ongoing",
    scheduled_date: "2030-01-07",
    deadline_date: "2030-01-12",
  },
  { ...base, id: 3, name: "В — без срока сдачи", scheduled_date: "2030-01-07" },
  {
    ...base,
    id: 4,
    name: "Отставание по сдаче",
    subject_id: 2,
    deadline_date: "2030-01-05",
  },
  {
    ...base,
    id: 5,
    name: "Пропущен день работы",
    subject_id: 2,
    scheduled_date: "2030-01-05",
    deadline_date: "2030-01-12",
  },
  {
    ...base,
    id: 6,
    name: "Назначено на неделю",
    subject_id: 3,
    scheduled_date: "2030-01-09",
  },
  {
    ...base,
    id: 7,
    name: "Дальнейший проект",
    subject_id: 1,
    deadline_date: "2030-01-20",
  },
  { ...base, id: 8, name: "Неназначенная задача", subject_id: 1 },
  {
    ...base,
    id: 9,
    name: "Уже выполненная задача",
    status: "completed",
    subject_id: 2,
    scheduled_date: "2030-01-01",
    deadline_date: "2030-01-05",
  },
];
function json(route: Route, value: unknown) {
  const origin = route.request().headers().origin;
  return route.fulfill({
    json: value,
    headers: origin
      ? {
          "access-control-allow-origin": origin,
          "access-control-allow-credentials": "true",
        }
      : undefined,
  });
}

async function fixture(page: Page, extra = false) {
  const all = extra
    ? [
        ...samples.map((task) => ({ ...task })),
        ...Array.from({ length: 11 }, (_, i) => ({
          ...base,
          id: i + 11,
          name: `Архив ${i + 1}`,
          subject_id: i === 10 ? 3 : 2,
          deadline_date: `2029-12-${String(i + 1).padStart(2, "0")}`,
        })),
      ]
    : samples.map((task) => ({ ...task }));
  const unexpected: string[] = [];
  const writes: unknown[] = [];
  await page.route(
    (url) => url.pathname.startsWith("/api/"),
    async (route) => {
      const req = route.request();
      const url = new URL(req.url()),
        path = url.pathname;
      if (req.method() === "OPTIONS")
        return route.fulfill({
          status: 204,
          headers: {
            "access-control-allow-origin": req.headers().origin ?? "*",
            "access-control-allow-credentials": "true",
            "access-control-allow-methods": "GET,PATCH,OPTIONS",
            "access-control-allow-headers": "content-type",
          },
        });
      if (path === "/api/auth/session")
        return json(route, { authenticated: true, user });
      if (path === "/api/dashboard/plan") {
        const active = all.filter((task) => task.status !== "completed");
        const overdue = active
          .filter(
            (task) => task.deadline_date && task.deadline_date < "2030-01-07",
          )
          .toSorted((a, b) => a.deadline_date!.localeCompare(b.deadline_date!));
        const offset = Number(url.searchParams.get("overdue_offset") ?? 0);
        return json(route, {
          subjects,
          tasks: active.filter((task) => !overdue.includes(task)),
          overdue_tasks: overdue.slice(offset, offset + 10),
          overdue_total: overdue.length,
          total_tasks: all.length,
          total_completed_tasks: all.length - active.length,
          total_ongoing_tasks: active.filter((t) => t.status === "ongoing")
            .length,
          as_of: now,
        });
      }
      if (/^\/api\/tasks\/?$/.test(path) && req.method() === "GET")
        return json(route, all);
      const match = path.match(/^\/api\/tasks\/(\d+)$/);
      const task = match && all.find((t) => t.id === Number(match[1]));
      if (task && req.method() === "PATCH") {
        const change = req.postDataJSON();
        writes.push(change);
        Object.assign(task, change, { updated_at: "2030-01-07T12:00:01Z" });
        return json(route, task);
      }
      if (task && req.method() === "GET") return json(route, task);
      unexpected.push(`${req.method()} ${path}`);
      return route.fulfill({ status: 404 });
    },
  );
  await page.clock.setFixedTime(new Date(now));
  return { unexpected, writes };
}
const region = (page: Page, name: string) =>
  page.getByRole("region", { name, exact: true });
const ids = async (page: Page, name: string) =>
  region(page, name)
    .locator("[data-plan-task]")
    .evaluateAll((rows) =>
      rows.map((row) => Number(row.getAttribute("data-plan-task"))),
    );

for (const width of [320, 390, 1440]) {
  test(`plan has neutral surfaces, distinct status symbols and work/due sorting and filters at ${width}px`, async ({
    page,
  }, testInfo) => {
    const { unexpected, writes } = await fixture(page);
    await page.setViewportSize({ width, height: 900 });
    await page.goto("/dashboard");
    const groups = [
      "Сегодня",
      "Просрочено",
      "Пропущенные дни работы",
      "На неделе",
      "Позже",
      "Без даты",
      "Выполнено",
    ];
    await Promise.all(
      groups.map((name) => expect(region(page, name)).toBeVisible()),
    );
    await expect(
      region(page, "Сегодня").getByText("В процессе", { exact: true }),
    ).toBeVisible();
    await expect(
      region(page, "Сегодня").getByText("Не начато", { exact: true }),
    ).toHaveCount(2);
    await expect(
      region(page, "Выполнено").getByText("Выполнено", { exact: true }),
    ).toHaveCount(2);
    await expect(
      region(page, "Просрочено").getByRole("link", { name: /Уже выполненная/ }),
    ).toHaveCount(0);
    const surfaces = await Promise.all(
      groups.map((name) =>
        region(page, name).evaluate(
          (el) => getComputedStyle(el).backgroundColor,
        ),
      ),
    );
    expect(new Set(surfaces).size).toBe(1);
    const indicators = await Promise.all(
      groups.map((name) =>
        region(page, name)
          .locator("[data-group-indicator]")
          .evaluate((el) => ({
            color: getComputedStyle(el).color,
            width: el.getBoundingClientRect().width,
            background: getComputedStyle(el).backgroundColor,
          })),
      ),
    );
    expect(
      new Set(indicators.map((icon) => icon.color)).size,
    ).toBeGreaterThanOrEqual(4);
    expect(
      indicators.every(
        (icon) => icon.width <= 24 && icon.background === "rgba(0, 0, 0, 0)",
      ),
    ).toBe(true);
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(width);
    await page.screenshot({
      path: testInfo.outputPath(`plan-${width}.png`),
      fullPage: true,
      animations: "disabled",
    });
    const sort = page.getByLabel("Сортировка", { exact: true });
    await sort.selectOption("deadline");
    await expect.poll(() => ids(page, "Сегодня")).toEqual([1, 2, 3]);
    await sort.selectOption("scheduled");
    await expect.poll(() => ids(page, "Сегодня")).toEqual([2, 3, 1]);
    await sort.selectOption("subject");
    await expect.poll(() => ids(page, "Сегодня")).toEqual([3, 2, 1]);
    await page.getByLabel("Предмет", { exact: true }).selectOption("2");
    await expect(region(page, "Сегодня").getByRole("link")).toHaveCount(1);
    await expect(region(page, "Выполнено").getByRole("link")).toHaveCount(1);
    await page.getByLabel("Статус", { exact: true }).selectOption("completed");
    await expect(region(page, "Сегодня")).toHaveCount(0);
    await expect(region(page, "Выполнено").getByRole("link")).toHaveCount(1);
    await region(page, "Выполнено")
      .getByRole("button", { name: /Вернуть в работу/ })
      .click();
    await expect(
      page.getByText("По этим фильтрам задач нет.", { exact: false }),
    ).toBeVisible();
    expect(writes).toEqual([{ status: "ongoing" }]);
    await page.getByRole("button", { name: "Сбросить", exact: true }).click();
    await expect(
      region(page, "Просрочено").getByRole("link", { name: /Уже выполненная/ }),
    ).toBeVisible();
    expect(unexpected).toEqual([]);
  });
}
test("subject filter and ordering include overdue records outside first server page", async ({
  page,
}) => {
  const { unexpected } = await fixture(page, true);
  await page.goto("/dashboard");
  await expect(region(page, "Просрочено").getByRole("link")).toHaveCount(10);
  await page.getByLabel("Предмет", { exact: true }).selectOption("3");
  await expect(
    region(page, "Просрочено").getByRole("link", { name: /Архив 11/ }),
  ).toBeVisible();
  await expect(region(page, "Просрочено").getByRole("link")).toHaveCount(1);
  expect(unexpected).toEqual([]);
});
