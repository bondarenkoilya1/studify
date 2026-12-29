import { addMinutes, differenceInCalendarDays, parseISO } from "date-fns";
import type { CalendarSubject, ExamType, StudyPlanTask } from "@/shared/api";
import { formatTaskDeadline } from "@/entities/task/model/dates";

export type AgendaView = "listMonth" | "listUpcoming";
export type CalendarView = "dayGridMonth" | "timeGridWeek" | AgendaView;
export type TaskEventKind = "plan" | "deadline" | "plan-and-deadline";

export interface StudyCalendarEvent {
  id: string;
  title: string;
  start: string;
  end?: string;
  allDay: boolean;
  extendedProps: {
    subjectId: number;
    taskId?: number;
    kind?: TaskEventKind;
    examType?: ExamType;
    subjectName?: string;
    scope?: CalendarSubject["scope"];
    overdue?: boolean;
    today?: boolean;
    pastPlan?: boolean;
  };
}

export function subjectToCalendarEvents(
  subjects: CalendarSubject[],
  now = new Date(),
): StudyCalendarEvent[] {
  return subjects.flatMap((subject) => {
    if (!subject.exam_date) return [];

    return [
      {
        id: `subject-${subject.id}`,
        title: subject.name,
        start: subject.exam_date,
        allDay: true,
        extendedProps: {
          subjectId: subject.id,
          examType: subject.exam_type,
          scope: subject.scope,
          today:
            differenceInCalendarDays(parseISO(subject.exam_date), now) === 0,
        },
      },
    ];
  });
}

export function taskToCalendarEvents(
  tasks: StudyPlanTask[],
  subjects: CalendarSubject[],
  now = new Date(),
): StudyCalendarEvent[] {
  const subjectsById = new Map(
    subjects.map((subject) => [subject.id, subject]),
  );

  return tasks.flatMap((task): StudyCalendarEvent[] => {
    if (task.status === "completed") return [];
    const plan = task.scheduled_date ?? task.scheduled_at;
    const due = task.deadline_date ?? task.deadline;
    if (!plan && !due) return [];

    const subject = subjectsById.get(task.subject_id);
    const overdue = formatTaskDeadline(task, now)?.overdue ?? false;

    function event(
      kind: TaskEventKind,
      start: string,
      allDay: boolean,
      end?: string,
    ): StudyCalendarEvent {
      return {
        id: `task-${task.id}-${kind}`,
        title: task.name,
        start,
        end,
        allDay,
        extendedProps: {
          kind,
          taskId: task.id,
          subjectId: task.subject_id,
          subjectName: subject?.name,
          scope: subject?.scope,
          overdue: kind !== "plan" && overdue,
          today: differenceInCalendarDays(parseISO(start), now) === 0,
          pastPlan:
            kind === "plan" &&
            differenceInCalendarDays(parseISO(start), now) < 0,
        },
      };
    }

    if (task.scheduled_date && task.scheduled_date === task.deadline_date) {
      return [event("plan-and-deadline", task.scheduled_date, true)];
    }

    const events: StudyCalendarEvent[] = [];
    if (plan) {
      const allDay = Boolean(task.scheduled_date);
      const end = allDay
        ? undefined
        : addMinutes(new Date(plan), task.estimated_time ?? 60).toISOString();
      events.push(event("plan", plan, allDay, end));
    }
    if (due) {
      events.push(event("deadline", due, Boolean(task.deadline_date)));
    }
    return events;
  });
}
