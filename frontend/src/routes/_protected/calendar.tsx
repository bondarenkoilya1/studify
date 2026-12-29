import { createFileRoute } from "@tanstack/react-router";
import { ExamCalendar } from "@/widgets/exam-calendar";
import {
  CALENDAR_MOBILE_QUERY,
  initialCalendar,
} from "@/widgets/exam-calendar/model/calendar-range";
import { getGetCalendarQueryOptions } from "@/shared/api";

export const Route = createFileRoute("/_protected/calendar")({
  loader: ({ context: { queryClient } }) => {
    const initial = initialCalendar(
      new Date(),
      window.matchMedia(CALENDAR_MOBILE_QUERY).matches,
    );
    void queryClient.prefetchQuery(getGetCalendarQueryOptions(initial.range));
    return initial;
  },
  component: CalendarPage,
});

function CalendarPage() {
  const initial = Route.useLoaderData();

  return (
    <section className="mx-auto flex w-full max-w-[1680px] flex-col gap-6 px-4 py-8 sm:px-6 lg:px-8">
      <header className="flex items-start justify-between gap-4">
        <div>
          <h1 className="text-[30px] sm:text-[40px] font-semibold tracking-[-0.045em] text-foreground">
            Календарь
          </h1>
          <p className="mt-2 text-sm text-muted-foreground">
            Планы работы, сроки сдачи и экзамены.
          </p>
        </div>
      </header>

      <ExamCalendar initial={initial} />
    </section>
  );
}
