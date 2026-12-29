import { addDays } from "date-fns";
import { formatStudyDate } from "@/shared/lib/study-date";

export function calendarPeriodTitle(start: Date, end: Date) {
  const last = addDays(end, -1);
  const pattern =
    start.getFullYear() === last.getFullYear() ? "d MMMM" : "d MMMM yyyy";
  return `${formatStudyDate(start, pattern)} — ${formatStudyDate(last, pattern)}`;
}
