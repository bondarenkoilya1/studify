import { Controller, useFieldArray } from "react-hook-form";
import { Plus, X } from "lucide-react";
import {
  COURSE_LABELS,
  COURSE_OPTIONS,
  EXAM_TYPES,
  LECTURER_POSITIONS,
  LECTURER_POSITION_LABELS,
  SCOPE_LABELS,
  TERM_LABELS,
  TERM_OPTIONS,
} from "@/entities/subject/model/constants";
import { EXAM_TYPE_LABELS } from "@/entities/subject/model/presentation";
import type { Subject } from "@/shared/api";
import { Button } from "@/shared/ui/button";
import { DatePicker } from "@/shared/ui/date-picker";
import {
  Dialog,
  DialogBody,
  DialogClose,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/shared/ui/dialog";
import { FormError, FormField } from "@/shared/ui/form-field";
import { Input } from "@/shared/ui/input";
import { useCreateSubjectForm } from "../model/use-create-subject-form";

const TYPE_OPTIONS = [
  { value: "university", label: "Университет" },
  { value: "personal", label: "Личный" },
] as const;
const selectClass = "form-control min-h-11 w-full";

function optionalNumber(value: string | number | null | undefined) {
  return value == null || value === "" ? null : Number(value);
}

type CreateSubjectDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  subject?: Subject;
  onCreated?: (subject: Subject) => void;
};

