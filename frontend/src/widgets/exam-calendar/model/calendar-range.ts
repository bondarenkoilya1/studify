import {
  addDays,
  addMonths,
  endOfMonth,
  endOfWeek,
  formatISO,
  startOfDay,
  startOfMonth,
  startOfWeek,
} from "date-fns";
import type { GetCalendarParams } from "@/shared/api";

const calendarWeek = { weekStartsOn: 1 } as const;

export const CALENDAR_MOBILE_QUERY = "(width < 768px)";

export type MobileCalendarView =
  | "listUpcoming"
  | "dayGridMonth"
  | "timeGridWeek";

export function calendarDayKey(date: Date) {
  return formatISO(date, { representation: "date" });
}

export function calendarRange(start: Date, end: Date): GetCalendarParams {
  return {
    start_date: calendarDayKey(start),
    end_date: calendarDayKey(end),
    time_zone: Intl.DateTimeFormat().resolvedOptions().timeZone,
  };
}

export function mobileCalendarPeriod(date: Date, view: MobileCalendarView) {
  if (view === "dayGridMonth") {
    const start = startOfMonth(date);
    return { start, end: addMonths(start, 1) };
  }
  const start =
    view === "timeGridWeek"
      ? startOfWeek(date, calendarWeek)
      : startOfDay(date);
  return { start, end: addDays(start, 7) };
}

export function moveMobileCalendarDate(
  date: Date,
  view: MobileCalendarView,
  direction: -1 | 1,
) {
  return view === "dayGridMonth"
    ? addMonths(date, direction)
    : addDays(date, direction * 7);
}

export function initialCalendar(date: Date, mobile: boolean) {
  const start = mobile ? date : startOfWeek(startOfMonth(date), calendarWeek);
  const end = mobile
    ? addDays(date, 7)
    : addDays(endOfWeek(endOfMonth(date), calendarWeek), 1);

  return {
    date,
    mobile,
    range: calendarRange(start, end),
  };
}
