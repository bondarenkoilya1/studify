import { useMutation, useQueryClient } from "@tanstack/react-query";
import { zodResolver } from "@hookform/resolvers/zod";
import { useForm } from "react-hook-form";
import { formatISO, parseISO } from "date-fns";

import {
  addSubject,
  addTask,
  getGetTaskQueryKey,
  getGetUserTasksQueryKey,
  invalidateGetUserSubjects,
  updateTask,
  type Task,
  type TaskUpdateRequest,
} from "@/shared/api";
import { getRequestErrorMessage } from "@/shared/api/request-error-message";
import { invalidateSubjectData } from "@/entities/subject/model/invalidation";
import { invalidateTaskLists } from "@/entities/task/model/invalidation";
import { createTaskSchema, type CreateTaskFormValues } from "./schema";

const selectSubjectSchema = createTaskSchema.refine(
  ({ subject_id }) => subject_id > 0,
  { path: ["subject_id"], message: "Выберите предмет" },
);
const firstSubjectSchema = createTaskSchema.refine(
  ({ subject_id, new_subject_name }) =>
    subject_id > 0 || new_subject_name !== "",
  { path: ["new_subject_name"], message: "Укажите название предмета" },
);

function dateValue(value: string | null | undefined) {
  return value ? parseISO(value) : null;
}

export function useCreateTaskForm(
  subjectId: number,
  task?: Task,
  onSuccess?: () => void,
  draft?: Partial<CreateTaskFormValues>,
  canAddFirstSubject = false,
) {
  const queryClient = useQueryClient();
  const defaults: CreateTaskFormValues = {
    subject_id: subjectId,
    new_subject_name: "",
    name: task?.name ?? "",
    type: task?.type ?? "other",
    description: task?.description ?? "",
    estimated_time: task?.estimated_time ?? null,
    scheduled_date: dateValue(task?.scheduled_date ?? task?.scheduled_at),
    deadline_date: dateValue(task?.deadline_date ?? task?.deadline),
    status: task?.status ?? "not_completed",
    difficulty: task?.difficulty ?? "medium",
    priority: task?.priority ?? "medium",
  };
  const form = useForm<CreateTaskFormValues>({
    resolver: zodResolver(
      canAddFirstSubject ? firstSubjectSchema : selectSubjectSchema,
    ),
    defaultValues: { ...defaults, ...draft },
  });
  const { dirtyFields } = form.formState;

  const mutation = useMutation({
    meta: { inlineError: true },
    mutationFn: async ({
      scheduled_date,
      deadline_date,
      new_subject_name,
      subject_id,
      ...values
    }: CreateTaskFormValues) => {
      const schedule = scheduled_date
        ? formatISO(scheduled_date, { representation: "date" })
        : null;
      const deadlineDate = deadline_date
        ? formatISO(deadline_date, { representation: "date" })
        : null;

      if (!task) {
        if (subject_id === 0) {
          const subject = await addSubject({ name: new_subject_name });
          subject_id = subject.id;
          // Keep the ID in the form and draft before saving the task. A
          // failed task save can then reuse the subject on the next attempt.
          form.setValue("subject_id", subject.id);
        }
        return addTask({
          ...values,
          subject_id,
          scheduled_date: schedule,
          deadline_date: deadlineDate,
        });
      }

      const changes: TaskUpdateRequest = {
        name: dirtyFields.name ? values.name : undefined,
        type: dirtyFields.type ? values.type : undefined,
        description: dirtyFields.description ? values.description : undefined,
        estimated_time: dirtyFields.estimated_time
          ? values.estimated_time
          : undefined,
        status: dirtyFields.status ? values.status : undefined,
        difficulty: dirtyFields.difficulty ? values.difficulty : undefined,
        priority: dirtyFields.priority ? values.priority : undefined,
        scheduled_date: dirtyFields.scheduled_date ? schedule : undefined,
        deadline_date: dirtyFields.deadline_date ? deadlineDate : undefined,
      };
      return updateTask(task.id, changes);
    },
    onError: async (error, submitted) => {
      const triedFirstSubject = submitted.subject_id === 0;
      const subjectFailed =
        triedFirstSubject && form.getValues("subject_id") === 0;
      form.setError("root", {
        message: getRequestErrorMessage(
          error,
          task
            ? "Не удалось сохранить задачу."
            : subjectFailed
              ? "Не удалось создать предмет."
              : "Не удалось создать задачу.",
          subjectFailed
            ? {
                conflict:
                  "Предмет с таким названием уже есть. Выберите его в списке.",
              }
            : { invalid: "Проверьте поля задачи и даты." },
        ),
      });
      if (triedFirstSubject) await invalidateSubjectData(queryClient);
    },
    onSuccess: async (saved, submitted) => {
      queryClient.setQueryData(getGetTaskQueryKey(saved.id), saved);
      if (!task) {
        queryClient.setQueryData<Task[]>(
          getGetUserTasksQueryKey(),
          (tasks) =>
            tasks && [saved, ...tasks.filter(({ id }) => id !== saved.id)],
        );
      }
      const refresh = invalidateTaskLists(queryClient, saved.subject_id);
      if (submitted.subject_id === 0) {
        await Promise.all([refresh, invalidateGetUserSubjects(queryClient)]);
      } else {
        await refresh;
      }
      onSuccess?.();
    },
  });

  return {
    ...form,
    reset: () => {
      form.reset(defaults);
      mutation.reset();
    },
    onSubmit: form.handleSubmit((values) => mutation.mutate(values)),
    isPending: mutation.isPending,
    error: form.formState.errors.root?.message,
  };
}
