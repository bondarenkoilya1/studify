import { expect, test } from "@playwright/test";
import type { Route } from "@playwright/test";

const now = "2030-01-07T12:00:00Z";
const user = {
  id: 1,
  email: "fixture@example.com",
  is_email_verified: true,
  is_totp_enabled: false,
  avatar_url: null,
};
const base = {
  subject_id: 1,
  type: "other",
  description: "",
  status: "not_completed",
  priority: "medium",
  difficulty: "medium",
  estimated_time: null,
  scheduled_at: null,
  scheduled_date: null as string | null,
  deadline: null,
  deadline_date: null as string | null,
  updated_at: now,
  created_at: now,
};

function json(route: Route, value: unknown, status = 200) {
  const origin = route.request().headers().origin;
  return route.fulfill({
    json: value,
    status,
    headers: origin
      ? {
          "access-control-allow-origin": origin,
          "access-control-allow-credentials": "true",
        }
      : undefined,
  });
}

test("recovers missed work independently of deadlines and completes and undoes tasks", async ({
  page,
}) => {
  // Everything under /api is a local synthetic fixture, including writes.
  const tasks = [
    {
      ...base,
      id: 1,
      name: "Сдача сегодня",
      status: "ongoing",
      scheduled_date: "2030-01-06",
      deadline_date: "2030-01-07",
    },
    {
      ...base,
      id: 2,
      name: "Пропущен день",
      scheduled_date: "2030-01-06",
      deadline_date: "2030-01-11",
    },
    { ...base, id: 3, name: "Просроченная сдача", deadline_date: "2030-01-06" },
    {
      ...base,
      id: 4,
      name: "Пропущен день без срока",
      scheduled_date: "2030-01-05",
    },
  ];
  const patches: { id: number; values: Record<string, unknown> }[] = [];
  let rejectNext = false;
  let revision = 0;
  const unexpected: string[] = [];
  await page.route(
    (url) => url.pathname.startsWith("/api/"),
    async (route) => {
      const req = route.request();
      const path = new URL(req.url()).pathname;
      const method = req.method();
      if (method === "OPTIONS") {
        return route.fulfill({
          status: 204,
          headers: {
            "access-control-allow-origin": req.headers().origin ?? "*",
            "access-control-allow-credentials": "true",
            "access-control-allow-methods": "GET, PATCH, OPTIONS",
            "access-control-allow-headers": "content-type",
          },
        });
      }
      if (method === "GET" && path === "/api/auth/session")
        return json(route, { authenticated: true, user });
      if (method === "GET" && path === "/api/dashboard/plan") {
        const completed = tasks.filter((task) => task.status === "completed");
        const open = tasks.filter((task) => task.status !== "completed");
        const overdue = open.filter(
          (task) => task.deadline_date && task.deadline_date < "2030-01-07",
        );
        return json(route, {
          as_of: now,
          subjects: [{ id: 1, name: "Математика" }],
          tasks: open.filter((task) => !overdue.includes(task)),
          overdue_tasks: overdue,
          overdue_total: overdue.length,
          total_tasks: tasks.length,
          total_completed_tasks: completed.length,
          total_ongoing_tasks: open.filter((task) => task.status === "ongoing")
            .length,
        });
      }
      if (method === "GET" && /^\/api\/tasks\/?$/.test(path))
        return json(route, tasks);
      const match = path.match(/^\/api\/tasks\/(\d+)$/);
      const task = match && tasks.find((item) => item.id === Number(match[1]));
      if (task && method === "GET") return json(route, task);
      if (task && method === "PATCH") {
        const values = req.postDataJSON() as Record<string, unknown>;
        if (rejectNext) {
          rejectNext = false;
          return json(route, { message: "fixture failure" }, 503);
        }
        patches.push({ id: task.id, values });
        Object.assign(task, values, {
          updated_at: new Date(
            Date.parse(now) + ++revision * 1000,
          ).toISOString(),
        });
        return json(route, task);
      }
      unexpected.push(`${method} ${path}`);
      return json(route, { message: "unexpected fixture request" }, 404);
    },
  );

  await page.setViewportSize({ width: 320, height: 780 });
  await page.clock.setFixedTime(new Date(now));
  await page.goto("/dashboard");
  const today = page.getByRole("region", { name: "Сегодня", exact: true });
  const overdue = page.getByRole("region", { name: "Просрочено", exact: true });
  const missed = page.getByRole("region", { name: "Пропущенные дни работы" });
  await expect(
    today.getByRole("link", { name: /Сдача сегодня/ }),
  ).toBeVisible();
  expect(
    await today.evaluate((node) =>
      Boolean(
        node.compareDocumentPosition(document.getElementById("plan-overdue")!) &
        Node.DOCUMENT_POSITION_FOLLOWING,
      ),
    ),
  ).toBe(true);
  await expect(
    overdue.getByRole("link", { name: /Просроченная сдача/ }),
  ).toBeVisible();
  await expect(missed.getByRole("link")).toHaveCount(2);
  await expect(
    page.getByRole("heading", { name: "Статистика по всем задачам" }),
  ).toBeVisible();

  await missed
    .getByRole("button", {
      name: "Изменить день работы «Пропущен день»",
      exact: true,
    })
    .click();
  const dialog = page.getByRole("dialog", { name: "Изменить день работы" });
  await expect(dialog.getByText(/Срок сдачи не изменится/)).toContainText(
    "11 января 2030",
  );
  await dialog.getByLabel("Новый день работы").click();
  await page
    .locator('[data-slot="popover-content"] [data-day="2030-01-07"]')
    .getByRole("button")
    .click();
  rejectNext = true;
  await dialog.getByRole("button", { name: "Сохранить день работы" }).click();
  await expect(dialog.getByRole("alert")).toBeVisible();
  expect(patches).toEqual([]);
  await dialog.getByRole("button", { name: "Сохранить день работы" }).click();
  await expect(dialog).toBeHidden();
  await expect(
    today.getByRole("link", { name: /Пропущен день/ }),
  ).toContainText("Сдать: 11 янв.");
  await expect(missed.getByRole("link")).toHaveCount(1);
  expect(patches[0]).toEqual({
    id: 2,
    values: { scheduled_date: "2030-01-07" },
  });

  const finish = today.getByRole("button", {
    name: "Отметить выполненной «Сдача сегодня»",
  });
  rejectNext = true;
  await finish.click();
  await expect(finish).toBeEnabled();
  await expect(
    today.getByRole("link", { name: /Сдача сегодня/ }),
  ).toBeVisible();
  expect(patches).toHaveLength(1);
  await finish.click();
  await expect(today.getByRole("link", { name: /Сдача сегодня/ })).toHaveCount(
    0,
  );
  await page.getByRole("button", { name: "Отменить", exact: true }).click();
  await expect(
    today.getByRole("link", { name: /Сдача сегодня/ }),
  ).toBeVisible();
  expect(patches.slice(1)).toEqual([
    { id: 1, values: { status: "completed" } },
    { id: 1, values: { status: "ongoing" } },
  ]);
  expect(tasks[0]?.deadline_date).toBe("2030-01-07");
  expect(tasks[1]?.deadline_date).toBe("2030-01-11");
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth - window.innerWidth,
    ),
  ).toBeLessThanOrEqual(1);
  expect(unexpected).toEqual([]);
});
