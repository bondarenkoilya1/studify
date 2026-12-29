import { Link } from "@tanstack/react-router";
import {
  CalendarDays,
  CalendarClock,
  CheckCircle2,
  ChevronRight,
  Circle,
  Clock3,
  Flag,
  Inbox,
  Sun,
  TriangleAlert,
  type LucideIcon,
} from "lucide-react";
import type { ReactNode } from "react";
import type { StudyPlanTask } from "@/shared/api";
import { cn } from "@/shared/lib/cn";
import { formatStudyDate } from "@/shared/lib/study-date";
import type { PlanGroup } from "../model/study-plan";
import { PlanTaskActions } from "./plan-task-actions";

// Only the small symbol carries the timing color. Sections and lists share
// one neutral surface, so red/green never turn an entire panel into a signal.
const themes: Record<
  PlanGroup,
  { icon: LucideIcon; indicator: string; description: string }
> = {
  today: {
    icon: Sun,
    indicator: "text-[#946200] dark:text-amber-300",
    description: "Поработать или сдать сегодня",
  },
  overdue: {
    icon: TriangleAlert,
    indicator: "text-[#b42318] dark:text-red-300",
    description: "Срок сдачи уже прошёл",
  },
  missed: {
    icon: CalendarClock,
    indicator: "text-[#946200] dark:text-amber-300",
    description: "Можно перенести день работы",
  },
  week: {
    icon: CalendarDays,
    indicator: "text-[#0066cc] dark:text-[#66a7ff]",
    description: "До конца этой недели",
  },
  later: {
    icon: CalendarDays,
    indicator: "text-[#0066cc] dark:text-[#66a7ff]",
    description: "Даты после этой недели",
  },
  undated: {
    icon: Inbox,
    indicator: "text-[#6e6e73] dark:text-[#a1a1a6]",
    description: "Ещё не назначены даты",
  },
  finished: {
    icon: CheckCircle2,
    indicator: "text-[#24773b] dark:text-green-300",
    description: "Отмечено выполненным",
  },
};

const statusThemes = {
  not_completed: {
    label: "Не начато",
    icon: Circle,
    style: "text-[#6e6e73] dark:text-[#a1a1a6]",
  },
  ongoing: {
    label: "В процессе",
    icon: Clock3,
    style: "text-[#0066cc] dark:text-[#66a7ff]",
  },
  completed: {
    label: "Выполнено",
    icon: CheckCircle2,
    style: "text-[#24773b] dark:text-green-300",
  },
} as const;

function TaskDates({ task, group }: { task: StudyPlanTask; group: PlanGroup }) {
  const plan = task.scheduled_date ?? task.scheduled_at;
  const due = task.deadline_date ?? task.deadline;
  return (
    <span className="flex flex-wrap gap-x-3 gap-y-0.5 text-xs leading-5 text-muted-foreground">
      {plan && (
        <span className="inline-flex items-center gap-1">
          <CalendarDays aria-hidden="true" className="size-3 shrink-0" />
          План:{" "}
          <time dateTime={plan}>
            {formatStudyDate(
              plan,
              task.scheduled_date ? "d MMM yyyy" : "d MMM yyyy, HH:mm",
            )}
          </time>
        </span>
      )}
      {due && (
        <span className="inline-flex items-center gap-1">
          <Flag
            aria-hidden="true"
            className={cn(
              "size-3 shrink-0",
              group === "overdue" && "text-[#b42318] dark:text-red-300",
            )}
          />
          Сдать:{" "}
          <time dateTime={due}>
            {formatStudyDate(
              due,
              task.deadline_date ? "d MMM yyyy" : "d MMM yyyy, HH:mm",
            )}
          </time>
        </span>
      )}
      {!plan && !due && <span>Без даты</span>}
    </span>
  );
}

