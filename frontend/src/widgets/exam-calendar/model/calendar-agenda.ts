import { addDays, isValid, parseISO, startOfDay } from "date-fns";
import type { StudyCalendarEvent } from "./calendar-events";
import { calendarDayKey } from "./calendar-range";

/** The API returns local all-day dates and absolute instants for legacy timed events.
 * Keep both in the browser's calendar zone and treat an end instant as exclusive.
 */
export function calendarDays(start: Date, end: Date) {
  const dates: Date[] = [];
  for (let day = startOfDay(start); day < end; day = addDays(day, 1)) {
    dates.push(day);
  }
  return dates;
}

export function eventsByCalendarDay(
  events: StudyCalendarEvent[],
  start: Date,
  end: Date,
) {
  const days = new Map(
    calendarDays(start, end).map((date) => [
      calendarDayKey(date),
      [] as StudyCalendarEvent[],
    ]),
  );
  for (const event of events) {
    const first = parseISO(event.start);
    if (!isValid(first)) continue;
    const until = event.end ? parseISO(event.end) : null;

    // Include a timed interval on every local day it actually overlaps, but
    // don't repeat a deadline (point in time) or an all-day single-date entry.
    for (const date of calendarDays(
      startOfDay(first) > startOfDay(start)
        ? startOfDay(first)
        : startOfDay(start),
      end,
    )) {
      if (date > first && (!until || !isValid(until) || date >= until)) break;
      const key = calendarDayKey(date);
      if (
        first < addDays(date, 1) &&
        (date <= first || (until && until > date))
      ) {
        days.get(key)?.push(event);
      }
    }
  }

  for (const dayEvents of days.values()) {
    dayEvents.sort(
      (a, b) =>
        Number(b.allDay) - Number(a.allDay) ||
        parseISO(a.start).getTime() - parseISO(b.start).getTime() ||
        a.title.localeCompare(b.title, "ru") ||
        a.id.localeCompare(b.id),
    );
  }
  return days;
}
