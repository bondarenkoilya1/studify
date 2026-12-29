import { createHmac, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import {
  expect,
  test,
  type APIRequestContext,
  type Locator,
  type Page,
  type Route,
} from "@playwright/test";

const mailpit = process.env.E2E_MAILPIT_URL ?? "http://localhost:8025";
const apiUrl = process.env.E2E_API_URL ?? "http://localhost:8080";
const password = "StudifyTestPassword123";

interface MailSummary {
  ID: string;
  Subject: string;
  From: { Name: string; Address: string };
  To: Array<{ Address: string }>;
}

function respondWithJSON(route: Route, json: unknown, status = 200) {
  const origin = route.request().headers().origin;
  return route.fulfill({
    status,
    headers: origin
      ? {
          "access-control-allow-origin": origin,
          "access-control-allow-credentials": "true",
        }
      : undefined,
    json,
  });
}

function unavailable(route: Route) {
  return respondWithJSON(route, { message: "temporarily unavailable" }, 503);
}

async function expectImageRestoredAfterFailure(
  page: Page,
  control: Locator,
  uploadEndpoint: string,
  storedImagePath: RegExp,
) {
  const savedImage = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGNQrGsAAAHjASC2S35aAAAAAElFTkSuQmCC",
    "base64",
  );
  const replacement = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGN4XeQCAAPtAaIsFHaoAAAAAElFTkSuQmCC",
    "base64",
  );
  const input = control.locator('input[type="file"]');
  const image = control.locator("img");
  await input.setInputFiles({
    name: "saved.png",
    mimeType: "image/png",
    buffer: savedImage,
  });
  await expect(image).toHaveAttribute("src", storedImagePath);
  await expect(input).toBeEnabled();
  const original = await image.getAttribute("src");
  if (!original) throw new Error("The saved image has no source URL");

  let finishUpload!: () => void;
  const uploading = new Promise<void>((resolve) => {
    finishUpload = resolve;
  });
  const failAfterPreview = async (route: Route) => {
    await uploading;
    await unavailable(route);
  };
  await page.route(uploadEndpoint, failAfterPreview);
  try {
    await input.setInputFiles({
      name: "replacement.png",
      mimeType: "image/png",
      buffer: replacement,
    });
    await expect(image).toHaveAttribute("src", /^blob:/);
  } finally {
    finishUpload();
  }
  await expect(image).toHaveAttribute("src", original);
  await expect
    .poll(() =>
      image.evaluate((element: HTMLImageElement) => element.naturalWidth),
    )
    .toBeGreaterThan(0);
  await page.unroute(uploadEndpoint, failAfterPreview);
}

async function register(page: Page, { fromHome = false } = {}) {
  const email = `studify-${randomUUID()}@example.com`;
  if (fromHome) {
    await page.goto("/");
    await page
      .getByRole("link", { name: "Составить свой план", exact: true })
      .click();
  } else {
    await page.goto("/register");
  }
  await page.getByLabel("Эл. почта", { exact: true }).fill(email);
  await page.getByLabel("Пароль", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Создать аккаунт" }).click();
  await expect(page).toHaveURL(/\/dashboard\/?$/);
  return email;
}

async function signIn(page: Page, email: string, loginPassword = password) {
  await page.getByLabel("Эл. почта", { exact: true }).fill(email);
  await page.getByLabel("Пароль", { exact: true }).fill(loginPassword);
  await page.getByRole("button", { name: "Войти", exact: true }).click();
}

async function downloadAccountZip(page: Page) {
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: "Скачать данные", exact: true }).click(),
  ]);
  expect(download.suggestedFilename()).toBe("studify-data.zip");
  const contents = await readFile(await download.path());
  expect(contents.subarray(0, 4)).toEqual(Buffer.from([0x50, 0x4b, 3, 4]));
  return contents;
}

async function tabTo(page: Page, target: Locator) {
  const tabKey =
    test.info().project.use.browserName === "webkit" &&
    process.platform === "darwin"
      ? "Alt+Tab"
      : "Tab";
  await expect(target).toBeVisible();
  /* oxlint-disable eslint/no-await-in-loop -- Each keystroke advances the same page's focus. */
  for (let step = 0; step < 40; step++) {
    if (await target.evaluate((element) => element === document.activeElement))
      return;
    await page.keyboard.press(tabKey);
  }
  /* oxlint-enable eslint/no-await-in-loop */
  await expect(target).toBeFocused();
}

async function emailLink(
  request: APIRequestContext,
  email: string,
  path: "confirm" | "reset-password",
) {
  const linkPattern = new RegExp(`https?://[^\\s<]+/${path}\\?token=[\\w-]+`);
  const subject =
    path === "confirm"
      ? "По учёбе · Подтвердите почту"
      : "По учёбе · Сброс пароля";
  let link: string | undefined;
  await expect
    .poll(
      async () => {
        const inbox = await request.get(`${mailpit}/api/v1/messages`);
        if (!inbox.ok()) return false;
        const { messages }: { messages: MailSummary[] } = await inbox.json();
        const summary = messages.find(
          (message) =>
            message.Subject === subject &&
            message.From.Name === "По учёбе" &&
            message.To.some(({ Address }) => Address === email),
        );
        if (!summary) return false;
        const emailResponse = await request.get(
          `${mailpit}/api/v1/message/${summary.ID}`,
        );
        if (!emailResponse.ok()) return false;
        const { Text }: { Text: string } = await emailResponse.json();
        if (!Text.includes("«По учёбе»")) return false;
        link = Text.match(linkPattern)?.[0];
        return Boolean(link);
      },
      {
        message: `Mailpit received a ${path} link for the test account`,
        timeout: 15_000,
      },
    )
    .toBe(true);
  if (!link) throw new Error(`${path} link missing from Mailpit message`);
  return link;
}

function confirmationLink(request: APIRequestContext, email: string) {
  return emailLink(request, email, "confirm");
}

function currentAuthenticatorCode(secret: string) {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  const bytes: number[] = [];
  let bits = 0;
  let buffer = 0;
  for (const char of secret.replace(/=+$/, "")) {
    const value = alphabet.indexOf(char);
    if (value < 0) throw new Error("Invalid base32 authenticator secret");
    buffer = (buffer << 5) | value;
    bits += 5;
    if (bits >= 8) {
      bits -= 8;
      bytes.push((buffer >> bits) & 0xff);
    }
  }

  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30_000)));
  const digest = createHmac("sha1", Buffer.from(bytes))
    .update(counter)
    .digest();
  const offset = digest.readUInt8(digest.length - 1) & 0x0f;
  return String(
    (digest.readUInt32BE(offset) & 0x7fffffff) % 1_000_000,
  ).padStart(6, "0");
}

test("confirms an email from a guest tab and resets the password from a signed-in tab", async ({
  page,
  browser,
  request,
}) => {
  const email = await register(page);
  const link = await confirmationLink(request, email);

  const guest = await browser.newPage({
    ignoreHTTPSErrors: test.info().project.use.ignoreHTTPSErrors,
  });
  try {
    await guest.goto(link);
    await expect(guest).toHaveURL(/\/login\?/);
    await signIn(guest, email);
    await expect(
      guest.getByRole("heading", { name: "Почта подтверждена" }),
    ).toBeVisible();

    const session = await guest.request.get(`${apiUrl}/api/auth/session`);
    expect(await session.json()).toMatchObject({
      user: { email, is_email_verified: true },
    });

    const resetRequest = await request.post(
      `${apiUrl}/api/auth/reset-password/request`,
      { data: { email } },
    );
    expect(resetRequest.ok()).toBe(true);
    const resetLink = await emailLink(request, email, "reset-password");
    const verifyEndpoint = "**/api/auth/reset-password/verify";
    await page.route(verifyEndpoint, (route) => route.abort());

    await page.goto(resetLink);
    await expect(page).toHaveURL(/\/reset-password\/?$/);
    await expect(
      page.getByText("Не удалось связаться с сервером.", {
        exact: false,
      }),
    ).toBeVisible();

    const retry = page.getByRole("button", { name: "Повторить" });
    await page.unroute(verifyEndpoint);
    await page.route(verifyEndpoint, async (route) => {
      const response = await route.fetch();
      await route.fulfill({ response, status: 503 });
    });
    await retry.click();
    await expect(
      page.getByText("Что-то пошло не так. Попробуйте ещё раз."),
    ).toBeVisible();
    await page.unroute(verifyEndpoint);
    await retry.click();

    const newPassword = "StudifyUpdatedPassword123";
    await page.getByLabel("Новый пароль", { exact: true }).fill(newPassword);
    await page
      .getByLabel("Повторите пароль", { exact: true })
      .fill(newPassword);
    await page.getByRole("button", { name: "Сменить пароль" }).click();
    await expect(
      page.getByRole("heading", { name: "Пароль изменён" }),
    ).toBeVisible();

    const revokedSession = await guest.request.get(
      `${apiUrl}/api/auth/session`,
    );
    expect(await revokedSession.json()).toMatchObject({ authenticated: false });
    await guest.goto(resetLink);
    await expect(
      guest.getByRole("heading", { name: "Ссылка недействительна" }),
    ).toBeVisible();
    await expect(guest.getByRole("button", { name: "Повторить" })).toHaveCount(
      0,
    );

    await page.getByRole("link", { name: "Войти в аккаунт" }).click();
    await expect(page).toHaveURL(/\/login\/?$/);
    await signIn(page, email, newPassword);
    await expect(page).toHaveURL(/\/subjects\/?$/);
  } finally {
    await guest.close();
  }
});

