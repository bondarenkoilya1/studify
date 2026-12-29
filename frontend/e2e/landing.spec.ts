import { expect, test, type Page, type Route } from "@playwright/test";

const headline = "Что сдавать и когда готовиться — в одном учебном плане";
const sessionEndpoint = "**/api/auth/session";
const guest = { authenticated: false };

function json(route: Route, body: unknown, status = 200) {
  const origin = route.request().headers().origin;
  return route.fulfill({
    status,
    headers: origin
      ? {
          "access-control-allow-origin": origin,
          "access-control-allow-credentials": "true",
        }
      : undefined,
    json: body,
  });
}

async function expectNoOverflow(page: Page) {
  const size = await page.evaluate(() => ({
    content: document.documentElement.scrollWidth,
    viewport: document.documentElement.clientWidth,
  }));
  expect(size.content).toBeLessThanOrEqual(size.viewport);
}

// Always intercept application APIs; these are presentation/session-fixture
// tests, not registration tests against a real account or database.
test.beforeEach(async ({ page }) => {
  await page.route((url) => url.pathname.startsWith("/api/"), (route) => route.abort());
});

for (const width of [320, 390, 1440]) {
  test(`shows an accessible guest landing at ${width}px`, async ({
    page,
  }, testInfo) => {
    await page.setViewportSize({ width, height: width < 500 ? 844 : 900 });
    await page.route(sessionEndpoint, (route) => json(route, guest));
    await page.goto("/");

    await expect(page.getByRole("heading", { name: headline })).toBeVisible();
    await expect(page.getByRole("link", { name: "По учёбе", exact: true })).toBeVisible();
    await expect(page.locator("header")).not.toContainText("Studify");
    await expect(page).toHaveTitle(
      "По учёбе — учебный планировщик задач и дедлайнов",
    );
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute(
      "content",
      /noindex/,
    );
    await expect(page.locator('meta[property="og:title"]')).toHaveAttribute(
      "content",
      await page.title(),
    );
    await expect(
      page.locator('meta[property="og:description"]'),
    ).toHaveAttribute("content", /Когда поработать и когда сдать/);
    await expect(page.locator('link[rel="canonical"]')).toHaveCount(0);
    await expect(page.locator('meta[property="og:image"]')).toHaveCount(0);
    await expect(page.locator('a[href^="mailto:"]')).toHaveCount(0);
    await expectNoOverflow(page);
    const example = page.getByRole("region", {
      name: "Пример учебной недели",
    });
    await expect(example.getByText("Вымышленные учебные данные")).toBeVisible();
    await expect(
      example.getByRole("heading", { name: "Лабораторная работа" }),
    ).toBeVisible();
    await expect(
      example.getByText("День работы", { exact: true }).first(),
    ).toBeVisible();
    await expect(
      example.getByText("Срок сдачи", { exact: true }).first(),
    ).toBeVisible();
    const start = page.getByRole("link", {
      name: "Составить свой план",
      exact: true,
    });
    const demo = page.getByRole("link", {
      name: "Посмотреть пример",
      exact: true,
    });
    const boxes = await Promise.all([start.boundingBox(), demo.boundingBox()]);
    for (const box of boxes) {
      expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
      expect(box?.width ?? 0).toBeGreaterThanOrEqual(44);
    }
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({
      path: testInfo.outputPath(`landing-${width}.png`),
      fullPage: true,
      animations: "disabled",
    });

    await demo.click();
    await expect(page).toHaveURL(/#example-week$/);
    await expect(example).toBeInViewport();

    await start.click();
    await expect(page).toHaveURL(/\/register\/?$/);
    await expect(
      page.getByRole("heading", { name: "Создать аккаунт" }),
    ).toBeVisible();
    await expect(page).toHaveTitle("Создать аккаунт — По учёбе");
    await expect(page.getByRole("link", { name: "По учёбе", exact: true })).toBeVisible();
    await expectNoOverflow(page);
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", "noindex, nofollow");
    await expect(page.locator('link[rel="canonical"]')).toHaveCount(0);
  });
}

test("renders the public example without waiting on a slow session", async ({
  page,
}) => {
  let releaseSession!: () => void;
  let markStarted!: () => void;
  const gate = new Promise<void>((resolve) => {
    releaseSession = resolve;
  });
  const sessionStarted = new Promise<void>((resolve) => {
    markStarted = resolve;
  });
  await page.route(sessionEndpoint, async (route) => {
    markStarted();
    await gate;
    await json(route, guest);
  });

  try {
    await page.goto("/", { waitUntil: "domcontentloaded" });
    await sessionStarted;
    await expect(page.getByRole("heading", { name: headline })).toBeVisible({
      timeout: 5_000,
    });
    await expect(
      page.getByRole("link", { name: "Посмотреть пример" }),
    ).toBeVisible();
  } finally {
    releaseSession();
  }
});

test("keeps the public landing usable when session refresh fails", async ({
  page,
}) => {
  await page.route(sessionEndpoint, (route) =>
    json(route, { message: "Synthetic service failure" }, 503),
  );
  await page.goto("/");
  await expect(page.getByRole("heading", { name: headline })).toBeVisible();
  await expect(
    page.getByText("Не удалось проверить текущую сессию.", { exact: false }),
  ).toBeVisible({ timeout: 10_000 });
  await page.getByRole("link", { name: "Посмотреть пример" }).click();
  await expect(page).toHaveURL(/#example-week$/);
});

test("redirects to the protected plan after authentication is confirmed", async ({
  page,
}) => {
  await page.route(sessionEndpoint, (route) =>
    json(route, {
      authenticated: true,
      user: {
        id: 501,
        email: "fixture@example.test",
        avatar_url: null,
        is_email_verified: true,
        is_totp_enabled: false,
      },
    }),
  );
  await page.route("**/api/dashboard/plan?**", (route) =>
    json(route, {
      subjects: [],
      tasks: [],
      overdue_tasks: [],
      overdue_total: 0,
      total_tasks: 0,
      total_completed_tasks: 0,
      total_ongoing_tasks: 0,
      as_of: new Date().toISOString(),
    }),
  );
  await page.goto("/");
  await expect(page).toHaveURL(/\/dashboard\/?$/);
  await expect(
    page.getByRole("heading", { name: "План", exact: true }),
  ).toBeVisible();
  await expect(page.getByRole("heading", { name: headline })).toHaveCount(0);
});
