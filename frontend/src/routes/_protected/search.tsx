import { createFileRoute, Link } from "@tanstack/react-router";
import { useRef, useState } from "react";
import {
  CheckCircle2,
  Circle,
  CircleDot,
  Clock3,
  Flag,
  FolderOpen,
  TriangleAlert,
  ChevronDown,
  ChevronRight,
  Search,
  SlidersHorizontal,
  X,
} from "lucide-react";
import { z } from "zod";
import { isToday } from "date-fns";
import {
  getTaskDeadline,
  isTaskDeadlineOverdue,
} from "@/entities/task/model/dates";
import { STATUS_CONFIG } from "@/entities/task/model/presentation";
import {
  GetStudySearchDue,
  GetStudySearchKind,
  GetStudySearchSort,
  TaskStatus,
  type StudySearchResult,
  useGetStudySearch,
  useGetUserSubjects,
} from "@/shared/api";
import { formatStudyDate } from "@/shared/lib/study-date";
import { Button } from "@/shared/ui/button";
import { FormField } from "@/shared/ui/form-field";
import { Input } from "@/shared/ui/input";
import { cn } from "@/shared/lib/cn";

const pageSize = 25;
const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
const selectClass = "form-control min-h-11 w-full";

const searchKind = z.enum(["all", ...Object.values(GetStudySearchKind)]);
const searchSchema = z.object({
  q: z
    .union([z.string(), z.number(), z.boolean(), z.null()])
    .transform((value) => {
      const text = String(value).replaceAll("\0", "").trim();
      return Array.from(text).slice(0, 100).join("") || undefined;
    })
    .optional()
    .catch(undefined),
  kind: searchKind.optional().catch(undefined),
  subject: z.int().positive().optional().catch(undefined),
  status: z.enum(TaskStatus).optional().catch(undefined),
  due: z.enum(GetStudySearchDue).optional().catch(undefined),
  sort: z.enum(GetStudySearchSort).optional().catch(undefined),
  page: z
    .int()
    .min(1)
    .max(Math.floor(Number.MAX_SAFE_INTEGER / pageSize))
    .optional()
    .catch(undefined),
});

type SearchParams = z.infer<typeof searchSchema>;

function withDefaultKind(search: SearchParams) {
  // Links from a subject used to specify only its ID and search for tasks.
  return { ...search, kind: search.kind ?? (search.subject ? "task" : "all") };
}

type FilterKey = "kind" | "subject" | "status" | "due" | "sort";

const KIND_LABELS = {
  all: "Предметы и задачи",
  task: "Задачи",
  subject: "Предметы",
} as const;

const DUE_LABELS: Record<GetStudySearchDue, string> = {
  today: "Сегодня",
  week: "Ближайшие семь дней",
  overdue: "Просрочено",
  none: "Без срока",
};

const SORT_LABELS: Record<GetStudySearchSort, string> = {
  recent: "Сначала новые",
  due: "По сроку сдачи",
  name: "По названию",
  subject: "По предмету",
  status: "По статусу задачи",
};

function normalizeFilters(params: SearchParams) {
  const values = withDefaultKind(params);
  return searchSchema.parse({
    ...values,
    kind: values.kind === "all" && !values.subject ? undefined : values.kind,
    status: values.kind === "subject" ? undefined : values.status,
    due: values.kind === "subject" ? undefined : values.due,
    sort: values.sort === "recent" ? undefined : values.sort,
    page: undefined,
  });
}

function getAppliedFilters(
  params: SearchParams,
  subjects: { id: number; name: string }[] | undefined,
) {
  const values = withDefaultKind(params);
  const filters: { key: FilterKey; label: string }[] = [];
  if (values.kind !== "all") {
    filters.push({ key: "kind", label: KIND_LABELS[values.kind] });
  }
  if (values.subject) {
    const name = subjects?.find(({ id }) => id === values.subject)?.name;
    filters.push({
      key: "subject",
      label: name ? `Предмет: ${name}` : "Выбранный предмет",
    });
  }
  if (values.kind !== "subject" && values.status) {
    filters.push({
      key: "status",
      label: `Статус: ${STATUS_CONFIG[values.status].label}`,
    });
  }
  if (values.kind !== "subject" && values.due) {
    filters.push({ key: "due", label: `Срок: ${DUE_LABELS[values.due]}` });
  }
  if (values.sort && values.sort !== "recent") {
    filters.push({ key: "sort", label: SORT_LABELS[values.sort] });
  }
  return filters;
}

