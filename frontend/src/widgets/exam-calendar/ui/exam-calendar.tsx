import { useMemo, useRef, useState, useSyncExternalStore } from "react";
import { useQuery } from "@tanstack/react-query";
import { useRouter } from "@tanstack/react-router";
import FullCalendar, {
  type CalendarRef,
  type DatesSetInfo,
  type DayHeaderInfo,
  type EventClickInfo,
  type EventDisplayInfo,
} from "@fullcalendar/react";
import dayGridPlugin from "@fullcalendar/react/daygrid";
import timeGridPlugin from "@fullcalendar/react/timegrid";
import listPlugin from "@fullcalendar/react/list";
import classicThemePlugin from "@fullcalendar/react/themes/classic";
import ruLocale from "@fullcalendar/react/locales/ru";
import "@fullcalendar/react/skeleton.css";
import "@fullcalendar/react/themes/classic/theme.css";
import "@fullcalendar/react/themes/classic/palette.css";
import { getGetCalendarQueryOptions } from "@/shared/api";
import {
  subjectToCalendarEvents,
  taskToCalendarEvents,
  type CalendarView,
  type StudyCalendarEvent,
} from "../model/calendar-events";
import {
  calendarEventPresentation,
  calendarEventSearch,
} from "../model/calendar-event-presentation";
import { formatStudyDate } from "@/shared/lib/study-date";
import { Card } from "@/shared/ui/card";
import { ExamCalendarToolbar } from "./exam-calendar-toolbar";
import { ExamCalendarEvent } from "./exam-calendar-event";
import {
  CALENDAR_MOBILE_QUERY,
  calendarRange,
  initialCalendar,
} from "../model/calendar-range";
import { CalendarLegend } from "./calendar-legend";
import { CalendarLoadState } from "./calendar-load-state";
import { calendarPeriodTitle } from "./calendar-period-title";
import { MobileCalendar } from "./mobile-calendar";

const plugins = [classicThemePlugin, dayGridPlugin, timeGridPlugin, listPlugin];
const locales = [ruLocale];

function renderEvent(arg: EventDisplayInfo) {
  return <ExamCalendarEvent {...arg} />;
}

const dayNames = ["Вс", "Пн", "Вт", "Ср", "Чт", "Пт", "Сб"];

function renderDayHeader(arg: DayHeaderInfo) {
  const name = dayNames[arg.date.getDay()];
  return arg.view.type === "timeGridWeek" ? (
    <div className="flex items-center justify-center gap-1.5 py-1">
      <span className="text-xs font-medium text-studify-muted">{name}</span>
      <span
        className={
          arg.isToday
            ? "flex size-7 items-center justify-center rounded-full bg-studify-active text-sm font-semibold text-white"
            : "text-sm font-semibold tabular-nums text-studify-text"
        }
      >
        {arg.date.getDate()}
      </span>
    </div>
  ) : (
    <span className="text-xs font-medium text-studify-muted">{name}</span>
  );
}

function subscribeToCalendarSize(onChange: () => void) {
  const query = window.matchMedia(CALENDAR_MOBILE_QUERY);
  query.addEventListener("change", onChange);
  return () => query.removeEventListener("change", onChange);
}

export function ExamCalendar({
  initial,
}: {
  initial: ReturnType<typeof initialCalendar>;
}) {
  const mobile = useSyncExternalStore(
    subscribeToCalendarSize,
    () => window.matchMedia(CALENDAR_MOBILE_QUERY).matches,
    () => initial.mobile,
  );
  const [date, setDate] = useState(initial.date);

  return mobile ? (
    <MobileCalendar date={date} onDateChange={setDate} />
  ) : (
    <DesktopCalendar date={date} onDateChange={setDate} />
  );
}

