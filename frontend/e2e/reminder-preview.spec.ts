import { expect, test } from "@playwright/test";
import type { Route } from "@playwright/test";

test.use({ timezoneId: "America/New_York" });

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

test("previews the server event in device time without enabling a reminder, preserving the saved zone", async ({
  page,
}) => {
  const now = "2030-01-07T12:00:00Z";
  const user = {
    id: 1,
    email: "fixture@example.com",
    is_email_verified: false,
    is_totp_enabled: false,
    avatar_url: null,
  };
  const subject = {
    id: 1,
    user_id: 1,
    name: "Физика",
    type: "university",
    scope: "science",
    exam_type: "exam",
    exam_date: "2030-01-11T15:00:00Z",
    course: null,
    term: null,
    thumbnail_url: null,
    lecturers: null,
    files: null,
    note: null,
  };
  const task = {
    id: 1,
    subject_id: 1,
    name: "Отчёт",
    type: "other",
    description: "",
    status: "not_completed",
    priority: "medium",
    difficulty: "medium",
    estimated_time: null,
    scheduled_at: null,
    scheduled_date: "2030-01-09",
    deadline: null,
    deadline_date: "2030-01-11",
    created_at: now,
    updated_at: now,
  };
  const newZone = "America/New_York";
  const storedZone = "Europe/Moscow";
  let zone = newZone;
  let lead: number | null = null;
  let verified = false;
  const writes: unknown[] = [];
  const reads: (string | null)[] = [];
  const unexpected: string[] = [];

  await page.route(
    (url) => url.pathname.startsWith("/api/"),
    async (route) => {
      const req = route.request();
      const url = new URL(req.url());
      const path = url.pathname;
      const method = req.method();
      if (method === "OPTIONS") {
        return route.fulfill({
          status: 204,
          headers: {
            "access-control-allow-origin": req.headers().origin ?? "*",
            "access-control-allow-credentials": "true",
            "access-control-allow-methods": "GET, PUT, OPTIONS",
            "access-control-allow-headers": "content-type",
          },
        });
      }
      if (method === "GET" && path === "/api/auth/session")
        return json(route, { authenticated: true, user });
      if (method === "GET" && path === "/api/subjects/1")
        return json(route, subject);
      if (method === "GET" && path === "/api/subjects/1/tasks")
        return json(route, [task]);
      if (method === "GET" && path === "/api/subjects/attachment-quota")
        return json(route, {
          used_files: 0,
          used_bytes: 0,
          max_files: 100,
          max_bytes: 10000000,
        });
      if (path === "/api/reminders/task/1") {
        if (method === "GET") reads.push(url.searchParams.get("time_zone"));
        if (method === "PUT") {
          const input = req.postDataJSON() as {
            lead_minutes: number;
            time_zone: string;
          };
          writes.push(input);
          lead = input.lead_minutes;
          zone = input.time_zone;
        }
        const event =
          zone === storedZone ? "2030-01-11T21:00:00Z" : "2030-01-12T05:00:00Z";
        return json(route, {
          verified,
          event_at: event,
          time_zone: zone,
          lead_minutes: lead,
          send_at:
            lead === null
              ? null
              : new Date(Date.parse(event) - lead * 60000).toISOString(),
          outcome: null,
        });
      }
      if (method === "GET" && path === "/api/reminders/subject/1") {
        return json(route, {
          verified: true,
          event_at: subject.exam_date,
          time_zone: newZone,
          lead_minutes: null,
          send_at: null,
          outcome: null,
        });
      }
      unexpected.push(`${method} ${path}`);
      return route.fulfill({
        status: 404,
        json: { message: "unexpected fixture request" },
      });
    },
  );

  await page.setViewportSize({ width: 390, height: 844 });
  await page.clock.setFixedTime(new Date(now));
  await page.goto("/subjects/1");
  const taskReminder = page.getByRole("button", {
    name: "Напоминание «Отчёт»",
  });
  const dialog = page.getByRole("dialog", { name: "Напоминание по почте" });
  const save = dialog.getByRole("button", { name: "Сохранить", exact: true });
  await taskReminder.click();
  await expect(
    dialog.getByRole("link", { name: "Профиль (новая вкладка)" }),
  ).toHaveAttribute("href", "/settings/profile");
  await expect(save).toHaveCount(0);
  expect(writes).toEqual([]);

  verified = true;
  await dialog.getByRole("button", { name: "Проверить подтверждение" }).click();
  await expect(
    dialog.getByText(/After saving|После сохранения отправка/),
  ).toContainText("11 января 2030, 23:00");
  const timing = dialog.getByLabel("Когда напомнить до сдачи");
  await timing.selectOption("180");
  await expect(dialog.getByText(/После сохранения отправка/)).toContainText(
    "11 января 2030, 21:00",
  );
  await timing.selectOption("10080");
  await expect(dialog.getByText(/Выбранное время уже прошло/)).toBeVisible();
  await expect(save).toBeDisabled();
  expect(writes).toEqual([]);
  await timing.selectOption("180");
  await save.click();
  await expect(dialog.getByText(/Запланировано на/)).toContainText(
    "11 января 2030, 21:00",
  );
  expect(writes).toEqual([{ lead_minutes: 180, time_zone: newZone }]);

  // A reminder made on a different device keeps its zone, while the displayed
  // exact instant is translated to this browser's local time.
  zone = storedZone;
  lead = 60;
  await page.reload();
  await taskReminder.click();
  await expect(dialog.getByText(/Запланировано на/)).toContainText(
    "11 января 2030, 15:00",
  );
  await expect(dialog.getByText(/Часовой пояс напоминания/)).toContainText(
    storedZone,
  );
  await timing.selectOption("30");
  await expect(dialog.getByText(/После сохранения отправка/)).toContainText(
    "11 января 2030, 15:30",
  );
  await save.click();
  await expect(dialog.getByText(/Запланировано на/)).toContainText(
    "11 января 2030, 15:30",
  );
  expect(writes[1]).toEqual({ lead_minutes: 30, time_zone: storedZone });
  await dialog.getByRole("button", { name: "Закрыть" }).click();

  await page.getByRole("button", { name: "Напоминание «Физика»" }).click();
  await expect(
    dialog.getByText("Напоминание о событии предмета."),
  ).toBeVisible();
  await expect(dialog.getByLabel("Когда напомнить до события")).toBeVisible();
  await expect(dialog.getByText(/После сохранения отправка/)).toContainText(
    "11 января 2030, 09:00",
  );
  expect(reads.length).toBeGreaterThan(0);
  expect(reads.every((value) => value === newZone)).toBe(true);
  expect(unexpected).toEqual([]);
});
