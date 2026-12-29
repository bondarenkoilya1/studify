import type { Subject } from "@/shared/api";
import { SubjectCard } from "@/entities/subject/ui/subject-card";
import { DeleteSubjectButton } from "@/features/subject/delete-subject";

interface SubjectListProps {
  subjects: Subject[];
  filtered: boolean;
}

export function SubjectList({ subjects, filtered }: SubjectListProps) {
  if (!subjects.length) {
    return (
      <div role="status" className="rounded-2xl border border-dashed p-5">
        <p className="font-medium">
          {filtered ? "Нет предметов этого типа" : "Предметов пока нет"}
        </p>
        <p className="mt-1 text-sm text-muted-foreground">
          {filtered
            ? "Выберите другой тип, чтобы увидеть предметы."
            : "Добавьте первый предмет, чтобы начать планировать учёбу."}
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {[
        { type: "university", label: "Университетские предметы" },
        { type: "personal", label: "Личные предметы" },
      ].map(({ type, label }) => {
        const group = subjects.filter((subject) => subject.type === type);
        if (!group.length) return null;
        return (
          <section aria-label={label} key={type} className="space-y-3">
            <h2 className="flex items-center gap-2 text-[20px] font-semibold tracking-[-0.035em] text-foreground">
              {label}{" "}
              <span className="text-sm font-medium tabular-nums text-muted-foreground">
                {group.length}
              </span>
            </h2>
            <div className="grid grid-cols-1 gap-4 sm:gap-5 md:grid-cols-2 xl:grid-cols-3">
              {group.map((subject) => (
                <SubjectCard key={subject.id} subject={subject}>
                  <DeleteSubjectButton
                    id={subject.id}
                    subjectName={subject.name}
                  />
                </SubjectCard>
              ))}
            </div>
          </section>
        );
      })}
    </div>
  );
}