export const Route = createFileRoute("/_protected/search")({
  validateSearch: (search) => searchSchema.parse(search),
  component: SearchRoute,
});

function SearchRoute() {
  const applied = Route.useSearch({ structuralSharing: true });
  const navigate = Route.useNavigate();
  const [previousSearch, setPreviousSearch] = useState(applied);
  const [draft, setDraft] = useState(() => withDefaultKind(applied));
  const [filtersOpen, setFiltersOpen] = useState(false);
  const filterToggleRef = useRef<HTMLButtonElement>(null);
  const filtersPanelRef = useRef<HTMLDivElement>(null);
  const resetRef = useRef<HTMLButtonElement>(null);
  if (previousSearch !== applied) {
    setPreviousSearch(applied);
    setDraft(withDefaultKind(applied));
  }

  const page = applied.page ?? 1;
  const appliedKind = withDefaultKind(applied).kind;
  const subjects = useGetUserSubjects();
  const search = useGetStudySearch({
    q: applied.q,
    kind: appliedKind === "all" ? undefined : appliedKind,
    subject_id: applied.subject,
    status: appliedKind === "subject" ? undefined : applied.status,
    due: appliedKind === "subject" ? undefined : applied.due,
    sort: applied.sort,
    time_zone: timeZone,
    offset: (page - 1) * pageSize,
  });

  const appliedFilters = getAppliedFilters(applied, subjects.data);

  function apply(params: SearchParams = draft) {
    const next = normalizeFilters(params);
    setDraft(withDefaultKind(next));
    // Do not leave keyboard focus inside a collapsed mobile filter panel.
    if (
      filterToggleRef.current &&
      filterToggleRef.current.offsetParent !== null &&
      filtersPanelRef.current?.contains(document.activeElement)
    ) {
      filterToggleRef.current.focus();
    }
    setFiltersOpen(false);
    void navigate({ search: next });
  }

  function removeFilter(key: FilterKey) {
    // Removing a chip applies only that change to the actual query, not
    // unrelated unapplied edits in the expanded form. Preserve explicit
    // "all" when a subject is selected (old deep links infer task otherwise).
    const next: SearchParams = withDefaultKind(applied);
    next[key] = undefined;
    if (key === "kind") next.kind = "all";
    // The activated chip will be removed; give focus a stable home.
    resetRef.current?.focus();
    apply(next);
  }

  function reset() {
    setFiltersOpen(false);
    setDraft(withDefaultKind({}));
    void navigate({ search: {} });
  }

  function changePage(next: number) {
    void navigate({
      search: { ...applied, page: next === 1 ? undefined : next },
    });
  }

  return (
    <section className="mx-auto w-full max-w-4xl space-y-4 px-4 py-5 sm:px-6 sm:py-8">
      <header className="flex items-center gap-3">
        <span className="grid size-10 shrink-0 place-items-center text-studify-active">
          <Search aria-hidden="true" className="size-5" />
        </span>
        <div>
          <h1 className="text-3xl font-semibold tracking-tight">Поиск</h1>
          <p className="text-sm text-muted-foreground">
            По задачам и предметам
          </p>
        </div>
      </header>
      <form
        className="space-y-3 rounded-2xl border border-border bg-card p-3 sm:p-5"
        onSubmit={(event) => {
          event.preventDefault();
          apply();
        }}
      >
        <div className="flex items-end gap-2 sm:gap-3">
          <div className="min-w-0 flex-1">
            <FormField
              htmlFor="study-search-text"
              label="Название или описание"
            >
              <Input
                id="study-search-text"
                name="q"
                type="search"
                maxLength={100}
                value={draft.q ?? ""}
                onChange={(event) =>
                  setDraft({ ...draft, q: event.target.value })
                }
                controlSize="large"
                placeholder="Лабораторная"
              />
            </FormField>
          </div>
          <Button type="submit" size="lg" className="min-h-11 shrink-0">
            <Search aria-hidden="true" /> Найти
          </Button>
        </div>

        <div className="flex items-center justify-between gap-2 sm:justify-end">
          <Button
            type="button"
            variant="outline"
            size="lg"
            ref={filterToggleRef}
            aria-expanded={filtersOpen}
            aria-controls="study-search-filters"
            onClick={() => setFiltersOpen(!filtersOpen)}
            className="min-h-11 sm:hidden"
          >
            <SlidersHorizontal aria-hidden="true" />
            Фильтры
            {appliedFilters.length > 0 && (
              <span className="rounded-full bg-muted px-2 py-0.5 text-xs text-muted-foreground">
                {appliedFilters.length}
              </span>
            )}
            <ChevronDown
              aria-hidden="true"
              className={cn(
                "size-4 transition-transform",
                filtersOpen && "rotate-180",
              )}
            />
          </Button>
          <Button
            ref={resetRef}
            type="button"
            variant="ghost"
            size="lg"
            onClick={reset}
          >
            Сбросить
          </Button>
        </div>

        <div
          ref={filtersPanelRef}
          id="study-search-filters"
          className={cn(
            "gap-3 sm:grid sm:grid-cols-2 lg:grid-cols-3",
            filtersOpen ? "grid" : "hidden",
          )}
        >
          <FormField htmlFor="study-search-kind" label="Искать в">
            <select
              id="study-search-kind"
              className={selectClass}
              value={draft.kind}
              onChange={(event) =>
                setDraft({
                  ...draft,
                  kind: searchKind.parse(event.target.value),
                })
              }
            >
              <option value="all">Предметы и задачи</option>
              <option value="task">Задачи</option>
              <option value="subject">Предметы</option>
            </select>
          </FormField>
          <FormField htmlFor="study-search-subject" label="Предмет">
            <select
              id="study-search-subject"
              name="subject"
              className={selectClass}
              value={draft.subject ?? ""}
              onChange={(event) =>
                setDraft({
                  ...draft,
                  subject: Number(event.target.value) || undefined,
                })
              }
              disabled={subjects.isPending}
            >
              <option value="">Все предметы</option>
              {draft.subject &&
                !subjects.data?.some(({ id }) => id === draft.subject) && (
                  <option value={draft.subject}>Выбранный предмет</option>
                )}
              {subjects.data?.map((subject) => (
                <option key={subject.id} value={subject.id}>
                  {subject.name}
                </option>
              ))}
            </select>
          </FormField>
          <FormField htmlFor="study-search-sort" label="Сортировка">
            <select
              id="study-search-sort"
              name="sort"
              className={selectClass}
              value={draft.sort ?? "recent"}
              onChange={(event) =>
                setDraft({
                  ...draft,
                  sort: searchSchema.shape.sort.parse(event.target.value),
                })
              }
            >
              <option value="recent">Сначала новые</option>
              <option value="due">По сроку сдачи</option>
              <option value="name">По названию</option>
              <option value="subject">По предмету</option>
              <option value="status">По статусу задачи</option>
            </select>
          </FormField>
          {draft.kind !== "subject" && (
            <>
              <FormField htmlFor="study-search-status" label="Статус задачи">
                <select
                  id="study-search-status"
                  name="status"
                  className={selectClass}
                  value={draft.status ?? ""}
                  onChange={(event) =>
                    setDraft({
                      ...draft,
                      status: searchSchema.shape.status.parse(
                        event.target.value,
                      ),
                    })
                  }
                >
                  <option value="">Все статусы</option>
                  {Object.entries(STATUS_CONFIG).map(([name, status]) => (
                    <option value={name} key={name}>
                      {status.label}
                    </option>
                  ))}
                </select>
              </FormField>
              <FormField htmlFor="study-search-date" label="Срок сдачи">
                <select
                  id="study-search-date"
                  name="due"
                  className={selectClass}
                  value={draft.due ?? ""}
                  onChange={(event) =>
                    setDraft({
                      ...draft,
                      due: searchSchema.shape.due.parse(event.target.value),
                    })
                  }
                >
                  <option value="">Все сроки</option>
                  <option value="today">Сегодня</option>
                  <option value="week">Ближайшие семь дней</option>
                  <option value="overdue">Просрочено</option>
                  <option value="none">Без срока</option>
                </select>
              </FormField>
            </>
          )}
          <Button type="submit" size="lg" className="min-h-11 sm:hidden">
            Применить фильтры
          </Button>
        </div>
      </form>

      {appliedFilters.length > 0 && (
        <ul aria-label="Применённые фильтры" className="flex flex-wrap gap-1.5">
          {appliedFilters.map((filter) => (
            <li key={filter.key} className="min-w-0 max-w-full">
              <button
                type="button"
                onClick={() => removeFilter(filter.key)}
                aria-label={`Убрать фильтр: ${filter.label}`}
                title={filter.label}
                className="inline-flex min-h-11 max-w-full items-center gap-1.5 rounded-full border border-border bg-card px-3 text-xs font-medium text-foreground hover:bg-muted focus-visible:outline-2 focus-visible:outline-studify-active"
              >
                <span className="min-w-0 truncate">{filter.label}</span>
                <X className="size-3.5 shrink-0" aria-hidden="true" />
              </button>
            </li>
          ))}
        </ul>
      )}

      {search.isPending && (
        <p role="status" className="text-sm text-muted-foreground">
          Ищем…
        </p>
      )}
      {search.isError && (
        <div className="flex flex-wrap items-center gap-2">
          <p role="alert" className="text-sm text-destructive">
            Не удалось выполнить поиск.
          </p>
          <Button
            type="button"
            size="lg"
            variant="outline"
            onClick={() => void search.refetch()}
          >
            Повторить
          </Button>
        </div>
      )}
      {search.data && (
        <section
          aria-label="Результаты поиска"
          aria-busy={search.isFetching}
          className="space-y-3"
        >
          {search.data.items.length > 0 ? (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-base font-semibold">
                  Найдено на странице: {search.data.items.length}
                </h2>
                <select
                  aria-label="Порядок результатов"
                  className="form-control min-h-11 w-auto max-w-full sm:min-h-11"
                  value={applied.sort ?? "recent"}
                  onChange={(event) =>
                    apply({
                      ...withDefaultKind(applied),
                      sort: searchSchema.shape.sort.parse(event.target.value),
                    })
                  }
                >
                  {Object.entries(SORT_LABELS).map(([value, label]) => (
                    <option value={value} key={value}>
                      {label}
                    </option>
                  ))}
                </select>
              </div>
              <ul className="divide-y divide-border rounded-2xl border border-border bg-card px-3 sm:px-5">
                {search.data.items.map((item) => (
                  <ResultRow key={`${item.kind}-${item.id}`} item={item} />
                ))}
              </ul>
            </>
          ) : subjects.isSuccess && subjects.data.length === 0 ? (
            <div className="rounded-2xl border border-dashed bg-card p-5">
              <p className="font-semibold" role="status">
                У вас пока нет учебных предметов.
              </p>
              <p className="mt-1 text-sm text-muted-foreground">
                Добавьте предмет и первую задачу, чтобы находить их в поиске.
              </p>
              <Link
                to="/subjects"
                className="mt-3 inline-flex min-h-11 items-center gap-1.5 rounded-lg px-2 text-sm font-medium text-studify-active hover:bg-studify-wash focus-visible:outline-2 focus-visible:outline-studify-active"
              >
                Перейти к предметам
                <ChevronRight className="size-4" aria-hidden="true" />
              </Link>
            </div>
          ) : (
            <p
              role="status"
              className="rounded-2xl border border-dashed p-5 text-sm text-muted-foreground"
            >
              {page > 1
                ? "На этой странице больше нет результатов. Вернитесь назад."
                : "Ничего не найдено. Измените запрос или фильтры."}
            </p>
          )}
          {(page > 1 || search.data.has_more) && (
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <Button
                type="button"
                size="lg"
                variant="outline"
                disabled={page === 1 || search.isFetching}
                onClick={() => changePage(page - 1)}
              >
                Назад
              </Button>
              <span className="text-muted-foreground">Страница {page}</span>
              <Button
                type="button"
                size="lg"
                variant="outline"
                disabled={!search.data.has_more || search.isFetching}
                onClick={() => changePage(page + 1)}
              >
                Дальше
              </Button>
            </div>
          )}
        </section>
      )}
    </section>
  );
}