test("enables 2FA and completes the next login with an authenticator code", async ({
  page,
  browser,
  request,
  baseURL,
}) => {
  const email = await register(page);
  await page.goto(await confirmationLink(request, email));
  await expect(
    page.getByRole("heading", { name: "Почта подтверждена" }),
  ).toBeVisible();

  await page.goto("/settings/security");
  const setupResponse = page.waitForResponse(
    (response) =>
      response.request().method() === "POST" &&
      new URL(response.url()).pathname.replace(/\/$/, "") ===
        "/api/auth/totp/setup",
  );
  await page.getByRole("button", { name: "Настроить аутентификатор" }).click();
  const setup = await setupResponse;
  expect(setup.ok()).toBe(true);
  const { text_key }: { text_key: string } = await setup.json();
  await expect(
    page.getByRole("img", { name: "QR-код для настройки аутентификатора" }),
  ).toBeVisible();
  await page
    .getByLabel("Код аутентификатора", { exact: true })
    .fill(currentAuthenticatorCode(text_key));
  await page.getByRole("button", { name: "Подтвердить", exact: true }).click();
  const codes = page.getByRole("dialog", { name: "Сохраните резервные коды" });
  await expect(codes.locator("code")).toHaveCount(10);
  await codes.getByRole("button", { name: "Готово" }).click();
  await expect(
    page.getByRole("heading", {
      name: "Двухфакторная аутентификация включена",
    }),
  ).toBeVisible();

  const guest = await browser.newPage({
    ignoreHTTPSErrors: test.info().project.use.ignoreHTTPSErrors,
  });
  try {
    await guest.goto(new URL("/login", baseURL).href);
    await signIn(guest, email);
    await expect(
      guest.getByRole("heading", { name: "Подтвердите вход" }),
    ).toBeVisible();
    await guest
      .getByLabel("Код аутентификатора", { exact: true })
      .fill(currentAuthenticatorCode(text_key));
    await guest.getByRole("button", { name: "Продолжить" }).click();
    await expect(guest).toHaveURL(/\/subjects\/?$/);
  } finally {
    await guest.close();
  }
});

test("shows work and deadline days in the current month and opens the task", async ({
  page,
}) => {
  await register(page);
  await page
    .getByRole("navigation", { name: "Разделы «По учёбе»" })
    .getByRole("link", { name: "Предметы", exact: true })
    .click();
  const subjectName = "Лабораторные по физике";
  const taskName = "Подготовить отчёт";
  const now = new Date();
  const firstOfMonth = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1),
  );
  const month = firstOfMonth.toISOString().slice(0, 7);
  const plannedDate = `${month}-05`;
  const deadlineDate = `${month}-08`;
  await page.clock.setFixedTime(firstOfMonth);

  await page.getByRole("button", { name: "Добавить предмет" }).click();
  const subjectForm = page.getByRole("dialog", { name: "Новый предмет" });
  await subjectForm
    .getByRole("textbox", { name: "Название", exact: true })
    .fill(subjectName);
  await subjectForm.getByRole("button", { name: "Создать предмет" }).click();
  await page.getByRole("link", { name: new RegExp(subjectName) }).click();
  await expect(page).toHaveURL(/\/subjects\/\d+\/?$/);
  const subjectPath = new URL(page.url()).pathname;
  const subjectId = Number(subjectPath.match(/\/subjects\/(\d+)/)?.[1]);
  const historicalTask = await page.request.post(`${apiUrl}/api/tasks/`, {
    data: {
      subject_id: subjectId,
      name: "Задача из старого семестра",
      type: "other",
      status: "not_completed",
      difficulty: "medium",
      priority: "medium",
      deadline_date: "2000-01-05",
    },
  });
  expect(historicalTask.ok()).toBe(true);

  await page.getByRole("button", { name: "Новая задача" }).click();
  const taskForm = page.getByRole("dialog", { name: "Новая задача" });
  await taskForm.getByLabel("Название", { exact: true }).fill(taskName);
  const calendarPopup = page.locator('[data-slot="popover-content"]');
  async function setDate(label: string, date: string) {
    await taskForm.getByLabel(label, { exact: true }).click();
    await calendarPopup
      .locator(`[data-day="${date}"]`)
      .getByRole("button")
      .click();
    await taskForm.getByLabel("Название", { exact: true }).click();
    await expect(calendarPopup).toHaveCount(0);
  }
  await setDate("Когда поработаешь?", plannedDate);
  await setDate("Сдать до", deadlineDate);
  await taskForm.getByRole("button", { name: "Создать задачу" }).click();
  const card = page.getByRole("article", { name: taskName });
  await expect(card.getByText(/План: 5/)).toBeVisible();
  await page.clock.setFixedTime(new Date());

  const calendarResponse = page.waitForResponse(
    (response) => new URL(response.url()).pathname === "/api/calendar",
  );
  await page.getByRole("link", { name: "Календарь", exact: true }).click();
  await expect(page).toHaveURL(/\/calendar\/?$/);
  const visibleCalendar = await calendarResponse;
  expect(visibleCalendar.ok()).toBe(true);
  const range = new URL(visibleCalendar.url()).searchParams;
  expect(range.get("start_date")).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  expect(range.get("end_date")).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  const { tasks } = await visibleCalendar.json();
  expect(tasks.map((task: { name: string }) => task.name)).toEqual([taskName]);
  const calendar = page.locator(".exam-calendar");
  const planned = calendar.getByRole("link", {
    name: /План: Подготовить отчёт/,
  });
  const due = calendar.getByRole("link", {
    name: /Срок сдачи: Подготовить отчёт/,
  });
  await expect(planned).toBeVisible();
  await expect(due).toBeVisible();
  await expect(
    planned.locator("xpath=ancestor::*[@data-date][1]"),
  ).toHaveAttribute("data-date", plannedDate);
  await expect(due.locator("xpath=ancestor::*[@data-date][1]")).toHaveAttribute(
    "data-date",
    deadlineDate,
  );
  await expect(
    calendar.getByText("Задача из старого семестра", { exact: true }),
  ).toHaveCount(0);
  await due.focus();
  await due.press("Enter");
  await expect(page).toHaveURL(
    (url) => url.pathname === subjectPath && url.searchParams.has("task"),
  );
  await expect(card).toBeFocused();
  const taskUrl = page.url();

  await page.getByRole("link", { name: "План", exact: true }).click();
  const deadlineLink = page.getByRole("link", { name: /Подготовить отчёт/ });
  await expect(deadlineLink).toHaveAttribute(
    "href",
    new URL(taskUrl).pathname + new URL(taskUrl).search,
  );
  await deadlineLink.click();
  await expect(page).toHaveURL(taskUrl);
  await expect(card).toBeFocused();
  await page.reload();
  await expect(card).toBeFocused();

  const status = page.getByLabel(`Статус задачи «${taskName}»`);
  await status.selectOption("completed");
  await expect(status).toBeEnabled();
  await expect(status).toHaveValue("completed");
  await page.getByRole("link", { name: "Календарь", exact: true }).click();
  await expect(page).toHaveURL(/\/calendar\/?$/);
  await expect(calendar.getByRole("button", { name: "Сегодня" })).toBeVisible();
  await expect(planned).toHaveCount(0);
  await expect(due).toHaveCount(0);

  const otherOverdue = await Promise.all(
    Array.from({ length: 10 }, (_, index) =>
      page.request.post(`${apiUrl}/api/tasks/`, {
        data: {
          subject_id: subjectId,
          name: `Архивное задание ${index + 1}`,
          type: "other",
          status: "not_completed",
          difficulty: "medium",
          priority: "medium",
          deadline_date: `2001-01-${String(index + 1).padStart(2, "0")}`,
        },
      }),
    ),
  );
  expect(otherOverdue.every((response) => response.ok())).toBe(true);
  await page.goto("/dashboard");
  const overdue = page.getByRole("region", { name: "Просрочено" });
  await expect(overdue.getByRole("link")).toHaveCount(10);
  await expect(overdue.getByText("1–10 из 11", { exact: true })).toBeVisible();
  await overdue.getByRole("button", { name: "Дальше" }).click();
  await expect(
    overdue.getByRole("link", { name: /Архивное задание 10/ }),
  ).toBeVisible();
  await expect(overdue.getByRole("link")).toHaveCount(1);
  await expect(
    page
      .getByRole("region", { name: "Выполнено", exact: true })
      .getByRole("link", { name: /Подготовить отчёт/ }),
  ).toBeVisible();
  await expect(
    overdue.getByRole("link", { name: /Подготовить отчёт/ }),
  ).toHaveCount(0);
});

test("refreshes Today and Overdue at local midnight without navigating", async ({
  page,
}) => {
  const before = new Date("2026-12-07T23:59:59Z");
  const after = new Date("2026-12-08T00:00:00Z");
  await page.clock.install({ time: new Date("2026-12-07T23:59:00Z") });
  await page.clock.pauseAt(before);
  await page.route("**/api/auth/session", (route) =>
    respondWithJSON(route, {
      authenticated: true,
      user: { id: 1, email: "midnight@example.com" },
    }),
  );

  const taskBase = {
    status: "not_completed",
    subject_id: 1,
    scheduled_at: null,
    deadline: null,
    estimated_time: null,
  };
  const dueBefore = {
    ...taskBase,
    id: 1,
    name: "Срок до полуночи",
    deadline_date: "2026-12-07",
  };
  const dueAfter = {
    ...taskBase,
    id: 2,
    name: "Задача нового дня",
    deadline_date: "2026-12-08",
  };
  let serverTime = before;
  let refreshes = 0;
  await page.route(
    (url) => url.pathname === "/api/dashboard/plan",
    (route) => {
      refreshes++;
      const overdue =
        serverTime === before
          ? []
          : serverTime === after
            ? [dueBefore]
            : [dueBefore, dueAfter];
      return respondWithJSON(route, {
        subjects: [{ id: 1, name: "Математика" }],
        tasks: [dueBefore, dueAfter].filter((task) => !overdue.includes(task)),
        overdue_tasks: overdue,
        overdue_total: overdue.length,
        total_tasks: 2,
        total_completed_tasks: 0,
        total_ongoing_tasks: 0,
        as_of: serverTime.toISOString(),
      });
    },
  );

  await page.goto("/dashboard");
  const today = page.getByRole("region", { name: "Сегодня", exact: true });
  const overdue = page.getByRole("region", { name: "Просрочено", exact: true });
  await expect(
    today.getByRole("link", { name: /Срок до полуночи/ }),
  ).toBeVisible();
  await expect(overdue.getByRole("link")).toHaveCount(0);
  expect(refreshes).toBe(1);

  serverTime = after;
  await page.clock.runFor(1_100);
  await expect.poll(() => refreshes).toBe(2);
  await page.clock.resume();
  await expect(
    today.getByRole("link", { name: /Задача нового дня/ }),
  ).toBeVisible();
  await expect(
    today.getByRole("link", { name: /Срок до полуночи/ }),
  ).toHaveCount(0);
  await expect(
    overdue.getByRole("link", { name: /Срок до полуночи/ }),
  ).toBeVisible();
  await expect(page).toHaveURL(/\/dashboard\/?$/);

  serverTime = new Date("2026-12-09T10:00:00Z");
  await page.clock.setSystemTime(serverTime);
  await page.evaluate(() =>
    document.dispatchEvent(new Event("visibilitychange")),
  );
  await expect(
    overdue.getByRole("link", { name: /Задача нового дня/ }),
  ).toBeVisible();
  await expect(today.getByRole("link")).toHaveCount(0);
});

