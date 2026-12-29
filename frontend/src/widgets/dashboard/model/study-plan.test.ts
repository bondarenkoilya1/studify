import { describe, expect, it } from "vitest";
import type { Task } from "@/shared/api";
import { getStudyPlan, matchesPlanFilter } from "./study-plan";

const now = new Date(2026, 11, 2, 13);
const task = (id: number, fields: Partial<Task> = {}): Task =>
  ({
    id,
    subject_id: 1,
    name: `Задача ${id}`,
    status: "not_completed",
    scheduled_date: null,
    scheduled_at: null,
    deadline_date: null,
    deadline: null,
    ...fields,
  }) as Task;

describe("getStudyPlan", () => {
  it("shows a task once, prioritizing overdue and today's commitments", () => {
    const overdue = task(1, {
      deadline_date: "2026-12-01",
      scheduled_date: "2026-12-02",
    });
    const today = task(2, {
      scheduled_date: "2026-12-02",
      deadline_date: "2026-12-04",
      status: "ongoing",
    });
    const missed = task(3, {
      scheduled_date: "2026-11-30",
      deadline_date: "2026-12-06",
    });
    const nextWeek = task(4, { deadline_date: "2026-12-07" });
    const noDate = task(5);
    const completed = task(6, {
      status: "completed",
      deadline_date: "2026-12-01",
    });
    const plan = getStudyPlan(
      [noDate, today, completed, missed, overdue, nextWeek],
      now,
    );

    expect(plan.overdue).toEqual([overdue]);
    expect(plan.today).toEqual([today]);
    expect(plan.missed).toEqual([missed]);
    expect(plan.week).toEqual([]);
    expect(plan.later).toEqual([nextWeek]);
    expect(plan.undated).toEqual([noDate]);
    expect(plan.finished).toEqual([completed]);
    expect(plan.completed).toBe(1);
    expect(plan.ongoing).toBe(1);
    expect(plan.weekStart).toEqual(new Date(2026, 10, 30));
  });

  it("prioritizes today's deadline over missed work and retains undated missed tasks", () => {
    const dueToday = task(1, {
      scheduled_date: "2026-12-01",
      deadline_date: "2026-12-02",
    });
    const missedNoDeadline = task(2, { scheduled_date: "2026-11-29" });
    const missedSoon = task(3, {
      scheduled_date: "2026-11-30",
      deadline_date: "2026-12-03",
    });
    const workToday = task(4, { scheduled_at: "2026-12-02T09:00:00" });
    const upcoming = task(5, { scheduled_date: "2026-12-04" });
    const plan = getStudyPlan(
      [upcoming, missedNoDeadline, workToday, dueToday, missedSoon],
      now,
    );

    expect(plan.today).toEqual([dueToday, workToday]);
    expect(plan.missed).toEqual([missedSoon, missedNoDeadline]);
    expect(plan.week).toEqual([upcoming]);
    expect(plan.later).toEqual([]);
  });

  it("sorts by the next date and respects legacy times and date-only deadlines", () => {
    const before = task(1, { deadline: "2026-12-02T12:00:00" });
    const laterToday = task(2, { scheduled_at: "2026-12-02T14:00:00" });
    const allDay = task(3, {
      deadline_date: "2026-12-02",
      deadline: "2026-12-02T10:00:00",
    });
    const plan = getStudyPlan([laterToday, before, allDay], now);

    expect(plan.overdue).toEqual([before]);
    expect(plan.today).toEqual([allDay, laterToday]);
  });

  it("uses explicit deadline, work day or subject order without moving tasks between groups", () => {
    const first = task(1, {
      subject_id: 2,
      scheduled_date: "2026-12-02",
      deadline_date: "2026-12-05",
    });
    const second = task(2, {
      subject_id: 1,
      scheduled_date: "2026-12-03",
      deadline_date: "2026-12-02",
    });
    const third = task(3, { subject_id: 3, scheduled_date: "2026-12-02" });
    const rows = [third, second, first];
    const subjects = new Map([
      [1, "Алгебра"],
      [2, "Физика"],
      [3, "Базы данных"],
    ]);
    expect(getStudyPlan(rows, now, "deadline", subjects).today).toEqual([
      second,
      first,
      third,
    ]);
    expect(getStudyPlan(rows, now, "scheduled", subjects).today).toEqual([
      first,
      third,
      second,
    ]);
    expect(getStudyPlan(rows, now, "subject", subjects).today).toEqual([
      second,
      third,
      first,
    ]);
    expect(rows).toEqual([third, second, first]);
  });

  it("separates completed with old deadlines and undated tasks, filters by actual status", () => {
    const old = task(1, { status: "completed", deadline_date: "2025-01-02" });
    const done = task(2, { status: "completed" });
    const active = task(3, { status: "ongoing", subject_id: 2 });
    const unstarted = task(4);
    const plan = getStudyPlan([done, active, old, unstarted], now);
    expect(plan.finished).toEqual([old, done]);
    expect(plan.overdue).toEqual([]);
    expect(plan.undated).toEqual([active, unstarted]);
    expect(
      [done, active, old, unstarted].filter((t) =>
        matchesPlanFilter(t, "active", null),
      ),
    ).toEqual([active, unstarted]);
    expect(
      [done, active, old, unstarted].filter((t) =>
        matchesPlanFilter(t, "ongoing", 2),
      ),
    ).toEqual([active]);
    expect(matchesPlanFilter(old, "completed", 2)).toBe(false);
  });
});
