import { describe, expect, it } from "vitest";
import type { Task } from "@/shared/api";
import { taskTiming, sortSubjectTasks, matchesTaskState } from "./task-timing";

const now = new Date(2026, 11, 28, 12);
const task = (id: number, patch: Partial<Task> = {}): Task => ({
  id,
  subject_id: 1,
  name: String(id),
  type: "other",
  description: "",
  scheduled_at: null,
  deadline: null,
  estimated_time: null,
  status: "not_completed",
  priority: "low",
  difficulty: "low",
  created_at: `2026-12-0${id}T12:00:00Z`,
  updated_at: "",
  ...patch,
});
describe("subject timing and sorting", () => {
  const undated = task(1);
  const completed = task(2, {
    status: "completed",
    deadline_date: "2026-12-22",
  });
  const future = task(3, {
    scheduled_date: "2026-12-30",
    deadline_date: "2027-01-03",
    priority: "high",
  });
  const overdue = task(4, { status: "ongoing", deadline_date: "2026-12-27" });
  const today = task(5, { deadline_date: "2026-12-28" });
  const missed = task(6, { scheduled_date: "2026-12-27" });
  const tasks = [undated, completed, today, missed, overdue, future];
  it("uses completion before deadline, and distinguishes missing and past work days", () => {
    expect(tasks.map((t) => taskTiming(t, now))).toEqual([
      "undated",
      "completed",
      "today",
      "missed",
      "overdue",
      "planned",
    ]);
    expect(
      taskTiming(
        task(7, {
          deadline_date: "2026-12-28",
          deadline: "2026-12-22T00:00:00Z",
        }),
        now,
      ),
    ).toBe("today");
    expect(
      taskTiming(
        task(8, { deadline: new Date(2026, 11, 28, 11).toISOString() }),
        now,
      ),
    ).toBe("overdue");
  });
  it("sorts urgency, date, work day, real priority, and creation time", () => {
    expect(sortSubjectTasks(tasks, "urgency", now).map((t) => t.id)).toEqual([
      4, 6, 5, 3, 1, 2,
    ]);
    expect(sortSubjectTasks(tasks, "deadline", now).map((t) => t.id)).toEqual([
      2, 4, 5, 3, 6, 1,
    ]);
    expect(sortSubjectTasks(tasks, "planned", now).map((t) => t.id)).toEqual([
      6, 3, 5, 4, 2, 1,
    ]);
    expect(sortSubjectTasks(tasks, "priority", now)[0]?.id).toBe(3);
    expect(sortSubjectTasks(tasks, "recent", now).map((t) => t.id)).toEqual([
      6, 5, 4, 3, 2, 1,
    ]);
    expect(tasks[0]?.id).toBe(1);
  });
  it("filters actual task status without discarding dates", () => {
    expect(
      tasks.filter((t) => matchesTaskState(t, "completed")).map((t) => t.id),
    ).toEqual([2]);
    expect(
      tasks.filter((t) => matchesTaskState(t, "ongoing")).map((t) => t.id),
    ).toEqual([4]);
    expect(tasks.filter((t) => matchesTaskState(t, "active"))).toHaveLength(5);
  });
});