test("shows a long backlog in batches and keeps the disclosure focused", async ({
  page,
}) => {
  await page.route("**/api/auth/session", (route) =>
    respondWithJSON(route, {
      authenticated: true,
      user: { id: 1, email: "plan@example.test" },
    }),
  );
  await page.route(
    (url) => url.pathname === "/api/dashboard/plan",
    (route) =>
      respondWithJSON(route, {
        subjects: [{ id: 1, name: "Математика" }],
        tasks: Array.from({ length: 45 }, (_, index) => ({
          id: index + 1,
          subject_id: 1,
          name: `Задание ${index + 1}`,
          status: "not_completed",
        })),
        overdue_tasks: [],
        overdue_total: 0,
        total_tasks: 45,
        total_completed_tasks: 0,
        total_ongoing_tasks: 0,
        as_of: new Date().toISOString(),
      }),
  );
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/dashboard");
  const later = page.getByRole("region", { name: "Без даты" });
  const tasks = later.getByRole("link");
  const more = later.getByRole("button", { name: "Показать ещё" });
  await expect(tasks).toHaveCount(20);
  await expect(later).toContainText("Показано 20 из 45");
  await more.focus();
  await more.press("Enter");
  await expect(tasks).toHaveCount(40);
  await more.press("Enter");
  await expect(tasks).toHaveCount(45);
  await expect(tasks.last()).toHaveAttribute("href", "/subjects/1?task=45");
  const collapse = later.getByRole("button", { name: "Свернуть" });
  await expect(collapse).toBeFocused();
  await collapse.press("Enter");
  await expect(tasks).toHaveCount(20);
  await expect(more).toBeFocused();
});

test("classifies calendar dates in the requested zone and retains legacy instants", async ({
  page,
}) => {
  await register(page);
  const subjectResponse = await page.request.post(`${apiUrl}/api/subjects/`, {
    data: { name: "Проверка часовых поясов" },
  });
  expect(subjectResponse.ok()).toBe(true);
  const { id: subjectId } = await subjectResponse.json();
  const now = new Date();
  const todayIn = (zone: string) =>
    new Intl.DateTimeFormat("en-CA", {
      timeZone: zone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(now);
  const west = "Pacific/Pago_Pago";
  const east = "Pacific/Kiritimati";
  const deadlineDate = todayIn(west);
  expect(todayIn(east)).not.toBe(deadlineDate);
  const elapsed = new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString();
  const defaults = {
    subject_id: subjectId,
    type: "other",
    status: "not_completed",
    difficulty: "medium",
    priority: "medium",
  };
  const datedResponse = await page.request.post(`${apiUrl}/api/tasks/`, {
    data: {
      ...defaults,
      name: "Сдача до конца дня",
      deadline_date: deadlineDate,
      deadline: elapsed,
    },
  });
  expect(datedResponse.ok()).toBe(true);
  const dated = await datedResponse.json();
  const legacyResponse = await page.request.post(`${apiUrl}/api/tasks/`, {
    data: { ...defaults, name: "Сдача в точное время", deadline: elapsed },
  });
  expect(legacyResponse.ok()).toBe(true);
  const legacy = await legacyResponse.json();
  const dashboard = async (timeZone: string) => {
    const r = await page.request.get(`${apiUrl}/api/dashboard`, {
      params: { time_zone: timeZone },
    });
    expect(r.ok()).toBe(true);
    return r.json();
  };

  const western = await dashboard(west);
  expect(western.nearest_deadline_task.id).toBe(dated.id);
  expect(western.overdue_tasks.map((task: { id: number }) => task.id)).toEqual([
    legacy.id,
  ]);
  const eastern = await dashboard(east);
  expect(eastern.nearest_deadline_task).toBeNull();
  expect(
    eastern.overdue_tasks.map((task: { id: number }) => task.id).toSorted(),
  ).toEqual([dated.id, legacy.id].toSorted());

  const invalidZone = await page.request.get(`${apiUrl}/api/dashboard`, {
    params: { time_zone: "Unknown/Study" },
  });
  expect(invalidZone.status()).toBe(400);
});

test("uses theme colors and keeps the password dialog usable on mobile", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/login");
  await page
    .locator("html")
    .evaluate((element) => element.classList.add("dark"));

  await page.getByRole("button", { name: "Забыли пароль?" }).click();
  const dialog = page.getByRole("dialog", { name: "Восстановление пароля" });
  const email = dialog.getByLabel("Эл. почта");
  await expect(email).toBeVisible();
  await expect(dialog).toHaveCSS("background-color", "oklch(0.205 0 0)");
  await expect(email).toHaveCSS("background-color", "oklch(0.145 0 0)");
  expect(
    await dialog.evaluate((element) => element.scrollWidth),
  ).toBeLessThanOrEqual(390);

  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Забыли пароль?" }),
  ).toBeFocused();
});

async function expectNoHorizontalOverflow(page: Page) {
  const { contentWidth, viewportWidth } = await page.evaluate(() => ({
    contentWidth: document.documentElement.scrollWidth,
    viewportWidth: document.documentElement.clientWidth,
  }));
  expect(
    contentWidth,
    `horizontal overflow on ${new URL(page.url()).pathname}`,
  ).toBeLessThanOrEqual(viewportWidth);
}

test("opens the right home page and recovers the session across two tabs", async ({
  page,
  browserName,
  request,
}) => {
  await page.setViewportSize({ width: 320, height: 780 });
  await page.goto("/");
  await expect(
    page.getByRole("heading", {
      name: "Что сдавать и когда готовиться — в одном учебном плане",
    }),
  ).toBeVisible();
  await expect(
    page.getByRole("region", { name: "Пример учебной недели" }),
  ).toBeVisible();
  await expectNoHorizontalOverflow(page);

  const linkTab =
    browserName === "webkit" && process.platform === "darwin"
      ? "Alt+Tab"
      : "Tab";
  await page.keyboard.press(linkTab);
  const skip = page.getByRole("link", { name: "К основному содержимому" });
  await expect(skip).toBeFocused();
  await skip.press("Enter");
  await expect(page.getByRole("main")).toBeFocused();

  await page
    .getByRole("link", { name: "Составить свой план", exact: true })
    .click();
  await expect(
    page.getByRole("heading", { name: "Создать аккаунт" }),
  ).toBeVisible();
  await expectNoHorizontalOverflow(page);

  const email = await register(page);
  await page.goto("/");
  await expect(page).toHaveURL(/\/dashboard\/?$/);
  await expect(
    page.getByRole("heading", { name: "План", exact: true }),
  ).toBeVisible();

  await test.step("retry a temporary refresh failure", async () => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.context().clearCookies({ name: "access_token" });
    const sessionEndpoint = "**/api/auth/session";
    await page.route(sessionEndpoint, unavailable);
    const navigation = page.getByRole("navigation", {
      name: "Разделы «По учёбе»",
    });
    await navigation
      .getByRole("link", { name: "Предметы", exact: true })
      .click();
    await expect(
      page.getByText("Не удалось обновить сессию. Попробуйте ещё раз."),
    ).toBeVisible();
    await expect(page).toHaveURL(/\/subjects\/?$/);
    await page.unroute(sessionEndpoint, unavailable);
    await page.getByRole("button", { name: "Повторить", exact: true }).click();
    await expect(
      page.getByRole("heading", { name: "Предметы", exact: true }),
    ).toBeVisible();
  });

  const secondTab = await page.context().newPage();
  try {
    await test.step("keep both tabs signed in after concurrent rotation", async () => {
      await secondTab.goto(new URL("/subjects", page.url()).href);
      const accountName = `Меню аккаунта ${email}`;
      await expect(
        secondTab.getByRole("button", { name: accountName }),
      ).toBeVisible();

      const context = page.context();
      await context.clearCookies({ name: "access_token" });
      const refreshCookie = (await context.cookies(apiUrl)).find(
        ({ name }) => name === "refresh_token",
      );
      if (!refreshCookie)
        throw new Error("The signed-in browser has no refresh cookie");
      const cookie = `${refreshCookie.name}=${refreshCookie.value}`;
      const sessionEndpoint = "**/api/auth/session";
      let releaseBothTabs!: () => void;
      const bothTabs = new Promise<void>((resolve) => {
        releaseBothTabs = resolve;
      });
      const statuses: number[] = [];
      let requests = 0;
      const rotateTogether = async (route: Route) => {
        const requestNumber = ++requests;
        if (requestNumber > 2) return route.continue();
        const headers = await route.request().allHeaders();
        if (requestNumber === 2) releaseBothTabs();
        await bothTabs;
        // WebKit omits the Cookie header from intercepted browser requests.
        const response = await request.get(route.request().url(), {
          headers: { ...headers, cookie },
        });
        statuses.push(response.status());
        await route.fulfill({ response });
      };
      await context.route(sessionEndpoint, rotateTogether);
      await Promise.all([page.reload(), secondTab.reload()]);
      await Promise.all(
        [page, secondTab].map(async (tab) => {
          await expect(
            tab.getByRole("heading", { name: "Предметы", exact: true }),
          ).toBeVisible();
          await expect(
            tab.getByRole("button", { name: accountName }),
          ).toBeVisible();
        }),
      );
      expect(statuses.toSorted()).toEqual([200, 409]);
      await context.unroute(sessionEndpoint, rotateTogether);
    });
  } finally {
    await secondTab.close();
  }

  await test.step("sign in again after losing the rotation response", async () => {
    const context = page.context();
    await context.clearCookies({ name: "access_token" });
    const refresh = (await context.cookies(apiUrl)).find(
      ({ name }) => name === "refresh_token",
    );
    if (!refresh) throw new Error("Missing refresh cookie");

    // A separate HTTP client receives the new cookies, leaving the browser
    // with the spent token, as if the response was dropped after commit.
    const rotated = await request.get(`${apiUrl}/api/auth/session`, {
      headers: { cookie: `${refresh.name}=${refresh.value}` },
    });
    expect(await rotated.json()).toMatchObject({ authenticated: true });
    await page.goto("/dashboard");
    await page.getByRole("link", { name: "Войти заново" }).click();
    await signIn(page, email);
    await expect(page).toHaveURL(/\/subjects\/?$/);
  });

  await test.step("return to sign-in when the session is gone", async () => {
    const revoked = await page.request.delete(`${apiUrl}/api/auth/sessions/`);
    expect(revoked.status()).toBe(204);
    const navigation = page.getByRole("navigation", {
      name: "Разделы «По учёбе»",
    });
    await navigation.getByRole("link", { name: "План", exact: true }).click();
    await expect(page).toHaveURL(/\/login\/?$/);
    await expect(
      page.getByText("Сессия завершилась. Войдите снова."),
    ).toBeVisible();
  });
});

