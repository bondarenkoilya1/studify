import {
  addDays,
  endOfMonth,
  endOfWeek,
  formatISO,
  startOfMonth,
  startOfWeek,
} from "date-fns";
import type { GetCalendarParams } from "@/shared/api";

const calendarWeek = { weekStartsOn: 1 } as const;

export function calendarRange(start: Date, end: Date): GetCalendarParams {
  return {
    start_date: formatISO(start, { representation: "date" }),
    end_date: formatISO(end, { representation: "date" }),
    time_zone: Intl.DateTimeFormat().resolvedOptions().timeZone,
  };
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
