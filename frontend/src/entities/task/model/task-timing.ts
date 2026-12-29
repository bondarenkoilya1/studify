import { differenceInCalendarDays, isValid, parseISO } from "date-fns";
import type { Task } from "@/shared/api";
import { getTaskDeadline, isTaskDeadlineOverdue } from "./dates";

export type TaskTiming =
  | "overdue"
  | "missed"
  | "today"
  | "planned"
  | "undated"
  | "completed";
export type TaskSort =
  | "urgency"
  | "deadline"
  | "planned"
  | "recent"
  | "priority";
export type TaskStateFilter = "all" | "active" | "completed" | "ongoing";

// Small semantic accents only: neutral surfaces carry the content.
export const TASK_TIMING = {
  overdue: {
    label: "Просрочено",
    badge: "text-[#b42318] dark:text-red-300",
    text: "text-[#b42318] dark:text-red-300",
  },
  missed: {
    label: "День работы прошёл",
    badge: "text-[#b42318] dark:text-red-300",
    text: "text-[#b42318] dark:text-red-300",
  },
  today: {
    label: "Сегодня",
    badge: "text-[#8f5600] dark:text-amber-300",
    text: "text-[#8f5600] dark:text-amber-300",
  },
  planned: {
    label: "Запланировано",
    badge: "text-[#0068cf] dark:text-blue-300",
    text: "text-[#0068cf] dark:text-blue-300",
  },
  undated: {
    label: "Без даты",
    badge: "text-muted-foreground",
    text: "text-muted-foreground",
  },
  completed: {
    label: "Выполнено",
    badge: "text-[#167345] dark:text-green-300",
    text: "text-[#167345] dark:text-green-300",
  },
} as const;

export function getTaskSchedule(
  task: Pick<Task, "scheduled_date" | "scheduled_at">,
) {
  const value = task.scheduled_date ?? task.scheduled_at;
  if (!value) return null;
  const date = parseISO(value);
  return isValid(date) ? date : null;
}

export function taskTiming(task: Task, now = new Date()): TaskTiming {
  if (task.status === "completed") return "completed";
  const deadline = getTaskDeadline(task);
  const schedule = getTaskSchedule(task);
  if (deadline && isTaskDeadlineOverdue(deadline, now)) return "overdue";
  if (
    (deadline && differenceInCalendarDays(deadline.date, now) === 0) ||
    (schedule && differenceInCalendarDays(schedule, now) === 0)
  )
    return "today";
  if (schedule && differenceInCalendarDays(schedule, now) < 0) return "missed";
  return deadline || schedule ? "planned" : "undated";
}

const urgency: Record<TaskTiming, number> = {
  overdue: 0,
  missed: 1,
  today: 2,
  planned: 3,
  undated: 4,
  completed: 5,
};
const priorities = { high: 0, medium: 1, low: 2 } as const;

function compareNumber(left: number, right: number) {
  return left === right ? 0 : left < right ? -1 : 1;
}

function recent(a: Task, b: Task) {
  return (
    (Date.parse(b.created_at) || 0) - (Date.parse(a.created_at) || 0) ||
    b.id - a.id
  );
}

function deadlineTime(task: Task) {
  const value = getTaskDeadline(task);
  if (!value) return Infinity;
  const date = new Date(value.date);
  if (value.allDay) date.setHours(23, 59, 59, 999);
  return date.getTime();
}

function scheduleTime(task: Task) {
  return getTaskSchedule(task)?.getTime() ?? Infinity;
}

export function sortSubjectTasks(
  tasks: Task[],
  sort: TaskSort,
  now = new Date(),
) {
  return tasks.toSorted((a, b) => {
    if (sort === "recent") return recent(a, b);
    if (sort === "deadline")
      return compareNumber(deadlineTime(a), deadlineTime(b)) || recent(a, b);
    if (sort === "planned")
      return compareNumber(scheduleTime(a), scheduleTime(b)) || recent(a, b);
    if (sort === "priority")
      return (
        priorities[a.priority] - priorities[b.priority] ||
        compareNumber(deadlineTime(a), deadlineTime(b)) ||
        recent(a, b)
      );
    return (
      urgency[taskTiming(a, now)] - urgency[taskTiming(b, now)] ||
      compareNumber(
        Math.min(deadlineTime(a), scheduleTime(a)),
        Math.min(deadlineTime(b), scheduleTime(b)),
      ) ||
      recent(a, b)
    );
  });
}

export function matchesTaskState(task: Task, filter: TaskStateFilter) {
  if (filter === "all") return true;
  if (filter === "active") return task.status !== "completed";
  return task.status === filter;
}