test("keeps navigation and long content usable at 320, 390 and 768 pixels", async ({
  page,
  browserName,
}) => {
  const email = await register(page);
  const subjectName = "Длинноеназвание".repeat(7).slice(0, 100);
  const taskName = "Продолжительнаязадача".repeat(7);
  const description = "Проверить формулы и записать вопросы. ".repeat(3).trim();
  const subjectResponse = await page.request.post(`${apiUrl}/api/subjects/`, {
    data: { name: subjectName },
  });
  expect(subjectResponse.ok()).toBe(true);
  const { id: subjectId } = await subjectResponse.json();

  const taskResponse = await page.request.post(`${apiUrl}/api/tasks/`, {
    data: {
      subject_id: subjectId,
      name: taskName,
      description,
      type: "other",
      status: "not_completed",
      difficulty: "medium",
      priority: "medium",
      deadline_date: "2000-01-01",
    },
  });
  expect(taskResponse.ok()).toBe(true);

  await page.setViewportSize({ width: 320, height: 780 });
  await page.goto("/subjects");
  const navigation = page.getByRole("navigation", {
    name: "Разделы «По учёбе»",
  });
  const subjectsLink = navigation.getByRole("link", { name: "Предметы" });
  const dashboardLink = navigation.getByRole("link", { name: "План" });
  await expect(subjectsLink).toHaveAttribute("aria-current", "page");
  await expect(
    navigation.getByRole("link", { name: "Календарь" }),
  ).toBeVisible();
  await expect(
    navigation.getByRole("link", { name: "Поиск", exact: true }),
  ).toBeVisible();
  await expect(
    navigation.getByRole("link", { name: "Ссылки и материалы" }),
  ).toHaveCount(0);
  await expectNoHorizontalOverflow(page);

  await dashboardLink.focus();
  await expect(dashboardLink).toBeFocused();
  const linkTab =
    browserName === "webkit" && process.platform === "darwin"
      ? "Alt+Tab"
      : "Tab";
  await page.keyboard.press(linkTab);
  await expect(subjectsLink).toBeFocused();
  await dashboardLink.focus();
  await dashboardLink.press("Enter");
  await expect(page).toHaveURL(/\/dashboard\/?$/);
  await expect(navigation).toBeVisible();
  await expect(dashboardLink).toHaveAttribute("aria-current", "page");

  const profile = page.getByRole("button", { name: `Меню аккаунта ${email}` });
  await expect(profile).toBeVisible();
  await expect(profile).not.toContainText(email, { useInnerText: true });
  await profile.focus();
  await profile.press("Enter");
  const account = page.getByRole("dialog", { name: "Настройки аккаунта" });
  await expect(account.getByText(email, { exact: true })).toBeVisible();
  await expect(account.getByRole("link", { name: "Профиль" })).toBeFocused();
  await expect(
    account.getByRole("link", { name: "Ссылки и материалы" }),
  ).toBeVisible();
  await expectNoHorizontalOverflow(page);
  await page.keyboard.press("Escape");
  await expect(profile).toBeFocused();

  await page.goto("/settings");
  await expect(page).toHaveURL(/\/settings\/profile\/?$/);
  await expect(
    page.getByRole("heading", { name: "Настройки профиля" }),
  ).toBeVisible();
  await test.step("restore the saved avatar and cover after a failed upload", async () => {
    await expectImageRestoredAfterFailure(
      page,
      page.getByRole("button", { name: `Аватар ${email}`, exact: true }),
      "**/api/users/me/avatar",
      /\/static\/users\//,
    );
    await page.goto("/subjects");
    await expectImageRestoredAfterFailure(
      page,
      page.getByRole("button", { name: subjectName, exact: true }),
      `**/api/subjects/${subjectId}/thumbnail`,
      /\/static\/thumbnails\//,
    );
  });

  await test.step("toggle a short description that wraps past two lines on mobile", async () => {
    await page.goto(`/subjects/${subjectId}`);
    const taskCard = page.getByRole("article", { name: taskName, exact: true });
    const text = taskCard.getByText(description, { exact: true });
    const show = taskCard.getByRole("button", {
      name: "Подробнее",
      exact: true,
    });
    const hide = taskCard.getByRole("button", {
      name: "Свернуть",
      exact: true,
    });
    const isClipped = () =>
      text.evaluate((element) => element.scrollHeight > element.clientHeight);
    await expect(show).toBeVisible();
    await expect.poll(isClipped).toBe(true);
    await show.click();
    await expect(hide).toHaveAttribute("aria-expanded", "true");
    await expect.poll(isClipped).toBe(false);
    await hide.click();
    await expect(show).toHaveAttribute("aria-expanded", "false");
    await expect.poll(isClipped).toBe(true);

    await page.setViewportSize({ width: 1440, height: 960 });
    await expect(show).toHaveCount(0);
    await expect.poll(isClipped).toBe(false);
    await page.setViewportSize({ width: 320, height: 780 });
    await expect(show).toBeVisible();
  });

  const screens = [
    ["/subjects", "Предметы"],
    [`/subjects/${subjectId}`, subjectName],
    ["/dashboard", "План"],
    ["/calendar", "Календарь"],
    ["/search", "Поиск"],
    ["/share", "Ссылки и материалы"],
    ["/settings/profile", "Настройки"],
    ["/settings/security", "Настройки"],
    ["/settings/sessions", "Настройки"],
  ] as const;

  /* oxlint-disable eslint/no-await-in-loop -- Each viewport and route reuses the same browser page. */
  for (const width of [320, 390, 768]) {
    await page.setViewportSize({ width, height: 960 });
    for (const [path, heading] of screens) {
      await page.goto(path);
      await expect(
        page.getByRole("heading", { level: 1, name: heading, exact: true }),
      ).toBeVisible();
      await expectNoHorizontalOverflow(page);
    }
  }
  /* oxlint-enable eslint/no-await-in-loop */

  await page.setViewportSize({ width: 1440, height: 960 });
  await page.goto("/dashboard");
  await expect(
    page.getByRole("button", { name: "Открыть навигацию" }),
  ).toBeHidden();
  await expect(dashboardLink).toHaveAttribute("aria-current", "page");
  await expect(profile.getByText(email, { exact: true })).toBeVisible();
});

