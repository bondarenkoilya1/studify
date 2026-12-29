import { expect, test, type Page } from "@playwright/test";

const fixtures = [
  {
    id: 1,
    name: "Просроченная работа",
    deadline_date: "2027-01-03",
    status: "ongoing",
  },
  {
    id: 2,
    name: "Отчёт на сегодня",
    deadline_date: "2027-01-04",
    status: "not_completed",
  },
  {
    id: 3,
    name: "Сделанная работа",
    deadline_date: "2027-01-03",
    status: "completed",
  },
  {
    id: 4,
    name: "Будущая работа",
    deadline_date: "2027-01-25",
    status: "not_completed",
  },
  {
    id: 5,
    name: "Свободная задача",
    deadline_date: null,
    status: "not_completed",
  },
].map((item) => ({
  ...item,
  kind: "task",
  subject_id: 1,
  subject_name: "Физика",
  deadline: null,
  exam_date: null,
}));

async function install(page: Page) {
  const unexpected: string[] = [];
  await page.clock.setFixedTime(new Date("2027-01-04T12:00:00Z"));
  await page.route((url) => url.pathname.startsWith("/api/"), (r) => {
    const url = new URL(r.request().url());
    const headers = {
      "access-control-allow-origin": r.request().headers().origin ?? url.origin,
      "access-control-allow-credentials": "true",
    };
    const json = (body: unknown) => r.fulfill({ json: body, headers });
    if (url.pathname === "/api/auth/session")
      return json({
        authenticated: true,
        user: {
          id: 1,
          email: "fixture@example.test",
          avatar_url: null,
          is_email_verified: true,
          is_totp_enabled: false,
        },
      });
    if (url.pathname === "/api/subjects")
      return json([{ id: 1, name: "Физика" }]);
    if (url.pathname === "/api/search")
      return json({
        items:
          url.searchParams.get("sort") === "name"
            ? fixtures.toSorted((a, b) => a.name.localeCompare(b.name, "ru"))
            : fixtures,
        has_more: false,
      });
    unexpected.push(url.pathname);
    return r.abort();
  });
  return unexpected;
}

for (const width of [320, 390, 1440]) {
  test(`search highlights actual deadlines and completion and changes the server order at ${width}px`, async ({
    page,
  }, testInfo) => {
    const unexpected = await install(page);
    await page.setViewportSize({ width, height: 900 });
    await page.goto("/search");
    const results = page.getByRole("region", { name: "Результаты поиска" });
    const active = results.getByRole("link", { name: /Просроченная работа/ });
    await expect(active).toContainText("В процессе");
    await expect(active).toContainText("Просрочено");
    const done = results.getByRole("link", { name: /Сделанная работа/ });
    await expect(done).toContainText("Выполнено");
    await expect(done).not.toContainText("Просрочено");
    await expect(done.getByText("Сделанная работа")).toHaveCSS(
      "text-decoration-line",
      "line-through",
    );
    await expect(
      results.getByRole("link", { name: /Отчёт на сегодня/ }),
    ).toContainText("Сдать сегодня");
    await expect(
      results.getByRole("link", { name: /Свободная задача/ }),
    ).not.toContainText("Сдать");
    // The status cues are intentionally limited to small icons/text. Every
    // row shares one neutral surface (no colored card or colored side rail).
    const surfaces = await results.getByRole("link").evaluateAll((rows) =>
      rows.map((row) => {
        const style = getComputedStyle(row);
        return [style.backgroundColor, style.borderLeftWidth];
      }),
    );
    expect(new Set(surfaces.map(([surface]) => surface)).size).toBe(1);
    expect(surfaces.every(([, rail]) => rail === "0px")).toBe(true);
    const accents = await results
      .getByRole("link")
      .evaluateAll((rows) =>
        rows.map((row) => getComputedStyle(row.querySelector("svg")!).color),
      );
    expect(new Set(accents).size).toBe(fixtures.length);
    const sort = results.getByRole("combobox", { name: "Порядок результатов" });
    await sort.selectOption("name");
    await expect(page).toHaveURL(/sort=name/);
    await expect(results.getByRole("link").first()).toContainText(
      "Будущая работа",
    );
    await expect(
      page
        .getByRole("navigation", { name: "Разделы «По учёбе»" })
        .getByRole("link", { name: "Поиск" }),
    ).toHaveAttribute("aria-current", "page");
    expect(
      await page.evaluate(
        () =>
          document.documentElement.scrollWidth <=
          document.documentElement.clientWidth,
      ),
    ).toBe(true);
    await page.screenshot({
      path: testInfo.outputPath(`search-${width}.png`),
      animations: "disabled",
      fullPage: true,
    });
    expect(unexpected).toEqual([]);
  });
}
