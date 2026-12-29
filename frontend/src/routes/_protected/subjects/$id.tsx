import { createFileRoute, Link, notFound } from "@tanstack/react-router";
import {
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type KeyboardEvent,
} from "react";
import {
  CalendarDays,
  Search,
  ArrowLeft,
  Pencil,
  CheckCircle2,
  AlertCircle,
  CalendarClock,
  BookOpen,
} from "lucide-react";

import { TaskList } from "@/widgets/task-list";
import {
  getTaskCountLabel,
  TYPE_LABELS,
} from "@/entities/task/model/presentation";
import {
  filterTasksByType,
  subjectTaskViewSchema,
  type SubjectTaskView,
  type TaskTypeFilter,
} from "@/entities/task/model/filters";
import {
  matchesTaskState,
  sortSubjectTasks,
  taskTiming,
  TASK_TIMING,
  type TaskStateFilter,
  type TaskSort,
} from "@/entities/task/model/task-timing";
import { getTaskTypeCounts } from "@/entities/task/model/task-type-counts";
import { SubjectFilesSidebar } from "@/features/subject/attachments/subject-files-sidebar";
import { CreateSubjectDialog } from "@/features/subject/create-subject/ui/create-subject-dialog";
import { CreateTaskButton } from "@/features/task/create-task";
import { UpdateSubjectEventDialog } from "@/features/subject/update-subject";
import { StudyReminderButton } from "@/features/reminders/study-reminder-button";
import { Button } from "@/shared/ui/button";
import {
  ApiError,
  getGetSubjectQueryOptions,
  getGetSubjectTasksQueryOptions,
  useGetSubjectSuspense,
  useGetSubjectTasksSuspense,
} from "@/shared/api";
import { EXAM_TYPE_LABELS } from "@/entities/subject";
import { formatStudyDate } from "@/shared/lib/study-date";
import { cn } from "@/shared/lib/cn";

const EMPTY_FILES: [] = [];
const SUBJECT_DESKTOP_QUERY = "(min-width: 64rem)";

function subscribeToSubjectLayout(onChange: () => void) {
  const media = window.matchMedia(SUBJECT_DESKTOP_QUERY);
  media.addEventListener("change", onChange);
  return () => media.removeEventListener("change", onChange);
}

type SubjectPanel = "tasks" | "materials";

type SubjectSearch = SubjectTaskView & {
  task?: number;
  event?: boolean;
  view?: "materials";
};

export const Route = createFileRoute("/_protected/subjects/$id")({
  params: {
    parse: (params) => {
      const id = Number(params.id);

      if (!Number.isInteger(id) || id <= 0) {
        throw notFound();
      }

      return { id };
    },
    stringify: ({ id }) => ({ id: String(id) }),
  },
  validateSearch: (search: Record<string, unknown>): SubjectSearch => {
    const task =
      typeof search.task === "number" &&
      Number.isSafeInteger(search.task) &&
      search.task > 0
        ? search.task
        : undefined;
    const event =
      task === undefined && search.event === true ? true : undefined;
    return {
      task,
      event,
      view:
        task === undefined && event === undefined && search.view === "materials"
          ? "materials"
          : undefined,
      ...subjectTaskViewSchema.parse(search),
    };
  },
  loader: async ({ context: { queryClient }, params: { id } }) => {
    try {
      await Promise.all([
        queryClient.ensureQueryData(getGetSubjectQueryOptions(id)),
        queryClient.ensureQueryData(getGetSubjectTasksQueryOptions(id)),
      ]);
    } catch (error) {
      if (error instanceof ApiError && error.status === 404) {
        throw notFound();
      }

      throw error;
    }
  },
  component: SubjectPage,
});