test("completes the first study session and recovers task drafts on mobile", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await register(page, { fromHome: true });

  const newTask = page.getByRole("button", {
    name: "Новая задача",
    exact: true,
  });
  const form = page.getByRole("dialog", { name: "Новая задача", exact: true });
  const name = form.getByLabel("Название", { exact: true });
  const details = form.getByRole("button", {
    name: "Дополнительные параметры",
  });
  const draftName = "Разобрать материалы";
  const draftNote = "Прочитать главу и составить список вопросов.";
  const todayDate = new Date().toISOString().slice(0, 10);
  const lecturer = "Ирина Орлова";

  await test.step("create and open the first dated task from the weekly plan", async () => {
    const firstTask = "Сдать первую работу";
    const firstSubject = "Математика";
    const due = new Date(todayDate);
    const lastDayOfWeek = due.getUTCDay() === 0;
    if (!lastDayOfWeek) due.setUTCDate(due.getUTCDate() + 1);
    const dueDate = due.toISOString().slice(0, 10);
    const deadline = form.getByLabel("Сдать до", { exact: true });
    const saveTask = form.getByRole("button", {
      name: "Создать задачу",
      exact: true,
    });
    const subjectName = form.getByLabel("Название предмета", { exact: true });
    await expect(
      page.getByRole("heading", { name: "Добавьте первую задачу" }),
    ).toBeVisible();
    await expect(page.getByRole("region", { name: "Просрочено" })).toBeHidden();
    await expectNoHorizontalOverflow(page);
    await newTask.click();
    await expect(
      form.getByRole("button", { name: "Добавить предмет" }),
    ).toHaveCount(0);
    await name.fill(firstTask);
    await saveTask.click();
    await expect(subjectName).toHaveAccessibleDescription(
      "Укажите название предмета",
    );
    await subjectName.fill(firstSubject);
    await deadline.click();
    await page
      .locator('[data-slot="popover-content"]')
      .locator(`[data-day="${dueDate}"]`)
      .getByRole("button")
      .click();
    await expectNoHorizontalOverflow(page);

    const tasksEndpoint = "**/api/tasks";
    const failCreateTask = (route: Route) =>
      route.request().method() === "POST"
        ? unavailable(route)
        : route.continue();
    await page.route(tasksEndpoint, failCreateTask);
    await saveTask.click();
    await expect(form.getByRole("alert")).toContainText(
      "На сервере произошла ошибка",
    );
    const subjectSelect = form.getByLabel("Предмет", { exact: true });
    const firstSubjectOption = subjectSelect.getByRole("option", {
      name: firstSubject,
      exact: true,
    });
    await expect(firstSubjectOption).toHaveCount(1);
    const firstSubjectId = await firstSubjectOption.getAttribute("value");
    expect(firstSubjectId).toMatch(/^\d+$/);
    await expect(subjectSelect).toHaveValue(firstSubjectId!);
    await expect(name).toHaveValue(firstTask);
    await expect(
      form.getByRole("button", { name: "Очистить дедлайн" }),
    ).toBeVisible();
    await page.unroute(tasksEndpoint, failCreateTask);

    await page.reload();
    await newTask.click();
    await expect(name).toHaveValue(firstTask);
    await expect(subjectSelect).toHaveValue(firstSubjectId!);
    await expect(
      form.getByRole("button", { name: "Очистить дедлайн" }),
    ).toBeVisible();
    await saveTask.click();
    await expect(form).toBeHidden();
    const plannedTask = page
      .getByRole("region", { name: lastDayOfWeek ? "Сегодня" : "На неделе" })
      .getByRole("link", { name: new RegExp(firstTask) });
    await expect(plannedTask).toContainText(firstSubject);
    await expect(plannedTask.locator("time")).toHaveAttribute(
      "datetime",
      dueDate,
    );
    await expect(
      page.getByRole("heading", { name: "Добавьте первую задачу" }),
    ).toBeHidden();
    await plannedTask.click();
    await expect(page).toHaveURL(
      new RegExp(`/subjects/${firstSubjectId}\\?task=\\d+`),
    );
    const firstCard = page.getByRole("article", {
      name: firstTask,
      exact: true,
    });
    await expect(firstCard).toBeFocused();
    await page.reload();
    await expect(firstCard).toBeFocused();
    await page.goBack();
    await expect(plannedTask).toBeVisible();
  });

  await newTask.click();
  await expect(form.getByLabel("Описание", { exact: true })).toBeHidden();
  await name.fill(draftName);
  await details.click();
  await form.getByLabel("Описание", { exact: true }).fill(draftNote);
  await page.keyboard.press("Escape");
  await expect(form).toBeHidden();

  await page.reload();
  await newTask.click();
  await expect(name).toHaveValue(draftName);
  await details.click();
  await expect(form.getByLabel("Описание", { exact: true })).toHaveValue(
    draftNote,
  );

  await form.getByRole("button", { name: "Добавить предмет" }).click();
  const subjectDialog = page.getByRole("dialog", {
    name: "Новый предмет",
    exact: true,
  });
  await subjectDialog
    .getByRole("textbox", { name: "Название", exact: true })
    .fill("Физика");
  await subjectDialog.getByLabel("Курс", { exact: true }).selectOption("2");
  await subjectDialog.getByLabel("Семестр", { exact: true }).selectOption("3");
  await subjectDialog.getByLabel("Тип события").selectOption("credit");
  await subjectDialog.getByLabel("Дата события", { exact: true }).click();
  await page
    .locator('[data-slot="popover-content"]')
    .locator(`[data-day="${todayDate}"]`)
    .getByRole("button")
    .click();
  await subjectDialog
    .getByRole("button", { name: "Добавить преподавателя" })
    .click();
  const lecturerField = subjectDialog.getByLabel("Имя преподавателя");
  await expect(lecturerField).toHaveCount(1);
  await lecturerField.fill(lecturer);
  await subjectDialog.getByText("Личный", { exact: true }).click();
  await expect(subjectDialog.getByLabel("Курс", { exact: true })).toHaveCount(
    0,
  );
  await expect(lecturerField).toHaveCount(0);
  await subjectDialog.getByText("Университет", { exact: true }).click();
  await expect(lecturerField).toHaveValue(lecturer);
  await expect(subjectDialog.getByLabel("Курс", { exact: true })).toHaveValue(
    "2",
  );
  await subjectDialog
    .getByRole("button", { name: "Создать предмет", exact: true })
    .click();

  const subject = form.getByLabel("Предмет", { exact: true });
  await expect(subject).toHaveValue(/^\d+$/);
  await expect(subject).not.toHaveValue("0");
  await expect(name).toHaveValue(draftName);
  const description = form.getByLabel("Описание", { exact: true });
  const taskType = form.getByLabel("Тип", { exact: true });
  const time = form.getByLabel("Примерное время (минуты)");
  await taskType.selectOption("project");
  await time.fill("35");
  const subjectId = await subject.inputValue();
  const saveTask = form.getByRole("button", {
    name: "Создать задачу",
    exact: true,
  });
  const tasksEndpoint = "**/api/tasks";
  const failCreateTask = (route: Route) =>
    route.request().method() === "POST" ? unavailable(route) : route.continue();
  await page.route(tasksEndpoint, failCreateTask);
  await saveTask.click();
  await expect(form.getByRole("alert")).toContainText(
    "На сервере произошла ошибка",
  );
  await expect(name).toHaveValue(draftName);
  await expect(subject).toHaveValue(subjectId);
  await expect(description).toHaveValue(draftNote);
  await expect(taskType).toHaveValue("project");
  await expect(time).toHaveValue("35");
  await page.unroute(tasksEndpoint, failCreateTask);
  await saveTask.click();
  await expect(form).toBeHidden();

  const later = page.getByRole("region", { name: "Без даты" });
  const savedTask = later.getByRole("link", { name: /Разобрать материалы/ });
  await expect(savedTask).toHaveCount(1);
  await savedTask.scrollIntoViewIfNeeded();
  await expect(savedTask).toBeInViewport();
  await expect(savedTask).toContainText("Физика");
  await expect(savedTask).toContainText("Без даты");
  await expectNoHorizontalOverflow(page);
  await page.reload();
  await savedTask.click();
  const task = page.getByRole("article", { name: draftName, exact: true });
  await expect(task).toBeFocused();
  await expect(page.getByText(draftNote, { exact: true })).toBeVisible();

  await test.step("keep university details and draft changes when changing subject type", async () => {
    const subjectApi = `${apiUrl}/api/subjects/${subjectId}`;
    const before = await page.request.get(subjectApi);
    expect(before.ok()).toBe(true);
    const stored = await before.json();
    expect(stored).toMatchObject({
      type: "university",
      course: 2,
      term: 3,
      exam_type: "credit",
      lecturers: [{ name: lecturer, position: "lecturer" }],
    });
    expect(stored.exam_date).toMatch(new RegExp(`^${todayDate}T`));

    const openEditor = page.getByRole("button", {
      name: "Редактировать предмет",
    });
    const edit = page.getByRole("dialog", { name: "Редактирование предмета" });
    const noteField = edit.getByLabel("Заметка");
    const save = edit.getByRole("button", { name: "Сохранить изменения" });
    const note = "Материалы для самостоятельной работы";

    await openEditor.click();
    await edit.getByText("Личный", { exact: true }).click();
    await expect(edit.getByLabel("Курс", { exact: true })).toHaveCount(0);
    await expect(edit.getByLabel("Семестр", { exact: true })).toHaveCount(0);
    await expect(edit.getByLabel("Дата события")).toHaveCount(0);
    await expect(edit.getByLabel("Имя преподавателя")).toHaveCount(0);
    await noteField.fill(note);
    const endpoint = new URL(subjectApi).pathname;
    const matchesSubject = (url: URL) => url.pathname === endpoint;
    const failSubjectEdit = (route: Route) =>
      route.request().method() === "PATCH"
        ? unavailable(route)
        : route.continue();
    await page.route(matchesSubject, failSubjectEdit);
    await save.click();
    await expect(edit.getByRole("alert")).toContainText(
      "На сервере произошла ошибка",
    );
    await expect(noteField).toHaveValue(note);
    await expect(edit.getByRole("radio", { name: "Личный" })).toBeChecked();
    await page.unroute(matchesSubject, failSubjectEdit);
    await save.click();
    await expect(edit).toBeHidden();

    const personal = await page.request.get(subjectApi);
    expect(personal.ok()).toBe(true);
    expect(await personal.json()).toMatchObject({
      type: "personal",
      note,
      course: 2,
      term: 3,
      exam_type: "credit",
      exam_date: stored.exam_date,
      lecturers: stored.lecturers,
    });
    await expect(
      page.getByRole("region", { name: "Событие предмета" }),
    ).toBeVisible();

    await openEditor.click();
    await edit.getByText("Университет", { exact: true }).click();
    await expect(edit.getByLabel("Курс", { exact: true })).toHaveValue("2");
    await expect(edit.getByLabel("Семестр", { exact: true })).toHaveValue("3");
    await expect(edit.getByLabel("Тип события")).toHaveValue("credit");
    await expect(
      edit.getByRole("button", { name: "Очистить дату события" }),
    ).toBeVisible();
    await expect(edit.getByLabel("Имя преподавателя")).toHaveValue(lecturer);
    await save.click();
    await expect(edit).toBeHidden();
    const university = await page.request.get(subjectApi);
    expect(await university.json()).toMatchObject({
      type: "university",
      note,
      exam_date: stored.exam_date,
      lecturers: stored.lecturers,
    });
  });

  await test.step("keep changes after a failed edit", async () => {
    await task
      .getByRole("button", { name: `Редактировать задачу «${draftName}»` })
      .click();
    const edit = page.getByRole("dialog", { name: "Редактирование задачи" });
    const note = edit.getByLabel("Описание", { exact: true });
    const updatedNote = "Записать вопросы к следующему занятию.";
    await note.fill(updatedNote);
    const save = edit.getByRole("button", { name: "Сохранить изменения" });
    const taskEndpoint = /\/api\/tasks\/\d+$/;
    const failEdit = (route: Route) =>
      route.request().method() === "PATCH"
        ? unavailable(route)
        : route.continue();
    await page.route(taskEndpoint, failEdit);
    await save.click();
    await expect(edit.getByRole("alert")).toContainText(
      "На сервере произошла ошибка",
    );
    await expect(note).toHaveValue(updatedNote);
    await page.unroute(taskEndpoint, failEdit);
    await save.click();
    await expect(edit).toBeHidden();
    await expect(task.getByText(updatedNote, { exact: true })).toBeVisible();
  });

  await test.step("delete only the confirmed attachment and refresh the quota", async () => {
    await page.getByRole("tab", { name: /^Материалы/ }).click();
    const materials = page.getByRole("complementary", {
      name: "Материалы курса",
    });
    const quota = materials.getByRole("status");
    const upload = materials.locator('input[type="file"]');
    const first = "Первая лекция.txt";
    const second = "Вторая лекция.txt";
    await expect(quota).toContainText("осталось 100 из 100 файлов");
    const addFile = materials.getByRole("button", {
      name: /Добавить файл|Загружаем/,
    });
    await tabTo(page, addFile);
    let finishUpload!: () => void;
    const uploading = new Promise<void>((resolve) => {
      finishUpload = resolve;
    });
    const uploadEndpoint = /\/api\/subjects\/\d+\/file$/;
    const pauseUpload = async (route: Route) => {
      await uploading;
      await route.continue();
    };
    await page.route(uploadEndpoint, pauseUpload);
    try {
      const chooser = page.waitForEvent("filechooser");
      await page.keyboard.press("Enter");
      await (
        await chooser
      ).setFiles({
        name: first,
        mimeType: "text/plain",
        buffer: Buffer.from("Первая лекция\n"),
      });
      await expect(addFile).toHaveText("Загружаем…");
      await expect(addFile).toBeFocused();
    } finally {
      finishUpload();
    }
    await expect(quota).toContainText("осталось 99 из 100 файлов");
    await expect(addFile).toBeFocused();
    await expect(addFile).toBeEnabled();
    await page.unroute(uploadEndpoint, pauseUpload);
    await upload.setInputFiles({
      name: second,
      mimeType: "text/plain",
      buffer: Buffer.from("Вторая лекция\n"),
    });
    await expect(quota).toContainText("осталось 98 из 100 файлов");

    const firstFile = materials.getByRole("link", { name: /Первая лекция/ });
    const downloadUrl = await firstFile.getAttribute("href");
    if (!downloadUrl) throw new Error("The attachment has no download URL");
    const remove = materials.getByRole("button", {
      name: `Удалить файл «${first}»`,
    });
    const confirm = page.getByRole("dialog", { name: "Удалить файл?" });
    await remove.click();
    await expect(confirm).toContainText(first);
    await confirm.getByRole("button", { name: "Отмена" }).click();
    await expect(firstFile).toBeVisible();
    await expect(quota).toContainText("осталось 98 из 100 файлов");

    await remove.click();
    await confirm.getByRole("button", { name: "Удалить", exact: true }).click();
    await expect(firstFile).toHaveCount(0);
    await expect(
      materials.getByRole("link", { name: /Вторая лекция/ }),
    ).toBeVisible();
    await expect(quota).toContainText("осталось 99 из 100 файлов");
    expect((await page.request.get(downloadUrl)).status()).toBe(404);
  });

  await page.goto("/dashboard");
  const todayName = "Проверить конспект";
  await test.step("create a task with a due date using the keyboard", async () => {
    await tabTo(page, newTask);
    await page.keyboard.press("Enter");
    await expect(name).toBeFocused();
    await expect(name).toHaveValue("");
    await page.keyboard.insertText(todayName);
    await tabTo(page, subject);
    await subject.selectOption(subjectId);
    const deadline = form.getByLabel("Сдать до", { exact: true });
    await tabTo(page, deadline);
    await page.keyboard.press("Enter");
    const datePicker = page.locator('[data-slot="popover-content"]');
    const day = datePicker
      .locator(`[data-day="${todayDate}"]`)
      .getByRole("button");
    await tabTo(page, day);
    await page.keyboard.press("Enter");
    await expect(datePicker).toHaveCount(0);
    await expect(deadline).toBeFocused();
    await tabTo(page, saveTask);
    await page.keyboard.press("Enter");
    await expect(form).toBeHidden();
    await expect(newTask).toBeFocused();
  });
  const today = page.getByRole("region", { name: "Сегодня", exact: true });
  await expect(
    today.getByRole("link", { name: /Проверить конспект/ }),
  ).toBeVisible();

  await page.goto("/calendar");
  const list = page.getByRole("button", { name: "Список", exact: true });
  await expect(list).toHaveAttribute("aria-pressed", "true");
  const due = page.getByRole("link", {
    name: /Срок сдачи:.*Проверить конспект/,
  });
  await expect(due).toBeVisible();
  await expectNoHorizontalOverflow(page);
  await page.getByRole("button", { name: "Следующий период" }).click();
  await expect(due).toBeHidden();
  await page.getByRole("button", { name: "Сегодня", exact: true }).click();
  await expect(due).toBeVisible();
  const month = page.getByRole("button", { name: "Месяц", exact: true });
  await month.click();
  await expect(month).toHaveAttribute("aria-pressed", "true");
  await expect(due.locator("xpath=ancestor::*[@data-date][1]")).toHaveAttribute(
    "data-date",
    todayDate,
  );
  await list.click();
  await expect(due).toBeVisible();
  await due.click();
  await expect(
    page.getByRole("article", { name: todayName, exact: true }),
  ).toBeFocused();

  await test.step("restore the filtered deadline order after opening a task and going back", async () => {
    const base = {
      subject_id: Number(subjectId),
      type: "project",
      status: "ongoing",
      difficulty: "medium",
      priority: "medium",
    };
    const nearer = "Проект с близким сроком";
    const farther = "Проект с поздним сроком";
    const first = await page.request.post(`${apiUrl}/api/tasks/`, {
      data: { ...base, name: nearer, deadline_date: todayDate },
    });
    expect(first.status()).toBe(201);
    const { id: nearestId } = await first.json();
    const second = await page.request.post(`${apiUrl}/api/tasks/`, {
      data: {
        ...base,
        name: farther,
        deadline: new Date(Date.now() + 7 * 86400_000).toISOString(),
      },
    });
    expect(second.status()).toBe(201);

    await page.reload();
    const projectFilter = page.getByRole("button", { name: /^Проект/ });
    await projectFilter.click();
    const headings = page
      .getByRole("region", { name: "Задачи предмета" })
      .getByRole("heading", { level: 3 });
    await page.getByLabel("Сортировка", { exact: true }).selectOption("recent");
    await expect(headings).toHaveText([farther, nearer, draftName]);
    await page
      .getByLabel("Сортировка", { exact: true })
      .selectOption("deadline");
    await expect(page).toHaveURL(
      (url) =>
        url.searchParams.get("type") === "project" &&
        url.searchParams.get("sort") === "deadline",
    );
    const filteredUrl = page.url();
    const expectedOrder = [nearer, farther, draftName];
    await expect(headings).toHaveText(expectedOrder);
    await expectNoHorizontalOverflow(page);

    await page.reload();
    await expect(projectFilter).toHaveAttribute("aria-pressed", "true");
    await expect(headings).toHaveText(expectedOrder);
    const taskUrl = new URL(filteredUrl);
    taskUrl.searchParams.set("task", String(nearestId));
    await page.goto(taskUrl.href);
    await expect(
      page.getByRole("article", { name: nearer, exact: true }),
    ).toBeFocused();
    await expect(headings).toHaveText(expectedOrder);
    await page.goBack();
    await expect(page).toHaveURL(filteredUrl);
    await expect(headings).toHaveText(expectedOrder);

    await page.setViewportSize({ width: 1440, height: 960 });
    await expect(headings).toHaveText(expectedOrder);
    await expectNoHorizontalOverflow(page);
    await page.getByLabel("Сортировка", { exact: true }).selectOption("recent");
    await expect(headings).toHaveText([farther, nearer, draftName]);
  });
});

