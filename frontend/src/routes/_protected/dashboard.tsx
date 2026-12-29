import { createFileRoute } from "@tanstack/react-router";
import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useState, useTransition } from "react";
import { CalendarDays, ChevronDown } from "lucide-react";
import {
  getGetStudyPlanQueryOptions,
  invalidateGetStudyPlan,
  useGetStudyPlanSuspense,
  useGetUserTasks,
  type StudyPlanTask,
} from "@/shared/api";
import { Button } from "@/shared/ui/button";
import { cn } from "@/shared/lib/cn";
import { useCurrentUser } from "@/entities/user";
import { UnverifiedEmailCard } from "@/features/profile/resend-email-confirmation";
import { QuickTaskButton } from "@/features/task/create-task/ui/quick-task-button";
import { formatStudyDate } from "@/shared/lib/study-date";
import {
  getStudyPlan,
  matchesPlanFilter,
  PLAN_SORT_LABELS,
  sortPlanTasks,
  type PlanFilter,
  type PlanSort,
} from "@/widgets/dashboard/model/study-plan";
import { PlanSection } from "@/widgets/dashboard/ui/study-plan";

const noTasks: StudyPlanTask[] = [];
const overduePageSize = 10;
const laterPageSize = 20;
const completedPageSize = 5;
const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
const firstPage = { time_zone: timeZone, overdue_offset: 0 };

const statusLabels: Record<PlanFilter, string> = {
  all: "Все задачи",
  active: "Незавершённые",
  not_completed: "Не начато",
  ongoing: "В процессе",
  completed: "Выполнено",
};

export const Route = createFileRoute("/_protected/dashboard")({
  loader: ({ context: { queryClient } }) =>
    queryClient.ensureQueryData(getGetStudyPlanQueryOptions(firstPage)),
  pendingComponent: DashboardSkeleton,
  component: DashboardPage,
});