export function CreateSubjectDialog({
  open,
  onOpenChange,
  subject,
  onCreated,
}: CreateSubjectDialogProps) {
  const form = useCreateSubjectForm(subject, (saved) => {
    onOpenChange(false);
    if (!subject) onCreated?.(saved);
  });
  const {
    register,
    control,
    formState: { errors, isDirty },
  } = form;
  const isUniversity = form.watch("type") === "university";
  const { fields, append, remove } = useFieldArray({
    control,
    name: "lecturers",
  });

  return (
    <Dialog
      open={open}
      onOpenChange={(nextOpen) => {
        if (nextOpen || !form.isPending) onOpenChange(nextOpen);
      }}
    >
      <DialogClose />
      <DialogHeader>
        <DialogTitle>
          {subject ? "Редактирование предмета" : "Новый предмет"}
        </DialogTitle>
        {!subject && (
          <DialogDescription>
            Укажите тип и название предмета.
          </DialogDescription>
        )}
      </DialogHeader>

      <DialogBody>
        <form className="space-y-4" onSubmit={form.submit}>
          <FormError variant="summary">{errors.root?.message}</FormError>

          <fieldset>
            <legend className="mb-2 text-sm font-medium">Тип предмета</legend>
            <div className="grid grid-cols-2 gap-1 rounded-lg bg-muted p-1">
              {TYPE_OPTIONS.map(({ value, label }) => (
                <label key={value} className="cursor-pointer">
                  <input
                    className="peer sr-only"
                    type="radio"
                    value={value}
                    {...register("type")}
                  />
                  <span className="flex min-h-10 items-center justify-center rounded-md px-2 text-center text-sm font-medium text-muted-foreground peer-checked:bg-background peer-checked:text-foreground peer-checked:shadow-sm peer-focus-visible:outline-2 peer-focus-visible:outline-ring">
                    {label}
                  </span>
                </label>
              ))}
            </div>
          </fieldset>

          <FormField htmlFor="create-subject-name" label="Название">
            <Input
              id="create-subject-name"
              placeholder={
                isUniversity
                  ? "Например, экономика"
                  : "Например, английский язык"
              }
              controlSize="large"
              maxLength={100}
              aria-invalid={Boolean(errors.name)}
              aria-describedby={errors.name ? "subject-name-error" : undefined}
              {...register("name")}
            />
            <FormError id="subject-name-error">
              {errors.name?.message}
            </FormError>
          </FormField>

          <FormField htmlFor="create-subject-scope" label="Категория">
            <select
              id="create-subject-scope"
              className={selectClass}
              aria-invalid={Boolean(errors.scope)}
              aria-describedby={
                errors.scope ? "subject-scope-error" : undefined
              }
              {...register("scope")}
            >
              {Object.entries(SCOPE_LABELS).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
            <FormError id="subject-scope-error">
              {errors.scope?.message}
            </FormError>
          </FormField>

          <FormField htmlFor="create-subject-note" label="Заметка">
            <textarea
              id="create-subject-note"
              className="form-control min-h-20 resize-y"
              maxLength={200}
              aria-invalid={Boolean(errors.note)}
              aria-describedby={errors.note ? "subject-note-error" : undefined}
              {...register("note")}
            />
            <FormError id="subject-note-error">
              {errors.note?.message}
            </FormError>
          </FormField>

          {isUniversity ? (
            <fieldset className="space-y-4 rounded-xl border border-border p-4">
              <legend className="px-1 text-sm font-semibold">
                Университетские данные
              </legend>
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <FormField htmlFor="create-subject-course" label="Курс">
                  <select
                    id="create-subject-course"
                    className={selectClass}
                    {...register("course", { setValueAs: optionalNumber })}
                  >
                    <option value="">Не указан</option>
                    {COURSE_OPTIONS.map((course) => (
                      <option key={course} value={course}>
                        {COURSE_LABELS[course]}
                      </option>
                    ))}
                  </select>
                  <FormError>{errors.course?.message}</FormError>
                </FormField>
                <FormField htmlFor="create-subject-term" label="Семестр">
                  <select
                    id="create-subject-term"
                    className={selectClass}
                    {...register("term", { setValueAs: optionalNumber })}
                  >
                    <option value="">Не указан</option>
                    {TERM_OPTIONS.map((term) => (
                      <option key={term} value={term}>
                        {TERM_LABELS[term]}
                      </option>
                    ))}
                  </select>
                  <FormError>{errors.term?.message}</FormError>
                </FormField>
                <FormField
                  htmlFor="create-subject-exam-type"
                  label="Тип события"
                >
                  <select
                    id="create-subject-exam-type"
                    className={selectClass}
                    {...register("examType")}
                  >
                    {EXAM_TYPES.map((type) => (
                      <option key={type} value={type}>
                        {EXAM_TYPE_LABELS[type]}
                      </option>
                    ))}
                  </select>
                  <FormError>{errors.examType?.message}</FormError>
                </FormField>
                <FormField
                  htmlFor="create-subject-exam-date"
                  label="Дата события"
                >
                  <Controller
                    name="examDate"
                    control={control}
                    render={({ field, fieldState }) => (
                      <>
                        <DatePicker
                          id="create-subject-exam-date"
                          value={field.value ?? undefined}
                          onChange={(date) => field.onChange(date ?? null)}
                          clearable
                          clearLabel="Очистить дату события"
                          disablePast={!subject}
                          className="min-w-0 flex-1"
                        />
                        <FormError>{fieldState.error?.message}</FormError>
                      </>
                    )}
                  />
                </FormField>
              </div>

              {fields.map(({ id }, index) => (
                <div
                  key={id}
                  className="grid grid-cols-1 gap-2 rounded-lg bg-muted/55 p-3 sm:grid-cols-[1fr_1fr_auto] sm:items-start"
                >
                  <FormField
                    htmlFor={`subject-lecturer-${id}`}
                    label="Имя преподавателя"
                  >
                    <Input
                      id={`subject-lecturer-${id}`}
                      maxLength={100}
                      aria-invalid={Boolean(errors.lecturers?.[index]?.name)}
                      aria-describedby={
                        errors.lecturers?.[index]?.name
                          ? `subject-lecturer-error-${id}`
                          : undefined
                      }
                      {...register(`lecturers.${index}.name`)}
                    />
                    <FormError id={`subject-lecturer-error-${id}`}>
                      {errors.lecturers?.[index]?.name?.message}
                    </FormError>
                  </FormField>
                  <FormField
                    htmlFor={`subject-position-${id}`}
                    label="Должность"
                  >
                    <select
                      id={`subject-position-${id}`}
                      className={selectClass}
                      {...register(`lecturers.${index}.position`)}
                    >
                      {LECTURER_POSITIONS.map((position) => (
                        <option key={position} value={position}>
                          {LECTURER_POSITION_LABELS[position]}
                        </option>
                      ))}
                    </select>
                    <FormError>
                      {errors.lecturers?.[index]?.position?.message}
                    </FormError>
                  </FormField>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="justify-self-end sm:mt-7"
                    aria-label="Удалить преподавателя"
                    onClick={() => remove(index)}
                  >
                    <X aria-hidden="true" />
                  </Button>
                </div>
              ))}
              <Button
                type="button"
                variant="outline"
                onClick={() => append({ name: "", position: "lecturer" })}
              >
                <Plus aria-hidden="true" />
                Добавить преподавателя
              </Button>
            </fieldset>
          ) : (
            subject && (
              <p className="text-sm text-muted-foreground">
                Сохранённые университетские данные доступны при выборе типа
                «Университет».
              </p>
            )
          )}

          <DialogFooter>
            <Button
              type="submit"
              size="lg"
              disabled={form.isPending || (Boolean(subject) && !isDirty)}
              className="w-full"
            >
              {form.isPending
                ? "Сохраняем…"
                : subject
                  ? "Сохранить изменения"
                  : "Создать предмет"}
            </Button>
          </DialogFooter>
        </form>
      </DialogBody>
    </Dialog>
  );
}