test("searches and sorts owned study work, then edits its reminder and reopens the task after sign-in", async ({
  page,
  browser,
  request,
}) => {
  const email = await register(page);
  await page.goto(await confirmationLink(request, email));
  await expect(
    page.getByRole("heading", { name: "Почта подтверждена" }),
  ).toBeVisible();

  await test.step("download an empty account on a mobile viewport", async () => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/settings/profile");
    const archive = await downloadAccountZip(page);
    expect(archive.includes("profile.json")).toBe(true);
    expect(archive.includes("attachments.json")).toBe(true);
    expect(archive.includes("assets/files/")).toBe(false);
    await expectNoHorizontalOverflow(page);
  });

  const subjectResponse = await page.request.post(`${apiUrl}/api/subjects/`, {
    data: {
      name: "Практическая физика",
      exam_date: new Date(Date.now() + 86400_000).toISOString(),
    },
  });
  expect(subjectResponse.ok()).toBe(true);
  const { id: subject } = await subjectResponse.json();
  const titles = ["Расчёт тока", "Расчёт нагрузки", "Расчёт в архиве"];
  const taskResponses = await Promise.all(
    titles.map((name, index) =>
      page.request.post(`${apiUrl}/api/tasks/`, {
        data: {
          subject_id: subject,
          name,
          type: "other",
          status: index === 2 ? "completed" : "ongoing",
          difficulty: "medium",
          priority: "medium",
          deadline: new Date(
            Date.now() + (index + 1) * 86400_000,
          ).toISOString(),
        },
      }),
    ),
  );
  expect(taskResponses.every((response) => response.ok())).toBe(true);
  const { id: task } = await taskResponses[0]!.json();

  const moreTasks = Array.from({ length: 24 }, (_, index) => ({
    subject_id: subject,
    name: `Расчёт серии ${String(index + 1).padStart(2, "0")}`,
    type: "other",
    status: "ongoing",
    difficulty: "medium",
    priority: "medium",
    deadline: new Date(Date.now() + 4 * 86400_000).toISOString(),
  }));
  const extraResponses = await Promise.all(
    moreTasks.map((data) =>
      page.request.post(`${apiUrl}/api/tasks/`, { data }),
    ),
  );
  expect(extraResponses.every((response) => response.ok())).toBe(true);

  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(
    "/search?q=123456789&kind=bad&status=bad&due=bad&sort=bad&page=-1",
  );
  await expect(page.getByLabel("Название или описание")).toHaveValue(
    "123456789",
  );
  await expect(
    page.getByText("Ничего не найдено.", { exact: false }),
  ).toBeVisible();
  await page.goto(`/search?subject=${subject}`);
  await page.getByRole("button", { name: /^Фильтры/ }).click();
  await page.getByLabel("Название или описание").fill("РАСЧЁТ");
  await page.getByLabel("Статус задачи").selectOption("ongoing");
  await page.getByLabel("Срок сдачи").selectOption("week");
  await page.getByLabel("Сортировка").selectOption("due");
  await page.getByRole("button", { name: "Найти", exact: true }).click();
  const results = page.getByRole("region", { name: "Результаты поиска" });
  await expect(results.getByRole("link")).toHaveCount(25);
  await expect(results.getByRole("link").first()).toContainText(titles[0]!);
  await expect(results.getByRole("link", { name: /в архиве/ })).toHaveCount(0);
  await expectNoHorizontalOverflow(page);
  const firstPageUrl = page.url();
  expect(Object.fromEntries(new URL(firstPageUrl).searchParams)).toMatchObject({
    q: "РАСЧЁТ",
    kind: "task",
    subject: String(subject),
    status: "ongoing",
    due: "week",
    sort: "due",
  });
  await results.getByRole("button", { name: "Дальше" }).click();
  await expect(page).toHaveURL((url) => url.searchParams.get("page") === "2");
  await expect(results.getByRole("link")).toHaveCount(1);
  const secondResult = await results
    .getByRole("link")
    .first()
    .getAttribute("href");
  await page.reload();
  await page.getByRole("button", { name: /^Фильтры/ }).click();
  await expect(page.getByLabel("Название или описание")).toHaveValue("РАСЧЁТ");
  await expect(page.getByLabel("Предмет", { exact: true })).toHaveValue(
    String(subject),
  );
  await expect(page.getByLabel("Статус задачи")).toHaveValue("ongoing");
  await expect(page.getByLabel("Срок сдачи")).toHaveValue("week");
  await expect(page.getByLabel("Сортировка")).toHaveValue("due");
  await expect(results.getByText("Страница 2", { exact: true })).toBeVisible();
  await expect(results.getByRole("link").first()).toHaveAttribute(
    "href",
    secondResult!,
  );
  await page.goBack();
  await expect(page).toHaveURL(firstPageUrl);
  await expect(results.getByRole("link")).toHaveCount(25);
  await page.getByRole("button", { name: "Сбросить", exact: true }).click();
  await expect(page).toHaveURL((url) => !url.search);
  await expect(page.getByLabel("Название или описание")).toHaveValue("");
  await page.goBack();
  await expect(page).toHaveURL(firstPageUrl);
  await expect(results.getByRole("link")).toHaveCount(25);
  await results.getByRole("link").first().click();

  const taskUrl = `/subjects/${subject}?task=${task}`;
  await expect(page).toHaveURL((url) => url.pathname + url.search === taskUrl);
  const card = page.getByRole("article", { name: titles[0], exact: true });
  await expect(card).toBeFocused();
  const reminder = card.getByRole("button", {
    name: `Напоминание «${titles[0]}»`,
  });
  const dialog = page.getByRole("dialog", { name: "Напоминание по почте" });
  await reminder.click();
  const timing = dialog.getByLabel("Когда напомнить до сдачи");
  await timing.selectOption("30");
  await dialog.getByRole("button", { name: "Сохранить", exact: true }).click();
  await expect(dialog.getByText(/Запланировано на/)).toBeVisible();
  await page.reload();
  await reminder.click();
  await expect(timing).toHaveValue("30");
  await dialog.getByRole("button", { name: "Выключить напоминание" }).click();
  await expect(
    dialog.getByRole("button", { name: "Выключить напоминание" }),
  ).toBeHidden();

  const guest = await browser.newPage({
    ignoreHTTPSErrors: test.info().project.use.ignoreHTTPSErrors,
  });
  try {
    const sharedTask = new URL(taskUrl, page.url());
    sharedTask.searchParams.set("type", "other");
    sharedTask.searchParams.set("sort", "deadline");
    await guest.goto(sharedTask.href);
    await expect(guest).toHaveURL(/\/login\?/);
    await test.step("correct an invalid email and sign in using the keyboard", async () => {
      const address = guest.getByLabel("Эл. почта", { exact: true });
      const secret = guest.getByLabel("Пароль", { exact: true });
      await tabTo(guest, address);
      await guest.keyboard.type("invalid-address");
      await tabTo(guest, secret);
      await guest.keyboard.type(password);
      await guest.keyboard.press("Enter");
      await expect(address).toBeFocused();
      await expect(address).toHaveAttribute("aria-invalid", "true");
      await expect(address).toHaveAccessibleDescription(
        "Укажите корректный адрес почты.",
      );
      await guest.keyboard.press("ControlOrMeta+A");
      await guest.keyboard.type(email);
      await tabTo(
        guest,
        guest.getByRole("button", { name: "Войти", exact: true }),
      );
      await guest.keyboard.press("Enter");
    });
    await expect(guest).toHaveURL(
      (url) =>
        url.pathname === sharedTask.pathname &&
        url.searchParams.get("task") === String(task) &&
        url.searchParams.get("type") === "other" &&
        url.searchParams.get("sort") === "deadline",
    );
    await expect(guest.getByLabel("Сортировка", { exact: true })).toHaveValue(
      "deadline",
    );
    await expect(
      guest.getByRole("article", { name: titles[0], exact: true }),
    ).toBeFocused();
    await guest.goto(
      new URL(`/subjects/${subject}?event=true`, page.url()).href,
    );
    await expect(
      guest.getByRole("region", { name: "Событие предмета" }),
    ).toBeFocused();
    await test.step("export and delete the account across browser sessions", async () => {
      const fixtureBody = "Archive test attachment from Studify";
      const asset = await page.request.post(
        `${apiUrl}/api/subjects/${subject}/file`,
        {
          multipart: {
            file: {
              name: "export.txt",
              mimeType: "text/plain",
              buffer: Buffer.from(fixtureBody),
            },
          },
        },
      );
      expect(asset.ok()).toBe(true);
      const { file_url: fileUrl } = await asset.json();
      expect((await guest.request.get(`${apiUrl}${fileUrl}`)).ok()).toBe(true);

      await page.setViewportSize({ width: 1440, height: 900 });
      await page.goto("/settings/profile");
      const archive = await downloadAccountZip(page);
      expect(archive.includes(`assets${fileUrl.replace("/static", "")}`)).toBe(
        true,
      );
      expect(archive.includes(fixtureBody)).toBe(true);

      const mirror = await page.context().newPage();
      try {
        await mirror.goto("/settings/profile");
        await expect(
          mirror.getByRole("heading", { name: "Данные аккаунта" }),
        ).toBeVisible();

        await page.setViewportSize({ width: 390, height: 844 });
        await page
          .getByRole("button", { name: "Удалить аккаунт", exact: true })
          .click();
        const removal = page.getByRole("dialog", { name: "Удалить аккаунт?" });
        await expect(removal).toBeVisible();
        await expectNoHorizontalOverflow(page);
        await removal
          .getByRole("button", { name: "Отмена", exact: true })
          .click();
        await expect(removal).toBeHidden();

        await page
          .getByRole("button", { name: "Удалить аккаунт", exact: true })
          .click();
        const currentPassword = removal.getByLabel("Текущий пароль", {
          exact: true,
        });
        const confirm = removal.getByRole("button", {
          name: "Удалить навсегда",
        });
        await currentPassword.fill("wrong password");
        await confirm.click();
        await expect(currentPassword).toHaveAccessibleDescription(
          "Неверный текущий пароль.",
        );

        const failDelete = (route: Route) =>
          route.request().method() === "DELETE"
            ? unavailable(route)
            : route.fallback();
        await page.route("**/api/users/me", failDelete);
        await currentPassword.fill(password);
        await confirm.click();
        await expect(removal.getByRole("alert")).toContainText(
          "произошла ошибка",
        );
        await expect(currentPassword).toHaveValue(password);
        await page.unroute("**/api/users/me", failDelete);
        await confirm.click();

        await expect(page).toHaveURL(/\/login\/?$/);
        await expect(mirror).toHaveURL(/\/login\/?$/);
        expect((await guest.request.get(`${apiUrl}${fileUrl}`)).status()).toBe(
          401,
        );
        expect(
          (await guest.request.get(`${apiUrl}/api/users/me/export`)).status(),
        ).toBe(401);
        await guest.reload();
        await expect(guest).toHaveURL(/\/login\?/);
      } finally {
        await mirror.close();
      }
    });
  } finally {
    await guest.close();
  }
});

