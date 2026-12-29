import { expect, test, type Page, type Route } from "@playwright/test";

const baseUser = {
  id: 1,
  email: "fixture@example.com",
  is_email_verified: false,
  is_totp_enabled: false,
  avatar_url: null as string | null,
};

function fulfill(route: Route, json: unknown, status = 200) {
  const origin = route.request().headers().origin;
  return route.fulfill({
    json,
    status,
    headers: origin
      ? {
          "access-control-allow-origin": origin,
          "access-control-allow-credentials": "true",
        }
      : undefined,
  });
}

// All API/static calls and writes are intercepted; never touch a real account
// or authorize any outbound request to an external image server.
async function installFixtures(page: Page, user: typeof baseUser | null) {
  const unexpected: string[] = [];
  const writes: Array<Record<string, unknown>> = [];
  const projects: Array<Record<string, unknown>> = [];
  await page.route(
    (url) =>
      ["http:", "https:"].includes(url.protocol) &&
      !["127.0.0.1", "localhost", "[::1]"].includes(url.hostname),
    (route) => {
      unexpected.push(`External request: ${route.request().url()}`);
      return route.abort();
    },
  );
  await page.route(
    (url) => url.pathname.startsWith("/api/"),
    async (route) => {
      const req = route.request();
      const method = req.method();
      const path = new URL(req.url()).pathname;
      if (method === "OPTIONS") {
        return route.fulfill({
          status: 204,
          headers: {
            "access-control-allow-origin": req.headers().origin ?? "*",
            "access-control-allow-credentials": "true",
            "access-control-allow-methods": "GET, POST, PUT, OPTIONS",
            "access-control-allow-headers": "content-type",
          },
        });
      }
      if (path === "/api/auth/session" && method === "GET") {
        return fulfill(route, { authenticated: Boolean(user), user });
      }
      if (path === "/api/dashboard/plan" && method === "GET") {
        return fulfill(route, {
          subjects: [],
          tasks: [],
          overdue_tasks: [],
          overdue_total: 0,
          total_tasks: 0,
          total_completed_tasks: 0,
          total_ongoing_tasks: 0,
          as_of: new Date().toISOString(),
        });
      }
      if (path === "/api/users/me" && method === "GET") {
        return fulfill(route, user);
      }
      if (path === "/api/auth/sessions" && method === "GET") {
        return fulfill(route, [
          {
            id: 1,
            user_id: 1,
            os: "macOS",
            browser: "Chromium",
            device: "Computer",
            country: "127.0.0.1",
            last_login: "2030-01-07T12:00:00Z",
            is_current: true,
          },
        ]);
      }
      if (path === "/api/shared-projects/catalog" && method === "GET") {
        return fulfill(route, { items: [], next_before: null });
      }
      if (path === "/api/shared-projects" && method === "GET") {
        return fulfill(route, projects);
      }
      if (path === "/api/shared-projects" && method === "POST") {
        const data = req.postDataJSON() as Record<string, unknown>;
        writes.push(data);
        const project = { ...data, id: 1, user_id: 1 };
        projects.push(project);
        return fulfill(route, project, 201);
      }
      if (path === "/api/shared-projects/1" && method === "PUT") {
        const data = req.postDataJSON() as Record<string, unknown>;
        writes.push(data);
        projects[0] = { ...data, id: 1, user_id: 1 };
        return fulfill(route, projects[0]);
      }
      unexpected.push(`${method} ${path}`);
      return fulfill(route, { message: "Unexpected fixture request" }, 404);
    },
  );
  await page.route(
    (url) => url.pathname.startsWith("/static/"),
    (route) => route.fulfill({ status: 404 }),
  );
  return { unexpected, writes };
}

for (const [path, autocomplete] of [
  ["/register", "new-password"],
  ["/login", "current-password"],
] as const) {
  test(`${path}: reveal passwords only on request, without submitting`, async ({
    page,
  }) => {
    const { unexpected, writes } = await installFixtures(page, null);
    await page.setViewportSize({ width: 320, height: 780 });
    await page.goto(path);
    const password = page.getByLabel("Пароль", { exact: true });
    await expect(password).toHaveAttribute("type", "password");
    await expect(password).toHaveAttribute("autocomplete", autocomplete);
    await password.fill("fixture-not-a-real-password");
    await page.getByRole("button", { name: "Показать пароль" }).click();
    await expect(password).toHaveAttribute("type", "text");
    await expect(password).toHaveValue("fixture-not-a-real-password");
    await page.getByRole("button", { name: "Скрыть пароль" }).click();
    await expect(password).toHaveAttribute("type", "password");
    await expect(password).toHaveValue("fixture-not-a-real-password");
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(321);
    if (path === "/register") {
      await expect(
        page.getByText(
          "Нужна для подтверждения аккаунта и восстановления доступа.",
        ),
      ).toBeVisible();
      await expect(
        page.getByText(/Личные предметы и задачи не попадают в общий каталог/),
      ).toBeVisible();
    }
    expect(writes).toEqual([]);
    expect(unexpected).toEqual([]);
  });
}

