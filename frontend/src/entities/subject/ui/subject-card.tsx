import type React from "react";
import {
  CalendarDays,
  GraduationCap,
  BookOpen,
  ChevronRight,
  type LucideIcon,
} from "lucide-react";
import { differenceInCalendarDays, parseISO } from "date-fns";
import { Link } from "@tanstack/react-router";

import { Card } from "@/shared/ui/card";
import { ImageUpload } from "@/shared/ui/image";
import { formatStudyDate } from "@/shared/lib/study-date";
import { toast } from "@/shared/ui/sonner";
import { useUploadSubjectThumbnail } from "../model/use-upload-subject-thumbnail";
import {
  LECTURER_POSITIONS,
  LECTURER_POSITION_LABELS,
  SCOPE_LABELS,
} from "@/entities/subject/model/constants";
import type { Subject } from "@/shared/api";
import { getRequestErrorMessage } from "@/shared/api/request-error-message";
import { EXAM_TYPE_LABELS } from "@/entities/subject/model/presentation";
import { toAbsoluteUrl } from "@/shared/utils";

const MAX_LECTURER_ROWS = 2;

function MetaRow({
  icon: Icon,
  children,
  title,
}: {
  icon: LucideIcon;
  children: React.ReactNode;
  title?: string;
}) {
  return (
    <div className="flex min-w-0 items-center gap-2.5" title={title}>
      <Icon
        className="size-[15px] shrink-0 text-muted-foreground"
        aria-hidden="true"
      />
      <p className="truncate text-[13px] text-foreground">{children}</p>
    </div>
  );
}

export function SubjectCard({
  subject,
  children,
}: {
  subject: Subject;
  children?: React.ReactNode;
}) {
  const uploadThumbnail = useUploadSubjectThumbnail();

  const isUniversity = subject.type === "university";
  const lecturers = subject.lecturers ?? [];

  const examDate = subject.exam_date
    ? formatStudyDate(subject.exam_date, "d MMMM yyyy")
    : null;

  const examInDays = subject.exam_date
    ? differenceInCalendarDays(parseISO(subject.exam_date), new Date())
    : null;
  const examBadge =
    examInDays === null
      ? null
      : examInDays === 0
        ? "Сегодня"
        : examInDays < 0
          ? "Дата прошла"
          : "Запланировано";
  const examClasses =
    examInDays === 0
      ? "text-[#8f5600] dark:text-amber-300"
      : examInDays !== null && examInDays < 0
        ? "text-muted-foreground"
        : "text-[#0068cf] dark:text-blue-300";

  const lecturerGroups = isUniversity
    ? LECTURER_POSITIONS.flatMap((pos) => {
        const names = lecturers
          .filter((lecturer) => lecturer.position === pos)
          .map((lecturer) => lecturer.name)
          .filter(Boolean)
          .join(", ");

        return names
          ? [{ pos, label: LECTURER_POSITION_LABELS[pos], names }]
          : [];
      })
    : [];

  const visibleLecturers = lecturerGroups.slice(0, MAX_LECTURER_ROWS);
  const hiddenCount = lecturerGroups.length - visibleLecturers.length;
  const hasMeta = visibleLecturers.length > 0;

  const handleThumbnailSelect = async (file: File) => {
    try {
      await uploadThumbnail.mutateAsync({ id: subject.id, data: file });
    } catch (error) {
      toast.error(
        getRequestErrorMessage(error, "Не удалось загрузить обложку."),
      );
    }
  };

  return (
    <Card className="relative h-full overflow-hidden rounded-[18px] border-0 shadow-none hover:shadow-[0_8px_24px_rgba(0,0,0,0.06)] transition-shadow">
      <div className="absolute top-5 left-4 z-10">
        <ImageUpload
          src={subject.thumbnail_url}
          resolveUrl={toAbsoluteUrl}
          alt={subject.name}
          fallback={subject.name}
          shape="rounded"
          size="custom"
          maxSizeBytes={2 * 1024 * 1024}
          accept="image/png, image/jpeg, image/webp"
          loading={uploadThumbnail.isPending}
          disabled={uploadThumbnail.isPending}
          onFileSelect={handleThumbnailSelect}
          onFileReject={toast.error}
          containerClassName="size-11 shrink-0 rounded-[13px] bg-[#f5f5f7] text-[14px] font-semibold text-foreground dark:bg-muted"
          className="rounded-[13px]"
        />
      </div>
      <Link
        to="/subjects/$id"
        params={{ id: subject.id }}
        className="relative flex h-full flex-col rounded-2xl px-4 pb-4 pt-5 transition-colors hover:bg-muted/10 focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
      >
        {/* Header */}
        <div className="flex min-h-11 flex-col justify-center pr-10 pl-14">
          <div className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
            <BookOpen aria-hidden="true" className="size-3.5 shrink-0" />{" "}
            {isUniversity ? "Университетский" : "Личный"}
          </div>
          <h3
            title={subject.name}
            className="min-w-0 line-clamp-2 text-[19px] font-semibold leading-tight tracking-[-0.025em] wrap-anywhere text-foreground"
          >
            {subject.name}
          </h3>
        </div>

        {/* Note */}
        {subject.note && (
          <p
            title={subject.note}
            className="mt-3 line-clamp-2 text-sm leading-snug wrap-anywhere text-muted-foreground"
          >
            {subject.note}
          </p>
        )}

        {/* Meta */}
        {hasMeta && (
          <div className="mt-3 space-y-2 border-t border-border pt-3">
            {visibleLecturers.map(({ pos, label, names }) => (
              <MetaRow
                key={pos}
                icon={GraduationCap}
                title={`${label}: ${names}`}
              >
                <span className="text-muted-foreground">{label}: </span>

                <span className="font-medium text-foreground">{names}</span>
              </MetaRow>
            ))}

            {hiddenCount > 0 && (
              <p className="pl-[23px] text-[12px] text-muted-foreground">
                +{hiddenCount} ещё
              </p>
            )}
          </div>
        )}

        {examDate && (
          <div className="mt-4 border-t pt-3">
            <div className="flex flex-wrap items-center justify-between gap-1 text-[11px] font-semibold">
              <span className="inline-flex items-center gap-1.5">
                <CalendarDays className="size-3.5" aria-hidden="true" />
                {EXAM_TYPE_LABELS[subject.exam_type]}
              </span>
              <span className={examClasses}>{examBadge}</span>
            </div>
            <p className="mt-1 text-sm font-semibold text-foreground">
              {examDate}
            </p>
          </div>
        )}
        <div className="mt-auto flex flex-wrap items-center gap-x-2 gap-y-1 pt-3 text-xs text-muted-foreground">
          {isUniversity && subject.course && <span>{subject.course} курс</span>}
          {isUniversity && subject.term && <span>{subject.term} семестр</span>}
          <span className="flex min-w-0 items-center gap-1.5 font-medium">
            {SCOPE_LABELS[subject.scope]}
          </span>
        </div>
        <div className="mt-3 flex items-center justify-between border-t pt-2.5 text-sm font-medium text-primary">
          Открыть задачи <ChevronRight className="size-4" aria-hidden="true" />
        </div>
      </Link>

      {children && (
        <div className="absolute right-2 top-5 z-10">{children}</div>
      )}
    </Card>
  );
}