test("offers the owner's saved project after a URL conflict", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const saved = {
    id: 32,
    user_id: 1,
    name: "Мои конспекты",
    author: "Студент",
    author_avatar_url: "",
    url: "https://example.test/lecture",
    is_public: false,
  };
  await page.route("**/api/auth/session", (route) =>
    respondWithJSON(route, {
      authenticated: true,
      user: { id: 1, email: "notes@example.test" },
    }),
  );
  await page.route("**/api/shared-projects/catalog", (route) =>
    respondWithJSON(route, {
      items: [
        {
          ...saved,
          id: 54,
          user_id: 2,
          name: "Лекция",
          author: "Автор",
          is_public: true,
          publisher_count: 2,
        },
      ],
      next_before: null,
    }),
  );
  let addedElsewhere = false;
  await page.route("**/api/shared-projects", (route) => {
    if (route.request().method() === "POST") {
      addedElsewhere = true;
      return respondWithJSON(
        route,
        {
          code: "shared_project_url_exists",
          message: "you already saved this URL",
        },
        409,
      );
    }
    return respondWithJSON(route, addedElsewhere ? [saved] : []);
  });
  await page.goto("/share");
  await expect(page.getByText("Поделились: 2")).toBeVisible();
  await page.getByRole("button", { name: "Добавить ссылку" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Название", { exact: true }).fill("Повтор");
  await dialog.getByLabel("Ссылка на проект / материалы").fill(saved.url);
  await dialog.getByRole("button", { name: "Сохранить ссылку" }).click();
  await expect(
    dialog.getByText("Эта ссылка уже сохранена у вас."),
  ).toBeVisible();
  await expect(
    dialog.getByRole("link", { name: "Открыть ссылку" }),
  ).toHaveAttribute("href", saved.url);
  await dialog
    .getByRole("button", { name: "Редактировать сохранённое" })
    .click();
  await expect(dialog.getByLabel("Название", { exact: true })).toHaveValue(
    saved.name,
  );
  await expect(dialog.getByLabel("Опубликовать в каталоге")).not.toBeChecked();
  await expectNoHorizontalOverflow(page);
});

test("keeps email and avatar private by default and waits for external photo consent", async ({
  page,
}) => {
  const local = "/static/users/26c15f91-1756-4be7-b4b5-4ea6732dbe11.webp";
  const external = "https://images.example.test/photo.png";
  const photoHeaders: Array<Record<string, string>> = [];
  const image = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4z8AAAAMBAQDJ/pLvAAAAAElFTkSuQmCC",
    "base64",
  );
  await page.setViewportSize({ width: 390, height: 844 });
  await page.route("**/api/auth/session", (route) =>
    respondWithJSON(route, {
      authenticated: true,
      user: { id: 1, email: "private-name@example.test", avatar_url: local },
    }),
  );
  await page.route("**" + local, (route) =>
    route.fulfill({ body: image, contentType: "image/png" }),
  );
  await page.route(external, async (route) => {
    photoHeaders.push(await route.request().allHeaders());
    await route.fulfill({
      body: image,
      contentType: "image/png",
      headers: { "access-control-allow-origin": "*" },
    });
  });
  const published = {
    id: 2,
    user_id: 2,
    name: "Лекция",
    url: "https://example.test/lecture",
    author: "Автор",
    author_avatar_url: external,
    is_public: true,
    publisher_count: 1,
  };
  await page.route("**/api/shared-projects/catalog", (route) =>
    respondWithJSON(route, { items: [published], next_before: null }),
  );
  let submitted: Record<string, unknown> | undefined;
  await page.route("**/api/shared-projects", (route) => {
    if (route.request().method() === "POST") {
      submitted = route.request().postDataJSON();
      return respondWithJSON(route, { ...submitted, id: 1, user_id: 1 }, 201);
    }
    return respondWithJSON(route, []);
  });
  await page.goto("/share");
  const button = page.getByRole("button", {
    name: "Загрузить аватар с images.example.test",
  });
  await expect(button).toBeVisible();
  await expectNoHorizontalOverflow(page);
  expect(photoHeaders).toHaveLength(0);
  await button.click();
  await expect.poll(() => photoHeaders.length).toBe(1);
  expect(photoHeaders[0].referer).toBeUndefined();
  expect(photoHeaders[0].cookie).toBeUndefined();
  await page.getByRole("button", { name: "Добавить ссылку" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.locator("#use-profile-name")).not.toBeChecked();
  await expect(dialog.locator("#use-profile-avatar")).not.toBeChecked();
  await expect(dialog.getByLabel("Опубликовать в каталоге")).not.toBeChecked();
  await dialog.getByLabel("Название", { exact: true }).fill("Конспект");
  await dialog
    .getByLabel("Ссылка на проект / материалы")
    .fill("https://example.test/paper");
  await dialog.getByLabel("Опубликовать в каталоге").check();
  await dialog.getByRole("button", { name: "Сохранить ссылку" }).click();
  await expect
    .poll(() => submitted)
    .toMatchObject({
      author: "Студент",
      author_avatar_url: "",
      is_public: true,
    });
  expect(JSON.stringify(submitted)).not.toContain("private-name");
});

test("pilot follows a delivered reminder and removes the exported account", async ({
  page,
  request,
}) => {
  test.skip(
    process.env.E2E_PILOT !== "1",
    "Requires an isolated Mailpit inbox",
  );
  test.setTimeout(90_000);
  const email = await register(page);
  await page.goto(await confirmationLink(request, email));
  await expect(
    page.getByRole("heading", { name: "Почта подтверждена" }),
  ).toBeVisible();

  const subjectResponse = await page.request.post(`${apiUrl}/api/subjects/`, {
    data: { name: "Физика" },
  });
  expect(subjectResponse.ok()).toBe(true);
  const { id: subject } = await subjectResponse.json();
  await test.step("mobile plan keeps the submission date when work is moved and completed", async () => {
    await page.setViewportSize({ width: 390, height: 844 });
    // Use a single deterministic future month to exercise both the date
    // pickers and the seven-day mobile agenda, including at a month boundary.
    const now = new Date();
    const first = new Date(
      Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 2, 1, 12),
    );
    const month = first.toISOString().slice(0, 7);
    const [work, moved, due] = ["02", "03", "05"].map(
      (day) => month + "-" + day,
    );
    await page.clock.setFixedTime(first);
    await page.goto("/dashboard");
    const title = "Конспект по оптике";
    await page
      .getByRole("button", { name: "Новая задача", exact: true })
      .click();
    const form = page.getByRole("dialog", { name: "Новая задача" });
    await form.getByLabel("Название", { exact: true }).fill(title);
    await form
      .getByLabel("Предмет", { exact: true })
      .selectOption(String(subject));
    const chooseDate = async (control: Locator, day: string) => {
      // The previous popover stays mounted briefly while its exit animation runs.
      await expect(page.locator('[data-slot="popover-content"]')).toHaveCount(
        0,
      );
      await control.click();
      await page
        .locator(`[data-slot="popover-content"] [data-day="${day}"]`)
        .getByRole("button")
        .click();
    };
    await chooseDate(
      form.getByLabel("Когда поработаешь?", { exact: true }),
      work,
    );
    await chooseDate(form.getByLabel("Сдать до", { exact: true }), due);
    const created = page.waitForResponse(
      (response) =>
        response.request().method() === "POST" &&
        /^\/api\/tasks\/?$/.test(new URL(response.url()).pathname),
    );
    await form
      .getByRole("button", { name: "Создать задачу", exact: true })
      .click();
    const response = await created;
    expect(response.status()).toBe(201);
    const { id } = await response.json();
    const item = page.getByRole("link", { name: new RegExp(title) });
    await expect(item.locator("time")).toHaveCount(2);
    await expect(item.locator(`time[datetime="${work}"]`)).toBeVisible();
    await expect(item.locator(`time[datetime="${due}"]`)).toBeVisible();
    await page.goto("/calendar");
    const event = (day: string) =>
      page
        .locator(`section[data-date="${day}"]`)
        .getByRole("link", { name: new RegExp(title) });
    await expect(event(work)).toContainText("План:");
    await expect(event(due)).toContainText("Срок сдачи:");

    await page.goto("/dashboard");
    const move = async (name: string, day: string, timed = false) => {
      await page
        .getByRole("button", {
          name: `Изменить день работы «${name}»`,
          exact: true,
        })
        .click();
      const dialog = page.getByRole("dialog", { name: "Изменить день работы" });
      if (timed)
        await expect(
          dialog.getByText(
            "Новый день работы сохранится без указания времени.",
          ),
        ).toBeVisible();
      await chooseDate(dialog.getByLabel("Новый день работы"), day);
      await dialog
        .getByRole("button", { name: "Сохранить день работы" })
        .click();
      await expect(dialog).toBeHidden();
    };
    await move(title, moved);
    await page.reload();
    await expect(item.locator(`time[datetime="${moved}"]`)).toBeVisible();
    await expect(item.locator(`time[datetime="${due}"]`)).toBeVisible();
    await page.goto("/calendar");
    await expect(event(moved)).toContainText("План:");
    await expect(event(due)).toContainText("Срок сдачи:");
    await expect(event(work)).toHaveCount(0);
    await page.goto("/dashboard");
    const completed = page.waitForResponse(
      (r) =>
        r.request().method() === "PATCH" &&
        new URL(r.url()).pathname === `/api/tasks/${id}`,
    );
    await page
      .getByRole("button", {
        name: `Отметить выполненной «${title}»`,
        exact: true,
      })
      .click();
    const saved = await completed;
    expect(saved.ok()).toBe(true);
    expect(saved.request().postDataJSON()).toEqual({ status: "completed" });
    await page.reload();
    await expect(
      page
        .getByRole("region", { name: "Выполнено", exact: true })
        .getByRole("link", { name: new RegExp(title) }),
    ).toBeVisible();
    await expect(
      page
        .locator(
          '[data-task-status="ongoing"],[data-task-status="not_completed"]',
        )
        .getByRole("link", { name: new RegExp(title) }),
    ).toHaveCount(0);
    const readTask = async (task: number) => {
      const result = await page.request.get(`${apiUrl}/api/tasks/${task}`);
      expect(result.ok()).toBe(true);
      return result.json();
    };
    expect(await readTask(id)).toMatchObject({
      scheduled_date: moved,
      deadline_date: due,
      status: "completed",
    });

    const legacy = "Разобрать задачу к семинару";
    const timestamp = due + "T18:45:00Z";
    const timed = await page.request.post(`${apiUrl}/api/tasks/`, {
      data: {
        subject_id: subject,
        name: legacy,
        type: "other",
        status: "ongoing",
        priority: "medium",
        difficulty: "medium",
        scheduled_at: work + "T11:30:00Z",
        deadline: timestamp,
      },
    });
    expect(timed.status()).toBe(201);
    const legacyId = (await timed.json()).id;
    await page.reload();
    await move(legacy, moved, true);
    const rescheduled = await readTask(legacyId);
    expect(rescheduled).toMatchObject({
      scheduled_at: null,
      scheduled_date: moved,
      deadline_date: null,
      status: "ongoing",
    });
    expect(Date.parse(rescheduled.deadline)).toBe(Date.parse(timestamp));
    await page.clock.setFixedTime(new Date());
    await expectNoHorizontalOverflow(page);
  });

  const name = "Подготовить отчёт";
  const deadline = new Date(Date.now() + 315_000).toISOString();
  const taskResponse = await page.request.post(`${apiUrl}/api/tasks/`, {
    data: {
      subject_id: subject,
      name,
      deadline,
      type: "other",
      status: "ongoing",
      difficulty: "medium",
      priority: "medium",
    },
  });
  expect(taskResponse.ok()).toBe(true);
  const { id: task } = await taskResponse.json();
  const calendar = await page.request.get(`${apiUrl}/api/calendar`, {
    params: {
      start_date: deadline.slice(0, 10),
      end_date: new Date(Date.parse(deadline) + 86400_000)
        .toISOString()
        .slice(0, 10),
      time_zone: "UTC",
    },
  });
  expect((await calendar.json()).tasks).toContainEqual(
    expect.objectContaining({ id: task, name }),
  );
  const reminder = await page.request.put(
    `${apiUrl}/api/reminders/task/${task}`,
    {
      data: { lead_minutes: 5, time_zone: "UTC" },
    },
  );
  expect(reminder.ok()).toBe(true);

  const expected = new URL(`/subjects/${subject}?task=${task}`, page.url())
    .href;
  await expect
    .poll(
      async () => {
        const inbox = await request.get(`${mailpit}/api/v1/messages`);
        const { messages }: { messages: MailSummary[] } = await inbox.json();
        const item = messages.find(
          (m) =>
            m.Subject === "По учёбе · Приближается срок сдачи задачи" &&
            m.From.Name === "По учёбе" &&
            m.To.some((to) => to.Address === email),
        );
        if (!item) return "";
        const message = await request.get(
          `${mailpit}/api/v1/message/${item.ID}`,
        );
        const { Text }: { Text: string } = await message.json();
        if (!Text.includes("«По учёбе»")) return "";
        return (
          Text.match(/https?:\/\/[^\s]+\/subjects\/\d+\?task=\d+/)?.[0] ?? ""
        );
      },
      { timeout: 40_000, intervals: [1000] },
    )
    .toBe(expected);
  await page.goto(expected);
  await expect(page.getByRole("article", { name, exact: true })).toBeFocused();
  await page.goto("/settings/profile");
  expect((await downloadAccountZip(page)).includes("profile.json")).toBe(true);
  await page
    .getByRole("button", { name: "Удалить аккаунт", exact: true })
    .click();
  const dialog = page.getByRole("dialog", { name: "Удалить аккаунт?" });
  await dialog.getByLabel("Текущий пароль", { exact: true }).fill(password);
  await dialog.getByRole("button", { name: "Удалить навсегда" }).click();
  await expect(page).toHaveURL(/\/login\/?$/);
  expect(
    (await page.request.get(`${apiUrl}/api/users/me/export`)).status(),
  ).toBe(401);
});
