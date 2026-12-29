import { describe, expect, it } from "vitest";
import { eventsByCalendarDay } from "./calendar-agenda";
import {
  calendarDayKey,
  calendarRange,
  mobileCalendarPeriod,
  moveMobileCalendarDate,
} from "./calendar-range";
import {
  subjectToCalendarEvents,
  taskToCalendarEvents,
} from "./calendar-events";
import {
  calendarEventPresentation,
  calendarEventSearch,
} from "./calendar-event-presentation";
import type { CalendarSubject, StudyPlanTask } from "@/shared/api";

const subject: CalendarSubject = {
  id: 1,
  name: "Математика",
  scope: "science",
  exam_type: "exam",
  exam_date: "2026-12-30",
};
const task: StudyPlanTask = {
  id: 1,
  subject_id: 1,
  name: "Подготовить отчёт",
  status: "not_completed",
  estimated_time: 60,
  scheduled_at: null,
  deadline: null,
  scheduled_date: "2026-12-28",
  deadline_date: "2026-12-30",
};
const period = (
  date: Date,
  view: Parameters<typeof mobileCalendarPeriod>[1],
) => {
  const { start, end } = mobileCalendarPeriod(date, view);
  return calendarRange(start, end);
};

describe("mobile calendar navigation", () => {
  it("distinguishes a rolling agenda from an aligned Monday week", () => {
    const date = new Date(2026, 11, 30, 23, 45);
    expect(period(date, "listUpcoming")).toMatchObject({
      start_date: "2026-12-30",
      end_date: "2027-01-06",
    });
    expect(period(date, "timeGridWeek")).toMatchObject({
      start_date: "2026-12-28",
      end_date: "2027-01-04",
    });
    expect(
      period(moveMobileCalendarDate(date, "timeGridWeek", 1), "timeGridWeek"),
    ).toMatchObject({
      start_date: "2027-01-04",
      end_date: "2027-01-11",
    });
  });
  it("keeps month bounds exclusive and clamps short months", () => {
    const date = new Date(2028, 0, 31);
    const next = moveMobileCalendarDate(date, "dayGridMonth", 1);
    expect(calendarDayKey(next)).toBe("2028-02-29");
    expect(period(next, "dayGridMonth")).toMatchObject({
      start_date: "2028-02-01",
      end_date: "2028-03-01",
    });
    expect(
      period(moveMobileCalendarDate(next, "dayGridMonth", -1), "dayGridMonth"),
    ).toMatchObject({
      start_date: "2028-01-01",
      end_date: "2028-02-01",
    });
  });
});

describe("mobile agenda event groups", () => {
  it("never drops crowded days; preserves separate and combined all-day events", () => {
    const tasks = [
      task,
      ...Array.from({ length: 5 }, (_, i) => ({
        ...task,
        id: i + 2,
        scheduled_date: "2026-12-28",
        deadline_date: "2026-12-28",
      })),
      { ...task, id: 7, status: "completed" as const },
    ];
    const grouped = eventsByCalendarDay(
      [
        ...subjectToCalendarEvents([subject]),
        ...taskToCalendarEvents(tasks, [subject]),
      ],
      new Date(2026, 11, 28),
      new Date(2027, 0, 1),
    );
    expect(grouped.get("2026-12-28")).toHaveLength(6);
    expect(
      grouped
        .get("2026-12-30")
        ?.map((e) => e.id)
        .toSorted(),
    ).toEqual(["subject-1", "task-1-deadline"]);
    expect(grouped.get("2026-12-29")).toEqual([]);
    expect(grouped.has("2027-01-01")).toBe(false);
  });

  it("groups a legacy planned instant into every overlapped local day and excludes midnight ends", () => {
    const tasks = [
      {
        ...task,
        id: 2,
        scheduled_date: null,
        deadline_date: null,
        scheduled_at: new Date(2026, 11, 31, 23, 30).toISOString(),
        estimated_time: 90,
      },
      {
        ...task,
        id: 3,
        scheduled_date: null,
        deadline_date: null,
        scheduled_at: new Date(2026, 11, 31, 23, 30).toISOString(),
        estimated_time: 30,
      },
      {
        ...task,
        id: 4,
        scheduled_date: null,
        deadline_date: null,
        scheduled_at: null,
        deadline: new Date(2027, 0, 1, 0).toISOString(),
      },
    ];
    const events = taskToCalendarEvents(tasks, [subject]);
    const grouped = eventsByCalendarDay(
      events,
      new Date(2026, 11, 31),
      new Date(2027, 0, 2),
    );
    expect(
      grouped
        .get("2026-12-31")
        ?.map((e) => e.id)
        .toSorted(),
    ).toEqual(["task-2-plan", "task-3-plan"]);
    expect(
      grouped
        .get("2027-01-01")
        ?.map((e) => e.id)
        .toSorted(),
    ).toEqual(["task-2-plan", "task-4-deadline"]);
    expect(
      eventsByCalendarDay(events, new Date(2027, 0, 1), new Date(2027, 0, 2))
        .get("2027-01-01")
        ?.map((e) => e.id)
        .toSorted(),
    ).toEqual(["task-2-plan", "task-4-deadline"]);
  });

  it("uses neutral backgrounds, labeled categories and semantic markers while deep links retain exact events", () => {
    const props = { subjectId: 1, taskId: 2 };
    const plan = calendarEventPresentation({ ...props, kind: "plan" });
    const deadline = calendarEventPresentation({ ...props, kind: "deadline" });
    const both = calendarEventPresentation({
      ...props,
      kind: "plan-and-deadline",
    });
    const exam = calendarEventPresentation({ subjectId: 1, examType: "exam" });
    const overdue = calendarEventPresentation({
      ...props,
      kind: "deadline",
      overdue: true,
    });
    expect(
      new Set(
        [plan, deadline, both, exam, overdue].map((e) => e.backgroundColor),
      ).size,
    ).toBe(1);
    expect(new Set([plan, deadline, both, exam].map((e) => e.label)).size).toBe(
      4,
    );
    expect(overdue.borderColor).not.toBe(plan.borderColor);
    expect(overdue.statusLabel).toBe("Просрочено");
    expect(calendarEventSearch(props)).toEqual({ task: 2, event: undefined });
    expect(calendarEventSearch({ subjectId: 1 })).toEqual({
      task: undefined,
      event: true,
    });
  });
});
