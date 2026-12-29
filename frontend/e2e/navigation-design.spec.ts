import { expect, test, type Locator, type Page } from "@playwright/test";

const account = {
  id: 1,
  email: "fixture-navigation@example.test",
  is_email_verified: true,
  is_totp_enabled: false,
  avatar_url: null,
};

async function installFixture(page: Page, signedIn: boolean) {
  const unexpected: string[] = [];
  const pageErrors: string[] = [];
  page.on("pageerror", (error) => pageErrors.push(error.message));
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
    if (req.method() === "OPTIONS")
      return route.fulfill({ status: 204, headers });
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
        body = signedIn
          ? { authenticated: true, user: account }
          : { authenticated: false };
        break;
      case "/api/users/me":
        body = account;
        break;
      case "/api/dashboard/plan":
        body = {
          subjects: [],
          tasks: [],
          overdue_tasks: [],
          overdue_total: 0,
          total_tasks: 0,
          total_completed_tasks: 0,
          total_ongoing_tasks: 0,
          as_of: new Date().toISOString(),
        };
        break;
      case "/api/subjects":
        body = [];
        break;
      case "/api/calendar":
        body = { subjects: [], tasks: [] };
        break;
      case "/api/search":
        body = { items: [], has_more: false };
        break;
      case "/api/shared-projects":
        body = [];
        break;
      case "/api/shared-projects/catalog":
        body = { items: [], next_before: null };
        break;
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
  return { unexpected, pageErrors };
}

async function expectNoOverflow(page: Page) {
  const widths = await page.evaluate(() => [
    document.documentElement.clientWidth,
    document.documentElement.scrollWidth,
  ]);
  expect(widths[0]).toBe(widths[1]);
}

async function contrast(
  locator: Locator,
  property = "color",
  against = "backgroundColor",
) {
  return locator.evaluate(
    (element, [first, second]) => {
      const style = getComputedStyle(element);
      const canvas = document.createElement("canvas");
      canvas.width = canvas.height = 1;
      const ctx = canvas.getContext("2d")!;
      function luminance(color: string) {
        ctx.clearRect(0, 0, 1, 1);
        ctx.fillStyle = "#fff";
        ctx.fillRect(0, 0, 1, 1);
        ctx.fillStyle = color;
        ctx.fillRect(0, 0, 1, 1);
        const rgb = Array.from(ctx.getImageData(0, 0, 1, 1).data)
          .slice(0, 3)
          .map((v) => {
            const c = v / 255;
            return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
          });
        return 0.2126 * rgb[0]! + 0.7152 * rgb[1]! + 0.0722 * rgb[2]!;
      }
      const a = luminance(style[first as keyof CSSStyleDeclaration] as string);
      const b = luminance(style[second as keyof CSSStyleDeclaration] as string);
      return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
    },
    [property, against],
  );
}