for (const state of [
  {
    user: baseUser,
    mfa: "Двухфакторная защита не включена",
    email: "Почта не подтверждена",
    cta: "Подтвердить почту",
    target: "/settings/profile",
  },
  {
    user: { ...baseUser, is_email_verified: true },
    mfa: "Двухфакторная защита не включена",
    email: "Почта подтверждена",
    cta: "Настроить 2FA",
    target: "/settings/security",
  },
  {
    user: { ...baseUser, is_email_verified: true, is_totp_enabled: true },
    mfa: "Двухфакторная защита включена",
    email: "Почта подтверждена",
    cta: "Настройки безопасности",
    target: "/settings/security",
  },
]) {
  test(`sessions: ${state.email}, ${state.mfa}`, async ({ page }) => {
    const { unexpected } = await installFixtures(page, state.user);
    await page.goto("/settings/sessions");
    await expect(page.getByText(state.mfa, { exact: true })).toBeVisible();
    await expect(page.getByText(state.email, { exact: true })).toBeVisible();
    await expect(
      page.getByText("Аккаунт защищён", { exact: true }),
    ).toHaveCount(0);
    const cta = page.getByRole("link", { name: state.cta, exact: true });
    await expect(cta).toHaveAttribute("href", state.target);
    await cta.click();
    await expect(page).toHaveURL(new RegExp(`${state.target}$`));
    await expect(
      page.getByRole("heading", {
        name:
          state.target === "/settings/profile"
            ? "Настройки профиля"
            : "Настройки безопасности",
      }),
    ).toBeVisible();
    expect(unexpected).toEqual([]);
  });
}

test("shared projects stay private unless published and show the actual sharing audience", async ({
  page,
}) => {
  const avatar = "/static/users/01234567-89ab-cdef-0123-456789abcdef.webp";
  const { unexpected, writes } = await installFixtures(page, {
    ...baseUser,
    avatar_url: avatar,
  });
  await page.goto("/share");
  await page
    .getByRole("button", { name: "Добавить ссылку", exact: true })
    .click();
  let dialog = page.getByRole("dialog");
  await expect(
    dialog.getByText(
      "Каталог доступен пользователям, которые вошли в «По учёбе».",
    ),
  ).toBeVisible();
  const publish = () =>
    dialog.getByLabel("Опубликовать в каталоге", { exact: true });
  const name = dialog.getByRole("checkbox", { name: /Взять имя из эл. почты/ });
  const photo = dialog.getByRole("checkbox", {
    name: /Использовать аватарку профиля/,
  });
  await expect(publish()).not.toBeChecked();
  await expect(name).not.toBeChecked();
  await expect(photo).not.toBeChecked();
  await expect(
    dialog.getByText(/эта ссылка и данные автора будут доступны только вам/),
  ).toBeVisible();
  await dialog.getByLabel("Название", { exact: true }).fill("Fixture project");
  await dialog
    .getByLabel("Ссылка на проект / материалы")
    .fill("https://example.invalid/fixture");
  await publish().check();
  await expect(
    dialog.getByText(/будут видны название, ссылка и имя «Студент»/),
  ).toBeVisible();
  await name.check();
  await photo.check();
  await expect(
    dialog.getByText(/имя «fixture», а также адрес аватара/),
  ).toBeVisible();
  await dialog
    .getByRole("button", { name: "Сохранить ссылку", exact: true })
    .click();
  await expect(dialog).toBeHidden();
  await expect(page.getByText("В каталоге", { exact: true })).toBeVisible();
  expect(writes[0]).toMatchObject({
    is_public: true,
    author: "fixture",
    author_avatar_url: avatar,
  });

  await page
    .getByRole("button", { name: "Редактировать «Fixture project»" })
    .click();
  dialog = page.getByRole("dialog");
  await expect(publish()).toBeChecked();
  await publish().uncheck();
  await expect(
    dialog.getByText(/эта ссылка и данные автора будут доступны только вам/),
  ).toBeVisible();
  await dialog.getByRole("button", { name: "Сохранить изменения" }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByText("Только вам", { exact: true })).toBeVisible();
  expect(writes[1]).toMatchObject({ is_public: false });
  expect(unexpected).toEqual([]);
});

test("dashboard confirmation is optional, respects retry-after and never resends automatically", async ({
  page,
}) => {
  const { unexpected } = await installFixtures(page, baseUser);
  let requests = 0;
  await page.route("**/api/auth/confirm/resend", async (route) => {
    if (route.request().method() === "OPTIONS") return route.fallback();
    expect(route.request().method()).toBe("POST");
    requests++;
    const origin = route.request().headers().origin;
    return route.fulfill({
      status: requests === 1 ? 429 : 204,
      headers: {
        "access-control-allow-origin": origin ?? "*",
        "access-control-allow-credentials": "true",
        "access-control-expose-headers": "Retry-After",
        "Retry-After": "9",
      },
    });
  });
  await page.setViewportSize({ width: 320, height: 780 });
  await page.clock.install();
  await page.goto("/dashboard");
  const notice = page.getByRole("complementary", {
    name: "Подтверждение почты",
  });
  await expect(notice.getByText("Почта не подтверждена")).toBeVisible();
  expect(requests).toBe(0);
  await expect(
    page.getByRole("button", { name: "Новая задача", exact: true }),
  ).toBeEnabled();
  await notice
    .getByRole("button", { name: "Отправить письмо ещё раз" })
    .click();
  await expect(
    notice.getByRole("button", { name: /Повторить через [89] с/ }),
  ).toBeDisabled();
  await page.reload();
  await expect(
    notice.getByRole("button", { name: /Повторить через/ }),
  ).toBeDisabled();
  await page.clock.fastForward(10_000);
  await notice
    .getByRole("button", { name: "Отправить письмо ещё раз" })
    .click();
  await expect(notice.getByRole("status")).toContainText("Письмо запрошено");
  await expect(
    notice.getByRole("button", { name: /Повторить через/ }),
  ).toBeDisabled();
  await page.getByRole("button", { name: "Новая задача", exact: true }).click();
  await expect(
    page.getByRole("dialog", { name: "Новая задача" }),
  ).toBeVisible();
  expect(requests).toBe(2);
  expect(unexpected).toEqual([]);
});
