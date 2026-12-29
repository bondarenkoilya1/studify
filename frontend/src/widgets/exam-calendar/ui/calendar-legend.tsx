import { calendarLegend } from "../model/calendar-event-presentation";

export function CalendarLegend() {
  return (
    <div className="space-y-2 border-b pb-3">
      <ul
        className="flex flex-wrap gap-x-4 gap-y-2 text-xs text-muted-foreground"
        aria-label="Обозначения событий"
      >
        {calendarLegend.map(({ label, borderColor }) => (
          <li key={label} className="flex items-center gap-1.5">
            <span
              className="size-2 shrink-0 rounded-full"
              aria-hidden="true"
              style={{ backgroundColor: borderColor }}
            />
            {label}
          </li>
        ))}
      </ul>
      <p className="text-xs text-muted-foreground">
        Календарь показывает события и активные задачи с датами. Выполненные
        задачи доступны в предмете.
      </p>
    </div>
  );
}
