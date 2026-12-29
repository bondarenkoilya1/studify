import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { formatStudyDate } from "@/shared/lib/study-date";
import {
  AlertCircle,
  Calendar,
  CheckCircle2,
  ChevronDown,
  Circle,
  Clock,
  Flag,
  Timer,
} from "lucide-react";
import type { Task } from "@/shared/api";
import { cn } from "@/shared/lib/cn";
import { taskTiming, TASK_TIMING } from "../model/task-timing";
import { formatTaskDeadline } from "../model/dates";
import {
  DIFFICULTY_LABELS,
  PRIORITY_CHIP,
  PRIORITY_LABELS,
  STATUS_CONFIG,
  TYPE_LABELS,
} from "../model/presentation";

interface TaskCardProps {
  task: Task;
  highlighted?: boolean;
  children?: React.ReactNode;
}

export function TaskCard({
  task,
  highlighted = false,
  children,
}: TaskCardProps) {
  const cardRef = useRef<HTMLElement>(null);

  useEffect(() => {
    if (highlighted) cardRef.current?.focus();
  }, [highlighted]);

  const status = STATUS_CONFIG[task.status];
  const isDone = task.status === "completed";
  const timing = taskTiming(task);
  const tone = TASK_TIMING[timing];
  const TimingIcon = isDone
    ? CheckCircle2
    : timing === "overdue" || timing === "missed"
      ? AlertCircle
      : timing === "today"
        ? Timer
        : timing === "planned"
          ? Calendar
          : Circle;

  const deadline = formatTaskDeadline(task);

  const priorityChip = PRIORITY_CHIP[task.priority];

  const scheduled = task.scheduled_date ?? task.scheduled_at;

  return (
    <article
      ref={cardRef}
      tabIndex={highlighted ? -1 : undefined}
      aria-labelledby={`task-heading-${task.id}`}
      className={cn(
        "bg-card px-4 py-4 sm:px-5 sm:py-5 border-b border-[#e5e5e7] last:border-b-0 dark:border-border shadow-none",
        isDone && "bg-[#fafafa] dark:bg-card",
        highlighted && "outline-2 -outline-offset-2 outline-ring",
      )}
      data-task-timing={timing}
    >
      <div className="mb-2 flex flex-wrap items-center gap-x-3 gap-y-1">
        <span
          data-timing-label
          className={cn(
            "inline-flex items-center gap-1.5 text-xs font-semibold",
            tone.badge,
          )}
        >
          <TimingIcon className="size-3.5 shrink-0" aria-hidden="true" />
          {tone.label}
        </span>
        {!isDone && (
          <span
            className={cn(
              "inline-flex items-center gap-1.5 text-xs font-medium text-muted-foreground",
            )}
          >
            <span
              className={cn(
                "size-1.5 rounded-full",
                task.status === "ongoing" ? "bg-[#0071e3]" : "bg-neutral-400",
              )}
              aria-hidden="true"
            />
            {status.label}
          </span>
        )}
        <span className="text-xs font-medium text-muted-foreground">
          {TYPE_LABELS[task.type]}
        </span>
      </div>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <h3
          id={`task-heading-${task.id}`}
          className={`min-w-0 text-[18px] font-semibold tracking-[-0.025em] leading-snug wrap-anywhere
          ${isDone ? "text-muted-foreground line-through decoration-current" : "text-foreground"}`}
        >
          {task.name}
        </h3>
        {priorityChip && (
          <span className="inline-flex items-center gap-1 text-xs font-medium text-muted-foreground">
            <Flag className="size-3 shrink-0" aria-hidden="true" />
            {PRIORITY_LABELS[task.priority]}
          </span>
        )}
      </div>

      {task.description && (
        <TaskDescription
          id={`task-description-${task.id}`}
          text={task.description}
        />
      )}

      <div className="mt-3 flex flex-wrap gap-x-4 gap-y-2 text-sm">
        {scheduled && (
          <p className="inline-flex max-w-full items-center gap-1.5 text-muted-foreground">
            <Calendar className="size-3.5 shrink-0" aria-hidden="true" />
            План:{" "}
            {formatStudyDate(
              scheduled,
              task.scheduled_date ? "d MMMM" : "d MMMM, HH:mm",
            )}
          </p>
        )}

        {deadline && (
          <p
            className={cn(
              "inline-flex max-w-full items-center gap-1.5 font-medium",
              isDone
                ? "text-muted-foreground"
                : deadline.overdue
                  ? TASK_TIMING.overdue.badge
                  : deadline.urgent
                    ? TASK_TIMING.today.badge
                    : "text-muted-foreground",
            )}
          >
            <Flag aria-hidden="true" className="size-3.5 shrink-0" />
            {deadline.text}
          </p>
        )}
        {!scheduled && !deadline && (
          <span className="text-xs text-muted-foreground">
            День работы и срок не назначены
          </span>
        )}
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
        <span>
          Сложность {DIFFICULTY_LABELS[task.difficulty].toLowerCase()}
        </span>
        {task.estimated_time !== null && (
          <span className="inline-flex items-center gap-1">
            <Clock className="size-3.5 shrink-0" aria-hidden="true" />{" "}
            {task.estimated_time} мин
          </span>
        )}
      </div>
      {children}
    </article>
  );
}

function TaskDescription({ id, text }: { id: string; text: string }) {
  const paragraphRef = useRef<HTMLParagraphElement>(null);
  const [expanded, setExpanded] = useState(false);
  const [overflows, setOverflows] = useState(false);

  useLayoutEffect(() => {
    const paragraph = paragraphRef.current;
    if (!paragraph) return;

    function measure() {
      if (!paragraph || paragraphRef.current !== paragraph) return;
      const lineHeight = Number.parseFloat(
        getComputedStyle(paragraph).lineHeight,
      );
      setOverflows(paragraph.scrollHeight > Math.ceil(lineHeight * 2));
    }

    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(paragraph);
    void document.fonts.ready.then(measure);
    return () => observer.disconnect();
  }, [text]);

  return (
    <div className="mt-1.5">
      <p
        ref={paragraphRef}
        id={id}
        className={`text-[13.5px] leading-relaxed wrap-anywhere text-muted-foreground ${
          expanded && overflows ? "" : "line-clamp-2"
        }`}
      >
        {text}
      </p>
      {overflows && (
        <button
          type="button"
          aria-controls={id}
          aria-expanded={expanded}
          onClick={() => setExpanded(!expanded)}
          className="mt-1 flex min-h-8 items-center gap-1 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
        >
          {expanded ? "Свернуть" : "Подробнее"}
          <ChevronDown
            aria-hidden="true"
            className={`size-3.5 motion-safe:transition-transform ${expanded ? "rotate-180" : ""}`}
          />
        </button>
      )}
    </div>
  );
}