for (const width of [320, 390, 1440]) {
  test(`direct study navigation, keyboard profile menu and clear materials copy at ${width}px`, async ({
    page,
    browserName,
  }) => {
    const { unexpected, pageErrors } = await installFixture(page, true);
    await page.setViewportSize({ width, height: 900 });
    await page.goto("/dashboard");
    const nav = page.getByRole("navigation", { name: "Разделы «По учёбе»" });
    await expect(nav.getByRole("link")).toHaveCount(4);
    await expect(nav.getByRole("link").first()).toHaveText("План");
    const plan = nav.getByRole("link", { name: "План", exact: true });
    const subjects = nav.getByRole("link", { name: "Предметы", exact: true });
    const calendar = nav.getByRole("link", { name: "Календарь", exact: true });
    const search = nav.getByRole("link", { name: "Поиск", exact: true });
    await expect(plan).toHaveAttribute("aria-current", "page");
    expect(await contrast(plan)).toBeGreaterThanOrEqual(4.5);
    await Promise.all(
      [plan, subjects, calendar, search].map(async (link) => {
        await expect(link).toBeVisible();
        const bounds = await link.boundingBox();
        expect(bounds!.height).toBeGreaterThanOrEqual(44);
        expect(bounds!.width).toBeGreaterThanOrEqual(44);
      }),
    );
    await expectNoOverflow(page);
    const primary = page.getByRole("button", {
      name: "Новая задача",
      exact: true,
    });
    await expect(primary).toBeVisible();
    expect(await contrast(primary)).toBeGreaterThanOrEqual(4.5);

    await plan.focus();
    // With default macOS WebKit keyboard settings, Option+Tab includes links.
    // Keep native link semantics and exercise the browser's real navigation.
    await plan.press(
      browserName === "webkit" && process.platform === "darwin"
        ? "Alt+Tab"
        : "Tab",
    );
    await expect(subjects).toBeFocused();
    expect(
      await subjects.evaluate((el) =>
        parseFloat(getComputedStyle(el).outlineWidth),
      ),
    ).toBeGreaterThanOrEqual(2);
    await subjects.press("Enter");
    await expect(page).toHaveURL(/\/subjects\/?$/);
    await expect(subjects).toHaveAttribute("aria-current", "page");
    await expectNoOverflow(page);
    await calendar.click();
    await expect(page).toHaveURL(/\/calendar\/?$/);
    await expectNoOverflow(page);
    await search.click();
    await expect(page).toHaveURL(/\/search\/?$/);
    await expectNoOverflow(page);

    const profile = page.getByRole("button", {
      name: `Меню аккаунта ${account.email}`,
    });
    await expect(profile).toBeVisible();
    if (width < 1280) await expect(profile).toContainText("Профиль");
    await profile.focus();
    await profile.press("Enter");
    const menu = page.getByRole("dialog", { name: "Настройки аккаунта" });
    await expect(
      menu.getByRole("link", { name: "Профиль", exact: true }),
    ).toBeFocused();
    await expect(
      menu.getByRole("link", { name: "Ссылки и материалы" }),
    ).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(profile).toBeFocused();
    await profile.press("Enter");
    await menu.getByRole("link", { name: "Ссылки и материалы" }).click();
    await expect(page).toHaveURL(/\/share\/?$/);
    await expect(
      page.getByRole("heading", { name: "Ссылки и материалы" }),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Мои ссылки" }),
    ).toBeVisible();
    await page.getByRole("button", { name: "Добавить ссылку" }).click();
    const dialog = page.getByRole("dialog", { name: "Добавить ссылку" });
    await expect(
      dialog.getByRole("button", { name: "Сохранить ссылку" }),
    ).toBeVisible();
    await expect(
      dialog.getByLabel("Опубликовать в каталоге"),
    ).not.toBeChecked();
    await expectNoOverflow(page);
    expect(pageErrors).toEqual([]);
    expect(unexpected).toEqual([]);
  });
}

test("guest auth inputs and primary action have visible focus, contrast and mobile targets", async ({
  page,
}) => {
  const { unexpected, pageErrors } = await installFixture(page, false);
  await page.setViewportSize({ width: 320, height: 780 });
  await page.goto("/login");
  const email = page.getByLabel("Эл. почта", { exact: true });
  const primary = page.getByRole("button", { name: "Войти", exact: true });
  await expect(email).toBeVisible();
  expect(
    await email.evaluate((el) => el.getBoundingClientRect().height),
  ).toBeGreaterThanOrEqual(44);
  expect(await contrast(primary)).toBeGreaterThanOrEqual(4.5);
  expect(await contrast(email, "borderTopColor")).toBeGreaterThanOrEqual(3);
  await email.focus();
  expect(
    await email.evaluate((el) => parseFloat(getComputedStyle(el).outlineWidth)),
  ).toBeGreaterThanOrEqual(2);
  expect(await contrast(email, "outlineColor")).toBeGreaterThanOrEqual(3);
  await expectNoOverflow(page);
  expect(pageErrors).toEqual([]);
  expect(unexpected).toEqual([]);
});
