import { EXAM_TYPE_LABELS } from "@/entities/subject";
import type { StudyCalendarEvent } from "./calendar-events";

const neutralSurface = "#f5f5f7";
// Category is described in text; only the small marker is colored.
const kindColors = {
  plan: {
    backgroundColor: neutralSurface,
    borderColor: "#0071e3",
    textColor: "#0068cf",
  },
  deadline: {
    backgroundColor: neutralSurface,
    borderColor: "#0071e3",
    textColor: "#0068cf",
  },
  "plan-and-deadline": {
    backgroundColor: neutralSurface,
    borderColor: "#0071e3",
    textColor: "#0068cf",
  },
  exam: {
    backgroundColor: neutralSurface,
    borderColor: "#86868b",
    textColor: "#6e6e73",
  },
  today: {
    backgroundColor: neutralSurface,
    borderColor: "#a16a08",
    textColor: "#8f5600",
  },
  overdue: {
    backgroundColor: neutralSurface,
    borderColor: "#c22b24",
    textColor: "#b42318",
  },
} as const;

const taskLabels = {
  plan: "План",
  deadline: "Срок сдачи",
  "plan-and-deadline": "План и срок сдачи",
} as const;

export const calendarLegend = [
  { label: "План / срок сдачи", ...kindColors.plan },
  { label: "Событие предмета", ...kindColors.exam },
  { label: "Сегодня", ...kindColors.today },
  { label: "Просрочено", ...kindColors.overdue },
];

export function calendarEventPresentation(
  props: StudyCalendarEvent["extendedProps"],
) {
  return {
    label: props.kind
      ? taskLabels[props.kind]
      : props.examType
        ? EXAM_TYPE_LABELS[props.examType]
        : "Событие",
    statusLabel: props.overdue
      ? "Просрочено"
      : props.pastPlan
        ? "День работы прошёл"
        : props.today
          ? "Сегодня"
          : undefined,
    ...(props.overdue || props.pastPlan
      ? kindColors.overdue
      : props.today
        ? kindColors.today
        : kindColors[props.kind ?? "exam"]),
  };
}

export function calendarEventSearch(
  props: StudyCalendarEvent["extendedProps"],
) {
  return {
    task: props.taskId,
    event: props.taskId === undefined ? true : undefined,
  };
}