function SubjectPage() {
  const { id } = Route.useParams();
  const {
    task: focusedTaskId,
    event: focusedEvent,
    type: selectedType,
    sort,
    state,
    view,
  } = Route.useSearch();
  const navigate = Route.useNavigate();

  const { data: subject } = useGetSubjectSuspense(id);
  const { data: tasks } = useGetSubjectTasksSuspense(id);

  const [eventDialogOpen, setEventDialogOpen] = useState(false);
  const [editingSubject, setEditingSubject] = useState(false);
  const eventRef = useRef<HTMLElement>(null);
  const compact = useSyncExternalStore(
    subscribeToSubjectLayout,
    () => !window.matchMedia(SUBJECT_DESKTOP_QUERY).matches,
    () => false,
  );
  const activePanel: SubjectPanel = view ?? "tasks";
  const materialsSelected = activePanel === "materials";
  const taskTabRef = useRef<HTMLButtonElement>(null);
  const materialsTabRef = useRef<HTMLButtonElement>(null);
  const files = subject.files ?? EMPTY_FILES;

  function selectPanel(panel: SubjectPanel) {
    void navigate({
      search: (previous) => ({
        ...previous,
        view: panel === "materials" ? "materials" : undefined,
        // A task/event deep link always opens its own panel. Explicitly
        // choosing materials clears the old focus target.
        task: panel === "materials" ? undefined : previous.task,
        event: panel === "materials" ? undefined : previous.event,
      }),
    });
  }

  function handleTabKeys(event: KeyboardEvent<HTMLButtonElement>) {
    if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
    event.preventDefault();
    const next =
      event.key === "Home"
        ? "tasks"
        : event.key === "End"
          ? "materials"
          : materialsSelected
            ? "tasks"
            : "materials";
    (next === "materials" ? materialsTabRef : taskTabRef).current?.focus();
    selectPanel(next);
  }

  useEffect(() => {
    if (focusedEvent) eventRef.current?.focus();
  }, [focusedEvent]);

  const types = getTaskTypeCounts(tasks);
  if (selectedType && !types.some((entry) => entry.type === selectedType))
    types.push({ type: selectedType, count: 0 });
  const activeType = selectedType ?? "all";
  const focusedTask = tasks.find((task) => task.id === focusedTaskId);
  const activeState: TaskStateFilter = state ?? "all";
  const activeSort: TaskSort = sort ?? "urgency";
  const now = new Date();
  const completedCount = tasks.filter(
    (task) => task.status === "completed",
  ).length;
  const activeCount = tasks.length - completedCount;
  const overdueCount = tasks.filter(
    (task) => taskTiming(task, now) === "overdue",
  ).length;
  const todayCount = tasks.filter(
    (task) => taskTiming(task, now) === "today",
  ).length;
  const matchingTasks = filterTasksByType(tasks, activeType, focusedTaskId);
  const visibleTasks = sortSubjectTasks(
    matchingTasks.filter(
      (task) =>
        matchesTaskState(task, activeState) || task.id === focusedTaskId,
    ),
    activeSort,
    now,
  );
  const progress = tasks.length
    ? Math.round((completedCount / tasks.length) * 100)
    : 0;

  function selectState(next: TaskStateFilter) {
    void navigate({
      search: (previous) => ({
        ...previous,
        state: next === "all" ? undefined : next,
        task: undefined,
        event: undefined,
        view: undefined,
      }),
    });
  }

  function selectType(type: TaskTypeFilter) {
    void navigate({
      search: (previous) => ({
        ...previous,
        type: type === "all" ? undefined : type,
        task: undefined,
        event: undefined,
        view: undefined,
      }),
    });
  }

  return (
    <div className="min-h-screen bg-[#f5f5f7] dark:bg-background">
      <div className="mx-auto flex w-full max-w-6xl flex-col gap-6 px-4 py-3 sm:px-6 sm:py-8 lg:flex-row">
        <div className="min-w-0 flex-1">
          <Link
            to="/subjects"
            className="
              group mb-2 inline-flex min-h-11 items-center gap-1.5 sm:mb-4
              rounded-xl bg-transparent py-1.5 pl-1 pr-3.5
              text-sm font-medium text-muted-foreground
              transition-all duration-200
              hover:bg-muted hover:text-foreground
              focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40
            "
          >
            <ArrowLeft
              size={16}
              strokeWidth={2}
              className="transition-transform duration-200 group-hover:-translate-x-0.5"
            />
            Предметы
          </Link>

          <header className="overflow-hidden rounded-[18px] border-0 bg-card shadow-none">
            <div className="flex flex-wrap items-center justify-between gap-2 p-3 sm:gap-3 sm:p-5">
              <div className="min-w-0">
                <p className="mb-1 inline-flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
                  <BookOpen aria-hidden="true" className="size-4" />{" "}
                  {subject.type === "university"
                    ? "Университетский предмет"
                    : "Личный предмет"}
                </p>
                <h1 className="text-[26px] sm:text-[36px] font-semibold tracking-[-0.045em] wrap-anywhere text-foreground">
                  {subject.name}
                </h1>

                <p className="mt-1 text-sm text-muted-foreground">
                  {tasks.length} {getTaskCountLabel(tasks.length)}
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <Button
                  type="button"
                  variant="outline"
                  size="lg"
                  aria-label="Редактировать предмет"
                  title="Редактировать предмет"
                  className="max-sm:size-11 max-sm:px-0"
                  onClick={() => setEditingSubject(true)}
                >
                  <Pencil aria-hidden="true" />
                  <span className="hidden sm:inline">
                    Редактировать предмет
                  </span>
                </Button>
                <div className={cn(materialsSelected && "hidden lg:block")}>
                  <CreateTaskButton subjectId={id} />
                </div>
              </div>
            </div>
            <div
              className={cn(
                "border-t px-3 py-2 sm:px-5 sm:py-3",
                materialsSelected && "hidden lg:block",
              )}
            >
              <div className="mb-2 flex items-center justify-between gap-2 text-sm">
                <span className="inline-flex items-center gap-1.5 font-medium text-muted-foreground">
                  <CheckCircle2
                    className="size-4 text-[#167345] dark:text-green-300"
                    aria-hidden="true"
                  />{" "}
                  Выполнено {completedCount} из {tasks.length}
                </span>
                <span className="font-semibold tabular-nums text-foreground">
                  {progress}%
                </span>
              </div>
              <div
                role="progressbar"
                aria-label="Прогресс предмета"
                aria-valuenow={progress}
                aria-valuemin={0}
                aria-valuemax={100}
                className="h-1.5 overflow-hidden rounded-full bg-[#e5e5e7] dark:bg-muted"
              >
                <div
                  className="h-full rounded-full bg-[#0071e3]"
                  style={{ width: progress + "%" }}
                />
              </div>
              <div className="mt-3 grid grid-cols-3 divide-x divide-[#e5e5e7] dark:divide-border">
                {[
                  {
                    label: "Активные",
                    count: activeCount,
                    icon: BookOpen,
                    className: TASK_TIMING.planned.badge,
                  },
                  {
                    label: "Сегодня",
                    count: todayCount,
                    icon: CalendarClock,
                    className: TASK_TIMING.today.badge,
                  },
                  {
                    label: "Просрочено",
                    count: overdueCount,
                    icon: AlertCircle,
                    className: TASK_TIMING.overdue.badge,
                  },
                ].map(({ label, count, icon: Icon, className }) => (
                  <div
                    key={label}
                    className="min-w-0 px-2 py-1 first:pl-0 sm:px-4"
                  >
                    <div className="text-xl sm:text-2xl font-semibold tracking-tight tabular-nums text-foreground">
                      {count}
                    </div>
                    <div
                      className={cn(
                        "flex items-center gap-1 text-[11px] font-medium leading-tight sm:text-xs",
                        className,
                      )}
                    >
                      <Icon className="size-3 shrink-0" aria-hidden="true" />{" "}
                      {label}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </header>

          <div
            role="tablist"
            aria-label="Разделы предмета"
            className="mt-4 grid grid-cols-2 gap-1 rounded-xl bg-[#e8e8ed] dark:bg-muted p-1 lg:hidden"
          >
            <button
              ref={taskTabRef}
              id="subject-tasks-tab"
              type="button"
              role="tab"
              aria-selected={!materialsSelected}
              aria-controls="subject-tasks-panel"
              tabIndex={materialsSelected ? -1 : 0}
              onClick={() => selectPanel("tasks")}
              onKeyDown={handleTabKeys}
              className={cn(
                "flex min-h-11 min-w-0 items-center justify-center gap-1.5 rounded-lg px-2 text-sm font-semibold text-studify-muted focus-visible:outline-2 focus-visible:outline-studify-active",
                !materialsSelected && "bg-card text-foreground shadow-sm",
              )}
            >
              Задачи
              <span className="text-xs tabular-nums">{tasks.length}</span>
            </button>
            <button
              ref={materialsTabRef}
              id="subject-materials-tab"
              type="button"
              role="tab"
              aria-selected={materialsSelected}
              aria-controls="subject-materials-panel"
              tabIndex={materialsSelected ? 0 : -1}
              onClick={() => selectPanel("materials")}
              onKeyDown={handleTabKeys}
              className={cn(
                "flex min-h-11 min-w-0 items-center justify-center gap-1.5 rounded-lg px-2 text-sm font-semibold text-studify-muted focus-visible:outline-2 focus-visible:outline-studify-active",
                materialsSelected && "bg-card text-foreground shadow-sm",
              )}
            >
              Материалы
              <span className="text-xs tabular-nums">{files.length}</span>
            </button>
          </div>

          <div
            id="subject-tasks-panel"
            role={compact ? "tabpanel" : undefined}
            aria-labelledby={compact ? "subject-tasks-tab" : undefined}
            tabIndex={compact ? 0 : undefined}
            className={cn(
              "min-w-0 rounded-lg focus-visible:outline-2 focus-visible:outline-studify-active lg:block",
              materialsSelected ? "hidden" : "block",
            )}
          >
            {(subject.type === "university" || subject.exam_date) && (
              <section
                ref={eventRef}
                tabIndex={focusedEvent ? -1 : undefined}
                aria-label="Событие предмета"
                className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-[16px] border-0 bg-card p-3 sm:px-5 sm:py-4 focus:outline-2 focus:outline-ring"
              >
                <div className="min-w-0 space-y-0.5">
                  <p className="text-xs font-medium text-muted-foreground">
                    Событие предмета
                  </p>
                  <h2 className="text-sm font-semibold">
                    {EXAM_TYPE_LABELS[subject.exam_type]}
                  </h2>
                  <p className="text-xs text-muted-foreground">
                    {subject.exam_date
                      ? formatStudyDate(subject.exam_date, "d MMMM yyyy")
                      : "Дата ещё не назначена"}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-1">
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="min-h-11 max-sm:size-11 max-sm:px-0"
                    aria-label={
                      subject.exam_date ? "Изменить дату" : "Назначить дату"
                    }
                    title={
                      subject.exam_date ? "Изменить дату" : "Назначить дату"
                    }
                    onClick={() => setEventDialogOpen(true)}
                  >
                    <CalendarDays aria-hidden="true" />
                    <span className="hidden sm:inline">
                      {subject.exam_date ? "Изменить дату" : "Назначить дату"}
                    </span>
                  </Button>
                  {subject.exam_date && (
                    <StudyReminderButton
                      target="subject"
                      id={id}
                      name={subject.name}
                    />
                  )}
                </div>
              </section>
            )}

            {tasks.length > 0 && (
              <div className="mt-3 space-y-2 rounded-[16px] bg-card p-2.5 sm:mt-4 sm:space-y-3 sm:p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div
                    role="group"
                    aria-label="По состоянию"
                    className="grid w-full grid-cols-4 gap-1 rounded-xl bg-[#f0f0f3] dark:bg-muted p-1 sm:flex sm:w-auto sm:items-center"
                  >
                    {(
                      [
                        {
                          value: "all",
                          text: "Все",
                          count: tasks.length,
                        },
                        {
                          value: "active",
                          text: "Активные",
                          count: activeCount,
                        },
                        {
                          value: "ongoing",
                          text: "В процессе",
                          count: tasks.filter(
                            (task) => task.status === "ongoing",
                          ).length,
                        },
                        {
                          value: "completed",
                          text: "Выполненные",
                          count: completedCount,
                        },
                      ] as const
                    ).map(({ value, text, count }) => (
                      <button
                        key={value}
                        type="button"
                        onClick={() => selectState(value)}
                        aria-pressed={activeState === value}
                        aria-label={`${text} ${count}`}
                        className={cn(
                          "min-h-11 min-w-0 rounded-lg px-0.5 text-[11px] leading-tight font-medium focus-visible:outline-2 focus-visible:outline-ring sm:px-3 sm:text-xs",
                          activeState === value
                            ? "bg-card shadow-sm text-foreground font-semibold"
                            : "text-muted-foreground hover:bg-card/70",
                        )}
                      >
                        {value === "completed" ? (
                          <>
                            <span className="sm:hidden">Готовые</span>
                            <span className="hidden sm:inline">{text}</span>
                          </>
                        ) : (
                          text
                        )}{" "}
                        <span className="block text-xs tabular-nums opacity-80 sm:inline">
                          {count}
                        </span>
                      </button>
                    ))}
                  </div>
                </div>
                <div
                  className="flex flex-wrap items-center gap-1.5 border-t pt-2 sm:gap-2 sm:pt-3"
                  role="group"
                  aria-label="По типу задачи"
                >
                  <button
                    type="button"
                    onClick={() => selectType("all")}
                    aria-pressed={activeType === "all"}
                    className={`
                    min-h-11 rounded-full border border-transparent px-3
                    text-xs font-medium
                    transition-all duration-200
                    ${
                      activeType === "all"
                        ? "bg-[#e9e9ed] text-foreground dark:bg-muted"
                        : "text-muted-foreground hover:bg-muted hover:text-foreground"
                    }
                  `}
                  >
                    Все
                  </button>

                  {types.map(({ type, count }) => (
                    <button
                      key={type}
                      type="button"
                      onClick={() => selectType(type)}
                      aria-pressed={activeType === type}
                      className={`
                      min-h-11 rounded-full border border-transparent px-3
                      text-xs font-medium
                      transition-all duration-200
                      ${
                        activeType === type
                          ? "bg-[#e9e9ed] text-foreground dark:bg-muted"
                          : "text-muted-foreground hover:bg-muted hover:text-foreground"
                      }
                    `}
                    >
                      {TYPE_LABELS[type]}

                      <span className="ml-1.5 opacity-60">{count}</span>
                    </button>
                  ))}
                  <Link
                    to="/search"
                    search={{ kind: "task", subject: id }}
                    className="inline-flex min-h-10 items-center gap-1.5 rounded-lg px-2 text-xs font-medium text-foreground hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring"
                  >
                    <Search className="size-4" aria-hidden="true" /> Поиск задач
                  </Link>
                </div>
                <div className="flex flex-wrap items-center gap-2 border-t pt-2 text-sm text-muted-foreground sm:pt-3">
                  <label
                    htmlFor="subject-task-sort"
                    className="sr-only shrink-0 font-medium sm:not-sr-only"
                  >
                    Сортировка
                  </label>
                  <select
                    id="subject-task-sort"
                    className="form-control h-11 min-h-11 min-w-0 w-full sm:w-auto rounded-xl border-transparent bg-[#f5f5f7] dark:bg-muted"
                    value={activeSort}
                    onChange={(event) => {
                      const value = event.currentTarget.value as TaskSort;
                      const next = value === "urgency" ? undefined : value;
                      void navigate({
                        search: (previous) => ({ ...previous, sort: next }),
                      });
                    }}
                  >
                    <option value="urgency">Сначала срочные</option>
                    <option value="deadline">По сроку сдачи</option>
                    <option value="planned">По дню работы</option>
                    <option value="priority">По приоритету</option>
                    <option value="recent">Сначала новые</option>
                  </select>
                </div>
              </div>
            )}

            <div className="mt-4">
              {focusedTaskId !== undefined && !focusedTask && (
                <p role="status" className="text-sm text-muted-foreground">
                  Эта задача больше не доступна в предмете.
                </p>
              )}
              {selectedType &&
                focusedTask &&
                focusedTask.type !== selectedType && (
                  <p
                    role="status"
                    className="mb-2 text-sm text-muted-foreground"
                  >
                    Задача из ссылки показана вместе с задачами выбранного типа.
                  </p>
                )}
              {focusedTask && !matchesTaskState(focusedTask, activeState) && (
                <p role="status" className="mb-2 text-sm text-muted-foreground">
                  Задача из ссылки показана независимо от выбранного состояния.
                </p>
              )}
              <TaskList
                tasks={visibleTasks}
                focusedTaskId={focusedTaskId}
                emptyMessage={
                  activeState !== "all"
                    ? "Нет задач с выбранным состоянием и типом."
                    : activeType === "all"
                      ? undefined
                      : "Задач этого типа пока нет."
                }
              />
            </div>
          </div>
        </div>

        <div
          id="subject-materials-panel"
          role={compact ? "tabpanel" : undefined}
          aria-labelledby={compact ? "subject-materials-tab" : undefined}
          tabIndex={compact ? 0 : undefined}
          className={cn(
            "w-full shrink-0 rounded-xl focus-visible:outline-2 focus-visible:outline-studify-active lg:block lg:w-72",
            materialsSelected ? "block" : "hidden",
          )}
        >
          <SubjectFilesSidebar files={files} subjectId={id} />
        </div>
      </div>

      {editingSubject && (
        <CreateSubjectDialog
          open
          subject={subject}
          onOpenChange={setEditingSubject}
        />
      )}
      {eventDialogOpen && (
        <UpdateSubjectEventDialog
          subject={subject}
          open={eventDialogOpen}
          onOpenChange={setEventDialogOpen}
        />
      )}
    </div>
  );
}
