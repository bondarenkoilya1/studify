import { expect, test } from "@playwright/test";
import type { Route } from "@playwright/test";

function fulfill(route: Route, json: unknown) {
  const origin = route.request().headers().origin;
  return route.fulfill({
    json,
    headers: origin
      ? {
          "access-control-allow-origin": origin,
          "access-control-allow-credentials": "true",
        }
      : undefined,
  });
}

test("creates separate work and submission dates, retains drafts and permits undated tasks", async ({
  page,
}) => {
  // Mock every API request. This spec never registers an account or writes to
  // a database, even if the configured API points at a running service.
  const subjects: { id: number; name: string }[] = [];
  const tasks: Record<string, unknown>[] = [];
  const submissions: Record<string, unknown>[] = [];
  const unexpected: string[] = [];
  const fakeNow = "2030-01-07T12:00:00Z";
  const user = {
    id: 1,
    email: "fixture@example.com",
    is_email_verified: false,
    is_totp_enabled: false,
    avatar_url: null,
  };
  await page.route((url) => url.pathname.startsWith("/api/"), async (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname;
    const method = req.method();
    if (method === "OPTIONS") {
      return route.fulfill({
        status: 204,
        headers: {
          "access-control-allow-origin": req.headers().origin ?? "*",
          "access-control-allow-credentials": "true",
          "access-control-allow-methods": "GET, POST, OPTIONS",
          "access-control-allow-headers": "content-type",
        },
      });
    }
    if (path === "/api/auth/session" && method === "GET") {
      return fulfill(route, { authenticated: true, user });
    }
    if (path === "/api/dashboard/plan" && method === "GET") {
      return fulfill(route, {
        subjects,
        tasks,
        total_tasks: tasks.length,
        total_completed_tasks: 0,
        total_ongoing_tasks: 0,
        overdue_tasks: [],
        overdue_total: 0,
        as_of: fakeNow,
      });
    }
    if (path === "/api/subjects" && method === "POST") {
      const subject = { ...req.postDataJSON(), id: subjects.length + 1 };
      subjects.push(subject);
      return fulfill(route, subject);
    }
    if (path === "/api/tasks" && method === "POST") {
      const values = req.postDataJSON() as Record<string, unknown>;
      submissions.push(values);
      const task = {
        ...values,
        id: tasks.length + 1,
        scheduled_at: null,
        deadline: null,
        estimated_time: values.estimated_time ?? null,
      };
      tasks.push(task);
      return fulfill(route, task);
    }
    unexpected.push(`${method} ${path}`);
    return route.fulfill({
      status: 404,
      json: { message: "Unexpected fixture request" },
    });
  });

  await page.setViewportSize({ width: 320, height: 780 });
  await page.clock.setFixedTime(new Date(fakeNow));
  await page.goto("/dashboard");
  const open = page.getByRole("button", { name: "Новая задача", exact: true });
  const form = page.getByRole("dialog", { name: "Новая задача", exact: true });
  const name = form.getByLabel("Название", { exact: true });
  const planned = form.getByLabel("Когда поработаешь?", { exact: true });
  const due = form.getByLabel("Сдать до", { exact: true });
  const today = form.getByRole("button", { name: "Сегодня", exact: true });
  const tomorrow = form.getByRole("button", { name: "Завтра", exact: true });
  const clearPlan = form.getByRole("button", { name: "Очистить день работы" });
  const clearDue = form.getByRole("button", { name: "Очистить дедлайн" });
  const save = form.getByRole("button", {
    name: "Создать задачу",
    exact: true,
  });

  await open.click();
  await expect(planned).toBeVisible();
  await expect(due).toBeVisible();
  await expect(today).toHaveAttribute("aria-pressed", "false");
  await expect(tomorrow).toHaveAttribute("aria-pressed", "false");
  await expect(form.getByLabel("Описание", { exact: true })).toBeHidden();
  await name.fill("Подготовить отчёт");
  await form.getByLabel("Название предмета").fill("Физика");
  await today.click();
  await expect(today).toHaveAttribute("aria-pressed", "true");
  await tomorrow.click();
  await expect(today).toHaveAttribute("aria-pressed", "false");
  await expect(tomorrow).toHaveAttribute("aria-pressed", "true");
  await due.click();
  await page
    .locator('[data-slot="popover-content"] [data-day="2030-01-11"]')
    .getByRole("button")
    .click();
  await expect(clearPlan).toBeVisible();
  await expect(clearDue).toBeVisible();
  await expect
    .poll(() =>
      form.evaluate((element) => element.scrollWidth - element.clientWidth),
    )
    .toBeLessThanOrEqual(1);

  await form.getByRole("button", { name: "Закрыть" }).click();
  await expect(form).toBeHidden();
  await page.reload();
  await open.click();
  await expect(name).toHaveValue("Подготовить отчёт");
  await expect(form.getByLabel("Название предмета")).toHaveValue("Физика");
  await expect(tomorrow).toHaveAttribute("aria-pressed", "true");
  await expect(due).toContainText("11 января 2030");
  await expect(clearPlan).toBeVisible();
  await expect(clearDue).toBeVisible();
  await save.click();
  await expect(form).toBeHidden();
  expect(subjects).toEqual([{ id: 1, name: "Физика" }]);
  expect(submissions[0]).toMatchObject({
    scheduled_date: "2030-01-08",
    deadline_date: "2030-01-11",
    subject_id: 1,
  });

  // The chosen dates must not leak into the next task. Both fields can also be
  // explicitly cleared again without requiring a second subject.
  await open.click();
  await expect(name).toHaveValue("");
  await expect(clearPlan).toHaveCount(0);
  await expect(clearDue).toHaveCount(0);
  await name.fill("Задача без даты");
  await tomorrow.click();
  await clearPlan.click();
  await due.click();
  await page
    .locator('[data-slot="popover-content"] [data-day="2030-01-11"]')
    .getByRole("button")
    .click();
  await clearDue.click();
  await expect(tomorrow).toHaveAttribute("aria-pressed", "false");
  await save.click();
  await expect(form).toBeHidden();
  expect(submissions[1]).toMatchObject({
    scheduled_date: null,
    deadline_date: null,
    subject_id: 1,
  });
  expect(subjects).toHaveLength(1);
  expect(unexpected).toEqual([]);
});