function DashboardPage() {
  const { data: user } = useCurrentUser();
  const queryClient = useQueryClient();
  const [offset, setOffset] = useState(0);
  const [laterLimit, setLaterLimit] = useState(laterPageSize);
  const [undatedLimit, setUndatedLimit] = useState(laterPageSize);
  const [finishedLimit, setFinishedLimit] = useState(completedPageSize);
  const [status, setStatus] = useState<PlanFilter>("all");
  const [subject, setSubject] = useState<number | null>(null);
  const [sort, setSort] = useState<PlanSort>("next");
  const [paging, startPaging] = useTransition();
  const { data } = useGetStudyPlanSuspense({
    ...firstPage,
    overdue_offset: offset,
  });
  const subjectNames = new Map(
    data.subjects.map((item) => [item.id, item.name]),
  );
  const asOf = new Date(data.as_of);
  const snapshotDay = asOf.toDateString();
  const normalPlan = getStudyPlan(data.tasks, asOf);
  const emptyPlan = data.total_tasks === 0;
  const showActive = status !== "completed";
  const showFinished = status === "all" || status === "completed";
  const customFilters = status !== "all" || subject !== null || sort !== "next";

  // The weekly API intentionally omits completed tasks and limits overdue
  // tasks to a page. Use the existing owned-task endpoint for the history
  // and a globally correct filter/order of overdue tasks when necessary.
  const fullOverdue =
    showActive &&
    data.overdue_total > overduePageSize &&
    (subject !== null ||
      (status !== "all" && status !== "active") ||
      sort !== "next");
  const allTasks = useGetUserTasks({
    query: {
      enabled: (showFinished && data.total_completed_tasks > 0) || fullOverdue,
    },
  });
  const historyReady = allTasks.data !== undefined && !allTasks.isError;
  const visible = (task: Parameters<typeof matchesPlanFilter>[0]) =>
    matchesPlanFilter(task, status, subject);
  const plan = getStudyPlan(
    data.tasks.filter(visible),
    asOf,
    sort,
    subjectNames,
  );
  const overdueList = sortPlanTasks(
    fullOverdue
      ? getStudyPlan((allTasks.data ?? []).filter(visible), asOf).overdue
      : data.overdue_tasks.filter(visible),
    "overdue",
    sort,
    subjectNames,
    asOf,
  );
  const overdueTotal = fullOverdue
    ? overdueList.length
    : customFilters && data.overdue_total <= overduePageSize
      ? overdueList.length
      : data.overdue_total;
  const shownOverdue = fullOverdue
    ? overdueList.slice(offset, offset + overduePageSize)
    : overdueList;
  const completed =
    showFinished && data.total_completed_tasks > 0 && historyReady
      ? sortPlanTasks(
          (allTasks.data ?? []).filter(
            (task) => task.status === "completed" && visible(task),
          ),
          "finished",
          sort,
          subjectNames,
          asOf,
        )
      : [];
  const visibleActive =
    plan.today.length +
    plan.missed.length +
    plan.week.length +
    plan.later.length +
    plan.undated.length +
    (historyReady || !fullOverdue ? overdueTotal : 0);

  useEffect(() => {
    let checkedDay = snapshotDay;
    let midnightTimer: number | undefined;
    function syncDay() {
      window.clearTimeout(midnightTimer);
      const now = new Date();
      const today = now.toDateString();
      if (today !== checkedDay) {
        checkedDay = today;
        void invalidateGetStudyPlan(queryClient);
      }
      const nextMidnight = new Date(
        now.getFullYear(),
        now.getMonth(),
        now.getDate() + 1,
      );
      midnightTimer = window.setTimeout(
        syncDay,
        nextMidnight.getTime() - now.getTime(),
      );
    }
    syncDay();
    window.addEventListener("focus", syncDay);
    document.addEventListener("visibilitychange", syncDay);
    return () => {
      window.clearTimeout(midnightTimer);
      window.removeEventListener("focus", syncDay);
      document.removeEventListener("visibilitychange", syncDay);
    };
  }, [queryClient, snapshotDay]);

  useEffect(() => {
    // When the last task on a page is completed, keep the page in range.
    if (
      offset > 0 &&
      offset >= overdueTotal &&
      (!fullOverdue || historyReady)
    ) {
      setOffset(
        Math.floor(Math.max(0, overdueTotal - 1) / overduePageSize) *
          overduePageSize,
      );
    }
  }, [offset, overdueTotal, fullOverdue, historyReady]);

  function resetLimits() {
    setOffset(0);
    setLaterLimit(laterPageSize);
    setUndatedLimit(laterPageSize);
    setFinishedLimit(completedPageSize);
  }

  function changePage(next: number) {
    startPaging(() => setOffset(next));
  }

  function resetFilters() {
    setStatus("all");
    setSubject(null);
    setSort("next");
    resetLimits();
  }

  const sortedSubjects = data.subjects.toSorted((a, b) =>
    a.name.localeCompare(b.name, "ru"),
  );
  const emptyFiltered =
    customFilters &&
    (showActive ? visibleActive === 0 : true) &&
    (showFinished ? completed.length === 0 : true) &&
    (!((showFinished && data.total_completed_tasks > 0) || fullOverdue) ||
      historyReady);

  return (
    <div className="min-w-0 flex-1 bg-[#f5f5f7] text-[#1d1d1f] dark:bg-background dark:text-foreground">
      <div className="mx-auto w-full max-w-6xl space-y-3.5 px-4 py-4 sm:space-y-6 sm:px-8 sm:py-10">
        <header className="flex flex-wrap items-center justify-between gap-2 sm:items-end sm:gap-3">
          <div className="min-w-0 space-y-1">
            <h1 className="text-[34px] leading-[1.08] font-semibold tracking-[-0.045em] sm:text-[44px]">
              План
            </h1>
            <p className="text-sm text-muted-foreground">
              <span className="sm:hidden">
                {formatStudyDate(plan.weekStart, "d MMM")} —{" "}
                {formatStudyDate(plan.weekEnd, "d MMM")}
              </span>
              <span className="hidden sm:inline">
                {formatStudyDate(plan.weekStart)} —{" "}
                {formatStudyDate(plan.weekEnd)}
              </span>
            </p>
          </div>
          {!emptyPlan && <QuickTaskButton subjects={data.subjects} />}
        </header>
        {user && !user.is_email_verified && (
          <aside aria-label="Подтверждение почты">
            <UnverifiedEmailCard userId={user.id} />
          </aside>
        )}
        {emptyPlan ? (
          <section className="space-y-3 rounded-[18px] bg-card p-5 shadow-[0_1px_3px_rgba(0,0,0,0.055)] ring-1 ring-black/[0.045] dark:ring-white/[0.07] sm:p-7">
            <div className="flex size-11 items-center justify-center text-[#0066cc] dark:text-[#66a7ff]">
              <CalendarDays aria-hidden="true" className="size-7" />
            </div>
            <h2 className="text-xl font-bold">Добавьте первую задачу</h2>
            <p className="max-w-md text-sm leading-relaxed text-muted-foreground">
              Укажите предмет и задачу. День работы и срок сдачи можно выбрать
              сейчас или добавить позже.
            </p>
            <QuickTaskButton subjects={data.subjects} />
          </section>
        ) : (
          <>
            <DashboardStats
              subjectCount={data.subjects.length}
              total={data.total_tasks}
              today={normalPlan.today.length}
              overdue={data.overdue_total}
              completed={data.total_completed_tasks}
              ongoing={data.total_ongoing_tasks}
            />

            <section
              aria-label="Фильтры и сортировка плана"
              className="rounded-[18px] bg-card p-3 shadow-[0_1px_3px_rgba(0,0,0,0.055)] ring-1 ring-black/[0.045] dark:ring-white/[0.07] sm:p-5"
            >
              <div
                className={cn(
                  "flex flex-wrap items-center justify-between gap-2",
                  !customFilters && "hidden sm:flex",
                )}
              >
                <h2 className="text-[15px] font-semibold tracking-[-0.02em]">
                  Показывать задачи
                </h2>
                {customFilters && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="min-h-11 font-medium text-[#0066cc] dark:text-[#66a7ff]"
                    onClick={resetFilters}
                  >
                    Сбросить
                  </Button>
                )}
              </div>
              <div
                className={cn(
                  "grid min-w-0 gap-2 sm:mt-3 sm:gap-4",
                  customFilters && "mt-2",
                  sortedSubjects.length > 1
                    ? "grid-cols-2 sm:grid-cols-3"
                    : "grid-cols-1 sm:grid-cols-2",
                )}
              >
                <PlanSelect
                  id="dashboard-status"
                  label="Статус"
                  value={status}
                  onChange={(v) => {
                    setStatus(v as PlanFilter);
                    resetLimits();
                  }}
                >
                  {Object.entries(statusLabels).map(([v, label]) => (
                    <option key={v} value={v}>
                      {label}
                    </option>
                  ))}
                </PlanSelect>
                {sortedSubjects.length > 1 && (
                  <div className="min-w-0">
                    <PlanSelect
                      id="dashboard-subject"
                      label="Предмет"
                      value={subject === null ? "" : String(subject)}
                      onChange={(v) => {
                        setSubject(v ? Number(v) : null);
                        resetLimits();
                      }}
                    >
                      <option value="">Все предметы</option>
                      {sortedSubjects.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.name}
                        </option>
                      ))}
                    </PlanSelect>
                  </div>
                )}
                <div
                  className={cn(
                    "min-w-0",
                    sortedSubjects.length > 1 && "col-span-2 sm:col-span-1",
                  )}
                >
                  <PlanSelect
                    id="dashboard-sort"
                    label="Сортировка"
                    value={sort}
                    onChange={(v) => {
                      setSort(v as PlanSort);
                      resetLimits();
                    }}
                  >
                    {Object.entries(PLAN_SORT_LABELS).map(([v, label]) => (
                      <option key={v} value={v}>
                        {label}
                      </option>
                    ))}
                  </PlanSelect>
                </div>
              </div>
              <p className="mt-1.5 text-xs leading-relaxed text-muted-foreground sm:mt-2">
                <span className="sm:hidden">
                  Внутри разделов · без дат в конце
                </span>
                <span className="hidden sm:inline">
                  Сортировка внутри разделов. Задачи без выбранной даты — в
                  конце.
                </span>
              </p>
            </section>

            {emptyFiltered && (
              <section
                role="status"
                className="rounded-[18px] bg-card p-4 text-sm text-muted-foreground"
              >
                По этим фильтрам задач нет. Попробуйте выбрать другой статус или
                предмет.
              </section>
            )}

            <div className="grid min-w-0 items-start gap-4 lg:grid-cols-2 lg:gap-5">
              {showActive && (
                <>
                  {plan.today.length > 0 && (
                    <PlanSection
                      id="plan-today"
                      group="today"
                      title="Сегодня"
                      empty="На сегодня задач нет."
                      tasks={plan.today}
                      subjectNames={subjectNames}
                    />
                  )}
                  {(overdueTotal > 0 || (fullOverdue && !historyReady)) && (
                    <PlanSection
                      id="plan-overdue"
                      group="overdue"
                      title="Просрочено"
                      empty={
                        fullOverdue && !historyReady
                          ? allTasks.isError
                            ? "Не удалось загрузить весь список."
                            : "Загружаем список…"
                          : offset > 0
                            ? "На этой странице задач нет."
                            : "Просроченных задач нет."
                      }
                      tasks={
                        fullOverdue && !historyReady ? noTasks : shownOverdue
                      }
                      count={fullOverdue && !historyReady ? null : overdueTotal}
                      subjectNames={subjectNames}
                    >
                      {fullOverdue && allTasks.isError && (
                        <HistoryRetry retry={() => void allTasks.refetch()} />
                      )}
                      {(!fullOverdue || historyReady) &&
                        (offset > 0 || overdueTotal > overduePageSize) && (
                          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-black/[0.07] py-2 text-sm dark:border-white/[0.1]">
                            <span
                              aria-live="polite"
                              className="text-muted-foreground"
                            >
                              {shownOverdue.length > 0
                                ? `${offset + 1}–${offset + shownOverdue.length} из ${overdueTotal}`
                                : `Всего ${overdueTotal}`}
                            </span>
                            <div className="flex gap-2">
                              <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                className="min-h-11"
                                disabled={paging || offset === 0}
                                onClick={() =>
                                  changePage(offset - overduePageSize)
                                }
                              >
                                Назад
                              </Button>
                              <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                className="min-h-11"
                                disabled={
                                  paging ||
                                  offset + overduePageSize >= overdueTotal
                                }
                                onClick={() =>
                                  changePage(offset + overduePageSize)
                                }
                              >
                                Дальше
                              </Button>
                            </div>
                          </div>
                        )}
                    </PlanSection>
                  )}
                  {plan.missed.length > 0 && (
                    <PlanSection
                      id="plan-missed"
                      group="missed"
                      title="Пропущенные дни работы"
                      tasks={plan.missed}
                      subjectNames={subjectNames}
                    />
                  )}
                  {plan.week.length > 0 && (
                    <PlanSection
                      id="plan-week"
                      group="week"
                      title="На неделе"
                      empty="До конца недели задач нет."
                      tasks={plan.week}
                      subjectNames={subjectNames}
                    />
                  )}
                  {plan.later.length > 0 && (
                    <PlanSection
                      id="plan-later"
                      group="later"
                      title="Позже"
                      tasks={plan.later.slice(0, laterLimit)}
                      count={plan.later.length}
                      subjectNames={subjectNames}
                    >
                      <MoreRows
                        length={plan.later.length}
                        limit={laterLimit}
                        initial={laterPageSize}
                        onLimit={setLaterLimit}
                      />
                    </PlanSection>
                  )}
                  {plan.undated.length > 0 && (
                    <PlanSection
                      id="plan-undated"
                      group="undated"
                      title="Без даты"
                      tasks={plan.undated.slice(0, undatedLimit)}
                      count={plan.undated.length}
                      subjectNames={subjectNames}
                    >
                      <MoreRows
                        length={plan.undated.length}
                        limit={undatedLimit}
                        initial={laterPageSize}
                        onLimit={setUndatedLimit}
                      />
                    </PlanSection>
                  )}
                </>
              )}
              {showFinished &&
                (data.total_completed_tasks > 0 || status === "completed") && (
                  <PlanSection
                    id="plan-finished"
                    group="finished"
                    title="Выполнено"
                    tasks={completed.slice(0, finishedLimit)}
                    count={
                      historyReady
                        ? completed.length
                        : subject === null
                          ? data.total_completed_tasks
                          : null
                    }
                    empty={
                      data.total_completed_tasks === 0
                        ? "Пока нет выполненных задач."
                        : allTasks.isError
                          ? "Не удалось загрузить завершённые задачи."
                          : historyReady
                            ? "Нет выполненных задач по этим фильтрам."
                            : "Загружаем завершённые задачи…"
                    }
                    subjectNames={subjectNames}
                  >
                    {allTasks.isError && (
                      <HistoryRetry retry={() => void allTasks.refetch()} />
                    )}
                    <MoreRows
                      length={completed.length}
                      limit={finishedLimit}
                      initial={completedPageSize}
                      onLimit={setFinishedLimit}
                    />
                  </PlanSection>
                )}
            </div>
          </>
        )}
      </div>
    </div>
  );
}

