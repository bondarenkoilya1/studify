import type { EventDisplayInfo } from "@fullcalendar/react";
import type { StudyCalendarEvent } from "../model/calendar-events";
import { calendarEventPresentation } from "../model/calendar-event-presentation";

export function ExamCalendarEvent({ event, timeText, view }: EventDisplayInfo) {
  const props = event.extendedProps as StudyCalendarEvent["extendedProps"];
  const { label, borderColor, textColor, statusLabel } =
    calendarEventPresentation(props);
  const description = [
    label,
    event.title,
    timeText,
    statusLabel,
    props.subjectName,
  ]
    .filter(Boolean)
    .join(" · ");

  return (
    <span
      className={`block min-w-0 px-1 py-0.5 text-xs leading-snug text-[#1d1d1f] ${view.type.startsWith("list") ? "wrap-anywhere whitespace-normal" : "truncate"}`}
      title={description}
    >
      <span
        data-event-accent
        aria-hidden="true"
        className="inline-block size-1.5 shrink-0 rounded-full align-middle mr-1"
        style={{ backgroundColor: borderColor }}
      />
      <span className="font-medium">{label}:</span> <span>{event.title}</span>
      {timeText && <span> · {timeText}</span>}
      {statusLabel && (
        <span className="font-medium" style={{ color: textColor }}>
          {" "}
          · {statusLabel}
        </span>
      )}
    </span>
  );
}