function PlanTaskRow({
  task,
  group,
  subject,
}: {
  task: StudyPlanTask;
  group: PlanGroup;
  subject: string;
}) {
  const status = statusThemes[task.status];
  const StateIcon = status.icon;
  const completed = task.status === "completed";
  return (
    <li
      data-plan-task={task.id}
      data-task-status={task.status}
      className="group/row flex min-w-0 flex-col gap-1 py-2.5 sm:gap-1.5 sm:py-3.5 md:flex-row md:items-center md:gap-3 lg:flex-col lg:items-stretch xl:flex-row xl:items-center"
    >
      <Link
        to="/subjects/$id"
        params={{ id: task.subject_id }}
        search={{ task: task.id }}
        className="relative flex min-h-11 min-w-0 flex-1 items-start gap-2.5 rounded-lg text-left outline-offset-4 focus-visible:outline-2 focus-visible:outline-[#0066cc]"
      >
        <StateIcon
          aria-hidden="true"
          className={cn("mt-0.5 size-[18px] shrink-0", status.style)}
        />
        <span className="min-w-0 flex-1 space-y-0.5">
          <span
            className={cn(
              "block text-[15px] leading-snug font-semibold tracking-[-0.012em] wrap-anywhere group-hover/row:text-[#0066cc] dark:group-hover/row:text-[#66a7ff]",
              completed &&
                "text-muted-foreground line-through decoration-1 decoration-current/55",
            )}
          >
            {task.name}
          </span>
          <span className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs leading-relaxed text-muted-foreground">
            <span className="font-medium" data-task-state-label>
              {status.label}
            </span>
            <span aria-hidden="true" className="text-muted-foreground/60">
              ·
            </span>
            <span className="min-w-0 wrap-anywhere">{subject}</span>
          </span>
          <TaskDates task={task} group={group} />
        </span>
        <ChevronRight
          className="mt-1 size-4 shrink-0 text-muted-foreground/65"
          aria-hidden="true"
        />
      </Link>
      <PlanTaskActions task={task} />
    </li>
  );
}

export function PlanSection({
  id,
  group,
  title,
  tasks,
  subjectNames,
  empty,
  count = tasks.length,
  children,
}: {
  id: string;
  group: PlanGroup;
  title: string;
  tasks: StudyPlanTask[];
  subjectNames: ReadonlyMap<number, string>;
  empty?: string;
  count?: number | null;
  children?: ReactNode;
}) {
  const theme = themes[group];
  const Icon = theme.icon;
  return (
    <section
      aria-labelledby={id}
      data-plan-group={group}
      className="min-w-0 overflow-hidden rounded-[18px] bg-card px-4 shadow-[0_1px_3px_rgba(0,0,0,0.055)] ring-1 ring-black/[0.045] dark:ring-white/[0.07] sm:px-5"
    >
      <div className="flex items-start gap-2.5 pt-3 pb-2.5 sm:pt-5 sm:pb-3.5">
        <Icon
          data-group-indicator
          aria-hidden="true"
          className={cn("mt-0.5 size-[20px] shrink-0", theme.indicator)}
        />
        <div className="min-w-0 flex-1">
          <h2
            id={id}
            className="text-[17px] leading-snug font-semibold tracking-[-0.02em] wrap-anywhere"
          >
            {title}
          </h2>
          <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground">
            {theme.description}
          </p>
        </div>
        <span
          className="shrink-0 text-base leading-tight font-medium tabular-nums text-muted-foreground"
          aria-label={
            count === null ? "Количество уточняется" : `Задач: ${count}`
          }
        >
          {count ?? "—"}
        </span>
      </div>
      {tasks.length ? (
        <ul className="divide-y divide-black/[0.07] border-t border-black/[0.07] dark:divide-white/[0.1] dark:border-white/[0.1]">
          {tasks.map((task) => (
            <PlanTaskRow
              key={task.id}
              task={task}
              group={group}
              subject={subjectNames.get(task.subject_id) ?? "Предмет"}
            />
          ))}
        </ul>
      ) : (
        <p className="pb-4 text-sm text-muted-foreground">{empty}</p>
      )}
      {children}
    </section>
  );
}