function PlanSelect({
  id,
  label,
  value,
  onChange,
  children,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  children: React.ReactNode;
}) {
  return (
    <div className="min-w-0 space-y-1">
      <label
        htmlFor={id}
        className="block text-xs font-medium text-muted-foreground"
      >
        {label}
      </label>
      <div className="relative min-w-0">
        <select
          id={id}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          className="block h-11 min-h-11 w-full min-w-0 appearance-none truncate rounded-[10px] bg-[#f5f5f7] px-3 pr-8 text-sm font-medium text-foreground outline-offset-2 focus-visible:outline-2 focus-visible:outline-[#0066cc] dark:bg-white/[0.07]"
        >
          {children}
        </select>
        <ChevronDown
          className="pointer-events-none absolute top-1/2 right-2 size-4 -translate-y-1/2 text-muted-foreground"
          aria-hidden="true"
        />
      </div>
    </div>
  );
}

function HistoryRetry({ retry }: { retry: () => void }) {
  return (
    <div className="border-t p-3">
      <Button
        type="button"
        variant="outline"
        className="min-h-11"
        onClick={retry}
      >
        Повторить загрузку
      </Button>
    </div>
  );
}

function MoreRows({
  length,
  limit,
  initial,
  onLimit,
}: {
  length: number;
  limit: number;
  initial: number;
  onLimit: (limit: number) => void;
}) {
  if (length <= initial) return null;
  const allVisible = limit >= length;
  return (
    <div className="flex flex-wrap items-center gap-2 border-t border-black/[0.07] py-2 dark:border-white/[0.1]">
      <span className="text-sm text-muted-foreground" aria-live="polite">
        Показано {Math.min(limit, length)} из {length}
      </span>
      <Button
        type="button"
        variant="ghost"
        className="ml-auto min-h-11 text-[#0066cc] dark:text-[#66a7ff]"
        onClick={() => onLimit(allVisible ? initial : limit + initial)}
      >
        {allVisible ? "Свернуть" : "Показать ещё"}
      </Button>
    </div>
  );
}

