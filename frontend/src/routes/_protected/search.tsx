import { createFileRoute, Link } from "@tanstack/react-router";
import { useState } from "react";
import { BookOpen, CheckSquare, ChevronRight, Search } from "lucide-react";
import { z } from "zod";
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

export const Route = createFileRoute("/_protected/search")({
  validateSearch: (search) => searchSchema.parse(search),
  component: SearchRoute,
});

function SearchRoute() {
  const applied = Route.useSearch({ structuralSharing: true });
  const navigate = Route.useNavigate();
  const [previousSearch, setPreviousSearch] = useState(applied);
  const [draft, setDraft] = useState(() => withDefaultKind(applied));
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

  function apply() {
    const next = searchSchema.parse({
      ...draft,
      kind: draft.kind === "all" && !draft.subject ? undefined : draft.kind,
      status: draft.kind === "subject" ? undefined : draft.status,
      due: draft.kind === "subject" ? undefined : draft.due,
      sort: draft.sort === "recent" ? undefined : draft.sort,
      page: undefined,
    });
    setDraft(withDefaultKind(next));
    void navigate({ search: next });
  }

  function changePage(next: number) {
    void navigate({
      search: { ...applied, page: next === 1 ? undefined : next },
    });
  }

  return (
    <section className="mx-auto w-full max-w-4xl space-y-5 px-4 py-6 sm:px-6 sm:py-8">
      <h1 className="text-3xl font-semibold tracking-tight">Поиск</h1>
      <form
        className="space-y-4 rounded-2xl border bg-card p-4 sm:p-5"
        onSubmit={(event) => {
          event.preventDefault();
          apply();
        }}
      >
        <FormField htmlFor="study-search-text" label="Название или описание">
          <Input
            id="study-search-text"
            name="q"
            type="search"
            maxLength={100}
            value={draft.q ?? ""}
            onChange={(event) => setDraft({ ...draft, q: event.target.value })}
            controlSize="large"
            placeholder="Например, лабораторная"
          />
        </FormField>

        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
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
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button type="submit">
            <Search aria-hidden="true" /> Найти
          </Button>
          <Button
            type="button"
            variant="ghost"
            onClick={() => {
              setDraft(withDefaultKind({}));
              void navigate({ search: {} });
            }}
          >
            Сбросить
          </Button>
        </div>
      </form>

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
            size="sm"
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
            <ul className="divide-y rounded-2xl border bg-card px-4">
              {search.data.items.map((item) => (
                <ResultRow key={`${item.kind}-${item.id}`} item={item} />
              ))}
            </ul>
          ) : (
            <p
              role="status"
              className="rounded-2xl border border-dashed p-5 text-sm text-muted-foreground"
            >
              Ничего не найдено. Измените запрос или фильтры.
            </p>
          )}
          {(page > 1 || search.data.has_more) && (
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={page === 1 || search.isFetching}
                onClick={() => changePage(page - 1)}
              >
                Назад
              </Button>
              <span className="text-muted-foreground">Страница {page}</span>
              <Button
                type="button"
                size="sm"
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
  const Icon = isTask ? CheckSquare : BookOpen;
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
        className="flex min-h-14 items-center gap-3 rounded-lg py-3 hover:bg-muted/50 focus-visible:outline-2 focus-visible:outline-ring"
      >
        <Icon
          className="size-4 shrink-0 text-muted-foreground"
          aria-hidden="true"
        />
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-semibold wrap-anywhere">
            {item.name}
          </span>
          <span className="mt-0.5 flex flex-wrap gap-x-2 text-xs text-muted-foreground">
            <span className="wrap-anywhere">
              {isTask ? item.subject_name : "Предмет"}
            </span>
            {item.status && <span>{STATUS_CONFIG[item.status].label}</span>}
            {dateLabel && (
              <span>
                {isTask ? "Сдать " : "Событие "}
                <time dateTime={date ?? ""}>{dateLabel}</time>
              </span>
            )}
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
