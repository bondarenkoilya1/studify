import { Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { addDays, isSameDay, isSameMonth, parseISO } from "date-fns";
import { useMemo, useRef, useState, type KeyboardEvent } from "react";
import { ChevronDown, ChevronRight } from "lucide-react";
import { getGetCalendarQueryOptions } from "@/shared/api";
import { Card } from "@/shared/ui/card";
import { cn } from "@/shared/lib/cn";
import { formatStudyDate } from "@/shared/lib/study-date";
import { calendarDays, eventsByCalendarDay } from "../model/calendar-agenda";
import {
  calendarEventPresentation,
  calendarEventSearch,
} from "../model/calendar-event-presentation";
import {
  subjectToCalendarEvents,
  taskToCalendarEvents,
  type StudyCalendarEvent,
} from "../model/calendar-events";
import {
  calendarDayKey,
  calendarRange,
  mobileCalendarPeriod,
  moveMobileCalendarDate,
  type MobileCalendarView,
} from "../model/calendar-range";
import { ExamCalendarToolbar } from "./exam-calendar-toolbar";
import { CalendarLegend } from "./calendar-legend";
import { CalendarLoadState } from "./calendar-load-state";
import { calendarPeriodTitle } from "./calendar-period-title";

const noEvents: StudyCalendarEvent[] = [];

type DatePickerProps = {
  dates: Date[];
  selected: Date;
  days: Map<string, StudyCalendarEvent[]>;
  onSelect: (date: Date) => void;
};

function MonthDayPicker({ dates, selected, days, onSelect }: DatePickerProps) {
  const grid = useRef<HTMLDivElement>(null);
  const today = new Date();
  const selectedKey = calendarDayKey(selected);
  const weekdayOffset = ((dates[0]?.getDay() ?? 1) + 6) % 7;
  const count = (date: Date) => days.get(calendarDayKey(date))?.length ?? 0;

  function moveFocus(event: KeyboardEvent<HTMLButtonElement>, date: Date) {
    const offsets: Record<string, number> = {
      ArrowLeft: -1,
      ArrowRight: 1,
      ArrowUp: -7,
      ArrowDown: 7,
    };
    const delta = offsets[event.key];
    if (delta === undefined) return;
    event.preventDefault();
    const next = addDays(date, delta);
    if (!isSameMonth(date, next)) return;
    onSelect(next);
    grid.current
      ?.querySelector<HTMLButtonElement>(
        `[data-month-day="${calendarDayKey(next)}"]`,
      )
      ?.focus();
  }

  return (
    <div className="space-y-2">
      <div className="min-[375px]:hidden">
        <label
          htmlFor="mobile-calendar-date"
          className="mb-1.5 block text-sm font-medium"
        >
          День месяца
        </label>
        <div className="relative">
          <select
            id="mobile-calendar-date"
            value={selectedKey}
            onChange={(event) => onSelect(parseISO(event.target.value))}
            className="form-control h-11 min-h-11 w-full appearance-none pr-10 focus-visible:outline-2 focus-visible:outline-studify-active"
          >
            {dates.map((date) => (
              <option key={calendarDayKey(date)} value={calendarDayKey(date)}>
                {formatStudyDate(date, "d MMMM, EEE")} · событий: {count(date)}
              </option>
            ))}
          </select>
          <ChevronDown
            aria-hidden="true"
            className="pointer-events-none absolute right-3 top-1/2 size-4 -translate-y-1/2 text-studify-muted"
          />
        </div>
      </div>
      <div className="hidden min-[375px]:block">
        <p className="mb-2 text-sm text-muted-foreground">
          Выберите день, чтобы увидеть события.
        </p>
        <div
          ref={grid}
          role="group"
          aria-label="Дни месяца"
          className="grid grid-cols-7"
        >
          {["Пн", "Вт", "Ср", "Чт", "Пт", "Сб", "Вс"].map((day) => (
            <span
              key={day}
              aria-hidden="true"
              className="pb-2 text-center text-xs font-medium text-studify-muted"
            >
              {day}
            </span>
          ))}
          {Array.from({ length: weekdayOffset }, (_, index) => (
            <span key={`spacer-${index}`} aria-hidden="true" />
          ))}
          {dates.map((date) => {
            const key = calendarDayKey(date);
            const active = selectedKey === key;
            const current = isSameDay(date, today);
            const total = count(date);
            const dayEvents = days.get(key) ?? [];
            const hasLate = dayEvents.some(
              ({ extendedProps }) =>
                extendedProps.overdue || extendedProps.pastPlan,
            );
            return (
              <button
                key={key}
                type="button"
                data-month-day={key}
                tabIndex={active ? 0 : -1}
                aria-label={`${formatStudyDate(date, "d MMMM, EEEE")} · событий: ${total}`}
                aria-pressed={active}
                aria-current={current ? "date" : undefined}
                onClick={() => onSelect(date)}
                onKeyDown={(event) => moveFocus(event, date)}
                className={cn(
                  "flex min-h-12 min-w-0 flex-col items-center justify-center rounded-lg border border-transparent text-sm font-medium tabular-nums focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-studify-active",
                  active ? "bg-muted text-foreground" : "hover:bg-muted",
                  current && "font-bold text-studify-active",
                )}
              >
                <span
                  className={cn(
                    "flex size-6 items-center justify-center rounded-full",
                    current && "bg-[#0071e3] text-white",
                  )}
                >
                  {date.getDate()}
                </span>
                {total > 0 ? (
                  <span
                    className={cn(
                      "rounded-full px-1.5 text-[11px] font-semibold leading-4",
                      hasLate
                        ? "text-[#b42318] dark:text-red-300"
                        : current
                          ? "text-[#8f5600] dark:text-amber-300"
                          : "text-muted-foreground",
                    )}
                  >
                    {total > 99 ? "99+" : total}
                  </span>
                ) : (
                  <span aria-hidden="true" className="h-4" />
                )}
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}

function eventTime(event: StudyCalendarEvent) {
  if (event.allDay) return "Весь день";
  if (!event.end) return formatStudyDate(event.start, "HH:mm");
  const start = parseISO(event.start);
  const end = parseISO(event.end);
  const pattern = isSameDay(start, end) ? "HH:mm" : "d MMM, HH:mm";
  return `${formatStudyDate(start, pattern)} — ${formatStudyDate(end, pattern)}`;
}

function AgendaEvent({ event }: { event: StudyCalendarEvent }) {
  const presentation = calendarEventPresentation(event.extendedProps);
  return (
    <Link
      to="/subjects/$id"
      params={{ id: event.extendedProps.subjectId }}
      search={calendarEventSearch(event.extendedProps)}
      className="flex min-h-11 min-w-0 items-center gap-2.5 rounded-lg py-3 px-1.5 text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring hover:bg-muted/70"
    >
      <span
        data-event-accent
        className="size-2 shrink-0 rounded-full"
        aria-hidden="true"
        style={{ backgroundColor: presentation.borderColor }}
      />
      <span className="min-w-0 flex-1 space-y-1">
        <span className="block text-sm leading-snug wrap-anywhere">
          <span className="font-medium text-muted-foreground">
            {presentation.label}:
          </span>{" "}
          <span className="font-semibold">{event.title}</span>
        </span>
        <span className="block text-xs leading-snug wrap-anywhere text-muted-foreground">
          {eventTime(event)}
          {event.extendedProps.subjectName &&
            ` · ${event.extendedProps.subjectName}`}
          {presentation.statusLabel && (
            <span
              className="font-semibold"
              style={{ color: presentation.textColor }}
            >
              {" "}
              · {presentation.statusLabel}
            </span>
          )}
        </span>
      </span>
      <ChevronRight
        className="size-4 shrink-0 text-studify-muted"
        aria-hidden="true"
      />
    </Link>
  );
}

function AgendaDay({
  date,
  events,
  selected = false,
}: {
  date: Date;
  events: StudyCalendarEvent[];
  selected?: boolean;
}) {
  const current = isSameDay(date, new Date());
  const key = calendarDayKey(date);
  return (
    <section
      data-date={key}
      aria-labelledby={`calendar-agenda-${key}`}
      className="space-y-2 border-t pt-3"
    >
      <h3
        id={`calendar-agenda-${key}`}
        className="flex flex-wrap items-baseline gap-2 text-sm font-semibold text-studify-text"
        aria-live={selected ? "polite" : undefined}
      >
        <time dateTime={key}>{formatStudyDate(date, "EEEE, d MMMM")}</time>
        {current && (
          <span className="text-xs font-medium text-[#8f5600] dark:text-amber-300">
            Сегодня
          </span>
        )}
        <span className="ml-auto text-xs font-medium text-studify-muted">
          Событий: {events.length}
        </span>
      </h3>
      {events.length > 0 ? (
        <ul className="divide-y divide-[#e5e5e7] dark:divide-border">
          {events.map((event) => (
            <li key={event.id}>
              <AgendaEvent event={event} />
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-muted-foreground">
          В этот день событий нет.
        </p>
      )}
    </section>
  );
}

export function MobileCalendar({
  date,
  onDateChange,
}: {
  date: Date;
  onDateChange: (date: Date) => void;
}) {
  const [view, setView] = useState<MobileCalendarView>("listUpcoming");
  const { start, end } = useMemo(
    () => mobileCalendarPeriod(date, view),
    [date, view],
  );
  const range = calendarRange(start, end);
  const calendar = useQuery(getGetCalendarQueryOptions(range));
  const events = useMemo(
    () =>
      calendar.data
        ? [
            ...subjectToCalendarEvents(calendar.data.subjects),
            ...taskToCalendarEvents(
              calendar.data.tasks,
              calendar.data.subjects,
            ),
          ]
        : [],
    [calendar.data],
  );
  const days = useMemo(
    () => eventsByCalendarDay(events, start, end),
    [events, start, end],
  );
  const dates = useMemo(() => calendarDays(start, end), [start, end]);
  const eventDates = dates.filter(
    (day) => (days.get(calendarDayKey(day))?.length ?? 0) > 0,
  );
  const month = view === "dayGridMonth";
  const title = month
    ? formatStudyDate(date, "LLLL yyyy")
    : calendarPeriodTitle(start, end);

  return (
    <Card className="exam-calendar overflow-hidden rounded-[18px] border-0 shadow-none">
      <ExamCalendarToolbar
        title={title}
        view={view}
        agendaView="listUpcoming"
        onViewChange={(next) => {
          if (next !== "listMonth") setView(next);
        }}
        onPrev={() => onDateChange(moveMobileCalendarDate(date, view, -1))}
        onNext={() => onDateChange(moveMobileCalendarDate(date, view, 1))}
        onToday={() => onDateChange(new Date())}
      />
      <div className="space-y-4 px-3 pb-4">
        <CalendarLegend />
        <CalendarLoadState
          pending={calendar.isPending}
          error={calendar.isError}
          onRetry={() => void calendar.refetch()}
        />
        {calendar.data &&
          (month ? (
            <>
              <MonthDayPicker
                dates={dates}
                selected={date}
                days={days}
                onSelect={onDateChange}
              />
              <AgendaDay
                date={date}
                events={days.get(calendarDayKey(date)) ?? noEvents}
                selected
              />
            </>
          ) : view === "timeGridWeek" ? (
            dates.map((day) => (
              <AgendaDay
                key={calendarDayKey(day)}
                date={day}
                events={days.get(calendarDayKey(day)) ?? noEvents}
              />
            ))
          ) : eventDates.length ? (
            eventDates.map((day) => (
              <AgendaDay
                key={calendarDayKey(day)}
                date={day}
                events={days.get(calendarDayKey(day)) ?? noEvents}
              />
            ))
          ) : (
            <p
              className="rounded-lg border border-dashed p-4 text-sm text-muted-foreground"
              role="status"
            >
              В этом периоде событий нет.
            </p>
          ))}
      </div>
    </Card>
  );
}