const statCards = [
  { label: "Сегодня", key: "today" },
  { label: "Просрочено", key: "overdue" },
  { label: "В процессе", key: "ongoing" },
  { label: "Выполнено", key: "completed" },
] as const;

function DashboardStats(props: {
  subjectCount: number;
  total: number;
  today: number;
  overdue: number;
  completed: number;
  ongoing: number;
}) {
  const percent = props.total
    ? Math.round((props.completed / props.total) * 100)
    : 0;
  return (
    <section
      aria-labelledby="dashboard-stats"
      className="space-y-2.5 rounded-[18px] bg-card p-3 shadow-[0_1px_3px_rgba(0,0,0,0.055)] ring-1 ring-black/[0.045] dark:ring-white/[0.07] sm:space-y-4 sm:p-5"
    >
      <div className="sr-only sm:not-sr-only sm:flex sm:flex-wrap sm:items-baseline sm:justify-between sm:gap-1.5">
        <h2
          id="dashboard-stats"
          className="text-[15px] font-semibold tracking-[-0.02em]"
        >
          Статистика по всем задачам
        </h2>
        <span className="text-xs tabular-nums text-muted-foreground">
          {props.subjectCount} предм. · {props.total} задач
        </span>
      </div>
      <dl className="grid grid-cols-2 gap-x-3 gap-y-2 min-[375px]:grid-cols-4 min-[375px]:gap-x-2 sm:gap-0 sm:divide-x sm:divide-black/[0.07] dark:sm:divide-white/[0.1]">
        {statCards.map(({ label, key }) => (
          <div
            key={key}
            className="flex min-w-0 items-baseline gap-1.5 min-[375px]:block sm:px-5 sm:first:pl-0"
          >
            <dt className="order-2 text-[11px] leading-snug font-medium text-muted-foreground sm:text-xs">
              {label}
            </dt>
            <dd className="order-1 text-[24px] leading-none font-semibold tracking-[-0.045em] tabular-nums min-[375px]:mt-1 min-[375px]:text-[26px] sm:text-[32px]">
              {props[key]}
            </dd>
          </div>
        ))}
      </dl>
      <div className="flex items-center gap-2 border-t border-black/[0.06] pt-2 dark:border-white/[0.1] sm:gap-3 sm:pt-3">
        <span className="shrink-0 text-[11px] tabular-nums text-muted-foreground sm:hidden">
          {props.total} задач
        </span>
        <progress
          value={props.completed}
          max={props.total || 1}
          aria-label="Доля выполненных задач среди всех задач"
          className="h-1.5 min-w-0 flex-1 appearance-none overflow-hidden rounded-full bg-[#e5e5ea] accent-[#0071e3] [&::-webkit-progress-bar]:bg-[#e5e5ea] [&::-webkit-progress-value]:bg-[#0071e3] [&::-moz-progress-bar]:bg-[#0071e3] dark:bg-white/[0.12] dark:[&::-webkit-progress-bar]:bg-white/[0.12]"
        />
        <span className="shrink-0 text-xs font-medium tabular-nums text-muted-foreground">
          {percent}% выполнено
        </span>
      </div>
    </section>
  );
}

function DashboardSkeleton() {
  return (
    <div
      role="status"
      className="mx-auto w-full max-w-6xl space-y-4 px-4 py-6 sm:px-6"
    >
      <span className="sr-only">Загружаем план</span>
      <div className="h-10 w-36 rounded bg-muted motion-safe:animate-pulse" />
      {[1, 2, 3].map((row) => (
        <div
          key={row}
          className="h-24 rounded-2xl border bg-muted motion-safe:animate-pulse"
        />
      ))}
    </div>
  );
}
