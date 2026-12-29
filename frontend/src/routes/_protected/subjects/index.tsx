import { createFileRoute } from "@tanstack/react-router";
import { lazy, Suspense, useMemo, useState } from "react";
import { BookOpen, GraduationCap, Plus, CalendarDays } from "lucide-react";
import { compareAsc, parseISO } from "date-fns";

import {
  getGetUserSubjectsQueryOptions,
  useGetUserSubjectsSuspense,
} from "@/shared/api";
import { Button } from "@/shared/ui/button";
import { SubjectList } from "@/widgets/subjects-list";

const CreateSubjectDialog = lazy(() =>
  import("@/features/subject/create-subject/ui/create-subject-dialog").then(
    (module) => ({ default: module.CreateSubjectDialog }),
  ),
);

const loadingSubjectForm = (
  <span role="status" className="sr-only">
    Открываем форму предмета…
  </span>
);

type SubjectFilter = "all" | "university" | "personal";

const FILTER_LABELS: Record<Exclude<SubjectFilter, "all">, string> = {
  university: "Университетские",
  personal: "Личные",
};

export const Route = createFileRoute("/_protected/subjects/")({
  loader: ({ context: { queryClient } }) =>
    queryClient.ensureQueryData(getGetUserSubjectsQueryOptions()),
  component: SubjectsPage,
});

function SubjectsPage() {
  const { data } = useGetUserSubjectsSuspense();

  const [isCreateSubjectOpen, setIsCreateSubjectOpen] = useState<boolean>();
  const [sort, setSort] = useState<"exam" | "name" | "recent">("exam");
  const [selectedType, setSelectedType] = useState<SubjectFilter>("all");

  const filteredSubjects = useMemo(() => {
    const subset =
      selectedType === "all"
        ? data
        : data.filter((subject) => subject.type === selectedType);
    return subset.toSorted((a, b) => {
      if (sort === "name") return a.name.localeCompare(b.name, "ru");
      if (sort === "recent") return b.id - a.id;
      if (!a.exam_date && !b.exam_date)
        return a.name.localeCompare(b.name, "ru");
      if (!a.exam_date) return 1;
      if (!b.exam_date) return -1;
      return (
        compareAsc(parseISO(a.exam_date), parseISO(b.exam_date)) ||
        a.name.localeCompare(b.name, "ru")
      );
    });
  }, [data, selectedType, sort]);

  const counts = useMemo(
    () => ({
      university: data.filter((subject) => subject.type === "university")
        .length,
      personal: data.filter((subject) => subject.type === "personal").length,
    }),
    [data],
  );

  return (
    <section className="mx-auto flex w-full max-w-6xl flex-col gap-6 px-4 py-6 sm:px-6 sm:py-8">
      <header className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-[30px] sm:text-[40px] font-semibold tracking-[-0.045em]">
            Предметы
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Учебные курсы, личные проекты и их материалы.
          </p>
        </div>
        <Button size="lg" onClick={() => setIsCreateSubjectOpen(true)}>
          <Plus aria-hidden="true" /> Добавить предмет
        </Button>
      </header>
      <div className="grid grid-cols-3 divide-x divide-[#e5e5e7] dark:divide-border rounded-[18px] bg-card p-3 sm:p-5">
        {[
          {
            label: "Университетские",
            count: counts.university,
            icon: GraduationCap,
          },
          {
            label: "Личные",
            count: counts.personal,
            icon: BookOpen,
          },
          {
            label: "С датой события",
            count: data.filter((subject) => subject.exam_date).length,
            icon: CalendarDays,
          },
        ].map(({ label, count, icon: Icon }) => (
          <div
            key={label}
            className="flex min-w-0 flex-col items-start gap-1 px-2 first:pl-0 sm:px-5"
          >
            <p className="text-2xl sm:text-3xl font-semibold tracking-tight tabular-nums">
              {count}
            </p>
            <div className="flex min-w-0 gap-1 items-baseline text-xs font-medium text-muted-foreground wrap-anywhere">
              <Icon
                className="hidden sm:inline size-3.5 shrink-0"
                aria-hidden="true"
              />
              {label}
            </div>
          </div>
        ))}
      </div>

      <div className="flex flex-wrap items-end justify-between gap-3 rounded-[16px] border-0 bg-card p-3">
        <div
          className="flex flex-wrap gap-1.5"
          role="group"
          aria-label="Тип предмета"
        >
          <button
            type="button"
            onClick={() => setSelectedType("all")}
            aria-pressed={selectedType === "all"}
            className={`
            min-h-11 cursor-pointer rounded-full px-3.5
            text-xs font-medium
            transition-all duration-200
            ${
              selectedType === "all"
                ? "bg-[#e9e9ed] text-foreground dark:bg-muted"
                : "text-muted-foreground hover:bg-muted hover:text-foreground"
            }
          `}
          >
            Все
            <span className="ml-1.5 opacity-60">{data.length}</span>
          </button>

          {(["university", "personal"] as const).map((type) => (
            <button
              key={type}
              type="button"
              onClick={() => setSelectedType(type)}
              aria-pressed={selectedType === type}
              className={`
              min-h-11 cursor-pointer rounded-full px-3.5
              text-xs font-medium
              transition-all duration-200
              ${
                selectedType === type
                  ? "bg-[#e9e9ed] text-foreground dark:bg-muted"
                  : "text-muted-foreground hover:bg-muted hover:text-foreground"
              }
            `}
            >
              {FILTER_LABELS[type]}
              <span className="ml-1.5 opacity-60">{counts[type]}</span>
            </button>
          ))}
        </div>
        <div className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
          <label htmlFor="subject-sort" className="font-medium">
            Сортировка
          </label>
          <select
            id="subject-sort"
            className="form-control h-11 min-h-11 w-full sm:w-auto rounded-xl border-transparent bg-[#f5f5f7] dark:bg-muted"
            value={sort}
            onChange={(event) =>
              setSort(event.currentTarget.value as typeof sort)
            }
          >
            <option value="exam">По дате события</option>
            <option value="name">По названию</option>
            <option value="recent">Сначала новые</option>
          </select>
        </div>
      </div>

      <SubjectList subjects={filteredSubjects} filtered={data.length > 0} />

      {isCreateSubjectOpen !== undefined && (
        <Suspense fallback={loadingSubjectForm}>
          <CreateSubjectDialog
            open={isCreateSubjectOpen}
            onOpenChange={setIsCreateSubjectOpen}
          />
        </Suspense>
      )}
    </section>
  );
}