function ResultRow({ item }: { item: StudySearchResult }) {
  const isTask = item.kind === "task";
  const due = isTask ? getTaskDeadline(item) : null;
  const timing =
    item.status === "completed"
      ? "completed"
      : due && isTaskDeadlineOverdue(due, new Date())
        ? "overdue"
        : due && isToday(due.date)
          ? "today"
          : due
            ? "planned"
            : "undated";
  const tone = {
    completed: "text-emerald-700 dark:text-emerald-300",
    overdue: "text-rose-700 dark:text-rose-300",
    today: "text-amber-800 dark:text-amber-300",
    planned: "text-studify-active dark:text-blue-300",
    undated: "text-muted-foreground",
  }[timing];
  const Icon = !isTask
    ? FolderOpen
    : timing === "completed"
      ? CheckCircle2
      : timing === "overdue"
        ? TriangleAlert
        : timing === "today"
          ? Clock3
          : item.status === "ongoing"
            ? CircleDot
            : Circle;
  const dueHint =
    timing === "overdue"
      ? "Просрочено"
      : timing === "today"
        ? "Сдать сегодня"
        : null;
  const date = item.deadline_date ?? item.deadline ?? item.exam_date;
  const dateLabel = date
    ? formatStudyDate(
        date,
        item.deadline && !item.deadline_date
          ? "d MMM yyyy, HH:mm"
          : "d MMM yyyy",
      )
    : undefined;
  return (
    <li>
      <Link
        to="/subjects/$id"
        params={{ id: item.subject_id }}
        search={{ task: isTask ? item.id : undefined }}
        className="flex min-h-[4.5rem] items-center gap-3 rounded-lg py-3.5 transition-colors hover:bg-muted/70 focus-visible:outline-2 focus-visible:outline-ring focus-visible:-outline-offset-2 sm:gap-4 sm:py-4"
      >
        <span
          className={cn(
            "grid size-7 shrink-0 place-items-center",
            isTask ? tone : "text-muted-foreground",
          )}
        >
          <Icon className="size-[19px] stroke-[1.7]" aria-hidden="true" />
        </span>
        <span className="min-w-0 flex-1">
          <span
            className={cn(
              "block text-sm font-semibold wrap-anywhere sm:text-base",
              isTask &&
                timing === "completed" &&
                "text-muted-foreground line-through",
            )}
          >
            {item.name}
          </span>
          <span className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
            <span className="wrap-anywhere">
              {isTask ? item.subject_name : "Предмет"}
            </span>
            {item.status && (
              <span
                className={cn(
                  "font-medium",
                  timing === "completed" ? tone : "text-muted-foreground",
                )}
              >
                {STATUS_CONFIG[item.status].label}
              </span>
            )}
            {dueHint && (
              <span
                className={cn(
                  "inline-flex items-center gap-1 font-semibold",
                  tone,
                )}
              >
                <Flag className="size-3" aria-hidden="true" />
                {dueHint}
              </span>
            )}
            {dateLabel ? (
              <span>
                {isTask ? "Сдать " : "Событие "}
                <time dateTime={date ?? ""}>{dateLabel}</time>
              </span>
            ) : isTask ? (
              <span>Без срока</span>
            ) : null}
          </span>
        </span>
        <ChevronRight
          className="size-4 shrink-0 text-muted-foreground"
          aria-hidden="true"
        />
      </Link>
    </li>
  );
}
