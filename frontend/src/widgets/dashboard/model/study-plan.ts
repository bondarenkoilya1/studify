import {
  addDays,
  endOfDay,
  endOfWeek,
  isValid,
  parseISO,
  startOfDay,
  startOfWeek,
} from "date-fns";
import type { StudyPlanTask } from "@/shared/api";
import {
  getTaskDeadline,
  isTaskDeadlineOverdue,
} from "@/entities/task/model/dates";

export type PlanGroup =
  | "overdue"
  | "today"
  | "missed"
  | "week"
  | "later"
  | "undated"
  | "finished";
export type PlanSort = "next" | "deadline" | "scheduled" | "subject";
export type PlanFilter = "all" | "active" | StudyPlanTask["status"];

export const PLAN_SORT_LABELS: Record<PlanSort, string> = {
  next: "По ближайшей дате",
  deadline: "По сроку сдачи",
  scheduled: "По дню работы",
  subject: "По предмету",
};

export function matchesPlanFilter(
  task: StudyPlanTask,
  status: PlanFilter,
  subject: number | null,
) {
  return (
    (subject === null || task.subject_id === subject) &&
    (status === "all" ||
      (status === "active"
        ? task.status !== "completed"
        : task.status === status))
  );
}

function plannedTime(task: StudyPlanTask) {
  const planned = task.scheduled_date ?? task.scheduled_at;
  const date = planned ? parseISO(planned) : null;
  return date && isValid(date) ? date.getTime() : Infinity;
}

function dueTime(task: StudyPlanTask, endOfDate: boolean) {
  const deadline = getTaskDeadline(task);
  if (!deadline) return Infinity;
  return (
    endOfDate && deadline.allDay ? endOfDay(deadline.date) : deadline.date
  ).getTime();
}

function nextTime(task: StudyPlanTask, group: PlanGroup, today: number) {
  if (group === "overdue") return dueTime(task, true);
  if (group === "missed") return dueTime(task, true);
  if (group === "finished") {
    return Math.max(
      ...[plannedTime(task), dueTime(task, false)].filter(Number.isFinite),
    );
  }
  return Math.min(
    ...[plannedTime(task), dueTime(task, false)].filter(
      (date) => date >= today,
    ),
  );
}

function cmpNumber(a: number, b: number) {
  return a === b ? 0 : a < b ? -1 : 1;
}

// Date and subject sorts apply within each time group, not across urgency.
// Missing dates always sort last; a stable ID tie-breaker keeps rows predictable.
export function sortPlanTasks(
  tasks: StudyPlanTask[],
  group: PlanGroup,
  sort: PlanSort,
  subjectNames: ReadonlyMap<number, string>,
  now = new Date(),
) {
  const today = startOfDay(now).getTime();
  return tasks.toSorted((a, b) => {
    const nextA = nextTime(a, group, today);
    const nextB = nextTime(b, group, today);
    // When no specific date is requested, display the latest dated completed
    // work first. This is not the time of completion (which the API lacks).
    const next =
      group === "finished" ? cmpNumber(nextB, nextA) : cmpNumber(nextA, nextB);
    if (sort === "deadline") {
      const byDue = cmpNumber(dueTime(a, true), dueTime(b, true));
      if (byDue) return byDue;
    } else if (sort === "scheduled") {
      const byPlan = cmpNumber(plannedTime(a), plannedTime(b));
      if (byPlan) return byPlan;
    } else if (sort === "subject") {
      const bySubject = (subjectNames.get(a.subject_id) ?? "").localeCompare(
        subjectNames.get(b.subject_id) ?? "",
        "ru",
        { numeric: true, sensitivity: "base" },
      );
      if (bySubject) return bySubject;
    }
    return next || a.id - b.id;
  });
}

export function getStudyPlan(
  tasks: StudyPlanTask[],
  now = new Date(),
  sort: PlanSort = "next",
  subjectNames: ReadonlyMap<number, string> = new Map(),
) {
  const today = startOfDay(now).getTime();
  const tomorrow = startOfDay(addDays(now, 1)).getTime();
  const weekStart = startOfWeek(now, { weekStartsOn: 1 });
  const weekEnd = endOfWeek(now, { weekStartsOn: 1 });
  const groups: Record<PlanGroup, StudyPlanTask[]> = {
    overdue: [],
    today: [],
    missed: [],
    week: [],
    later: [],
    undated: [],
    finished: [],
  };
  let ongoing = 0;

  for (const task of tasks) {
    if (task.status === "completed") {
      groups.finished.push(task);
      continue;
    }
    if (task.status === "ongoing") ongoing++;

    const deadline = getTaskDeadline(task);
    if (deadline && isTaskDeadlineOverdue(deadline, now)) {
      groups.overdue.push(task);
      continue;
    }

    const planned = plannedTime(task);
    const due = dueTime(task, false);
    const next = Math.min(...[planned, due].filter((date) => date >= today));

    // Today's submission takes precedence over missed work; overdue is
    // determined by the actual deadline, never just by a missed work day.
    if (next < tomorrow) groups.today.push(task);
    else if (planned < today) groups.missed.push(task);
    else if (next <= weekEnd.getTime()) groups.week.push(task);
    else if (Number.isFinite(next)) groups.later.push(task);
    else groups.undated.push(task);
  }

  const sorted = (group: PlanGroup) =>
    sortPlanTasks(groups[group], group, sort, subjectNames, now);

  return {
    weekStart,
    weekEnd,
    overdue: sorted("overdue"),
    today: sorted("today"),
    missed: sorted("missed"),
    week: sorted("week"),
    later: sorted("later"),
    undated: sorted("undated"),
    finished: sorted("finished"),
    completed: groups.finished.length,
    ongoing,
  };
}