function DesktopCalendar({
  date,
  onDateChange,
}: {
  date: Date;
  onDateChange: (date: Date) => void;
}) {
  const router = useRouter();
  const calendarRef = useRef<CalendarRef>(null);
  const [initialDate] = useState(date);
  const [view, setView] = useState<CalendarView>("dayGridMonth");
  const [title, setTitle] = useState(formatStudyDate(date, "LLLL yyyy"));
  const [range, setRange] = useState(() => initialCalendar(date, false).range);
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
          ].map((event) => {
            const { backgroundColor } = calendarEventPresentation(
              event.extendedProps,
            );
            return {
              ...event,
              color: backgroundColor,
              contrastColor: "#1d1d1f",
              url: router.buildLocation({
                to: "/subjects/$id",
                params: { id: event.extendedProps.subjectId },
                search: calendarEventSearch(event.extendedProps),
              }).href,
            };
          })
        : [],
    [router, calendar.data],
  );

  const changeView = (nextView: CalendarView) => {
    setView(nextView);
    calendarRef.current?.getApi().changeView(nextView);
  };

  const handleEventClick = ({ event, jsEvent }: EventClickInfo) => {
    if (
      jsEvent.button !== 0 ||
      jsEvent.metaKey ||
      jsEvent.ctrlKey ||
      jsEvent.shiftKey ||
      jsEvent.altKey
    )
      return;
    jsEvent.preventDefault();
    const props = event.extendedProps as StudyCalendarEvent["extendedProps"];
    void router.navigate({
      to: "/subjects/$id",
      params: { id: props.subjectId },
      search: calendarEventSearch(props),
    });
  };

  const handleDatesSet = (info: DatesSetInfo) => {
    const next = calendarRange(info.start, info.end);
    setRange((current) =>
      current.start_date === next.start_date &&
      current.end_date === next.end_date &&
      current.time_zone === next.time_zone
        ? current
        : next,
    );
    if (info.view.type === "timeGridWeek") {
      setTitle(calendarPeriodTitle(info.start, info.end));
    } else {
      setTitle(info.view.title);
    }
    const currentDate = calendarRef.current?.getApi().getDate();
    if (currentDate && currentDate.getTime() !== date.getTime())
      onDateChange(currentDate);
  };

  return (
    <Card className="exam-calendar overflow-hidden rounded-[18px] border-0 shadow-none">
      <ExamCalendarToolbar
        title={title}
        view={view}
        agendaView="listMonth"
        onViewChange={changeView}
        onPrev={() => calendarRef.current?.getApi().prev()}
        onNext={() => calendarRef.current?.getApi().next()}
        onToday={() => calendarRef.current?.getApi().today()}
      />
      <div className="exam-desktop space-y-3 px-5 pb-5 lg:px-7">
        <CalendarLegend />
        <CalendarLoadState
          pending={calendar.isPending}
          error={calendar.isError}
          onRetry={() => void calendar.refetch()}
        />
        <FullCalendar
          ref={calendarRef}
          plugins={plugins}
          locales={locales}
          locale="ru"
          initialDate={initialDate}
          initialView="dayGridMonth"
          events={events}
          headerToolbar={false}
          height={
            view === "dayGridMonth"
              ? 540
              : view === "timeGridWeek"
                ? 600
                : "auto"
          }
          fixedWeekCount={false}
          showNonCurrentDates
          firstDay={1}
          nowIndicator
          eventDisplay="block"
          dayMaxEvents={3}
          moreLinkText={(count) => `ещё ${count}`}
          eventClick={handleEventClick}
          datesSet={handleDatesSet}
          eventContent={renderEvent}
          noEventsText={
            calendar.isPending || calendar.isError
              ? ""
              : "В этом периоде событий нет."
          }
          titleFormat={{ year: "numeric", month: "long" }}
          scrollTime="08:00:00"
          slotDuration="01:00:00"
          slotHeaderFormat={{
            hour: "2-digit",
            minute: "2-digit",
            hour12: false,
          }}
          allDaySlot
          allDayText="Весь день"
          dayHeaderContent={renderDayHeader}
          listDayFormat={{ weekday: "long", day: "numeric", month: "long" }}
          weekNumbers={false}
        />
      </div>
    </Card>
  );
}
