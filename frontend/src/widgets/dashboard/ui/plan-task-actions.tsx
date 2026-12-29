import { useState } from "react";
import {
  useMutation,
  useQueryClient,
  type QueryClient,
} from "@tanstack/react-query";
import { formatISO } from "date-fns";
import { CalendarClock, Check, RotateCcw } from "lucide-react";
import {
  getTask,
  getGetTaskQueryKey,
  updateTask,
  type StudyPlanTask,
  type Task,
  type TaskUpdateRequest,
} from "@/shared/api";
import { getRequestErrorMessage } from "@/shared/api/request-error-message";
import { invalidateTaskLists } from "@/entities/task/model/invalidation";
import { formatStudyDate } from "@/shared/lib/study-date";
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
import { toast } from "@/shared/ui/sonner";

async function refreshTask(queryClient: QueryClient, saved: Task) {
  queryClient.setQueryData(getGetTaskQueryKey(saved.id), saved);
  await invalidateTaskLists(queryClient, saved.subject_id);
}

async function undoCompletion(
  queryClient: QueryClient,
  saved: Task,
  originalStatus: StudyPlanTask["status"],
) {
  try {
    // Best-effort check for changes from another screen/device. The API does
    // not expose a conditional PATCH; restore only the original status.
    const current = await getTask(saved.id);
    if (
      current.status !== "completed" ||
      current.updated_at !== saved.updated_at
    ) {
      await refreshTask(queryClient, current);
      toast.info("Задача уже изменена. Проверьте её статус в карточке.");
      return;
    }
    const restored = await updateTask(saved.id, { status: originalStatus });
    await refreshTask(queryClient, restored);
    toast.success("Статус задачи восстановлен");
  } catch (error) {
    toast.error(
      getRequestErrorMessage(error, "Не удалось отменить выполнение."),
      {
        duration: 10000,
        action: {
          label: "Повторить",
          onClick: () =>
            void undoCompletion(queryClient, saved, originalStatus),
        },
      },
    );
  }
}

export function PlanTaskActions({ task }: { task: StudyPlanTask }) {
  const queryClient = useQueryClient();
  const [rescheduling, setRescheduling] = useState(false);
  const update = useMutation({
    mutationFn: (changes: TaskUpdateRequest) => updateTask(task.id, changes),
    meta: { inlineError: true },
    onSuccess: async (saved, changes) => {
      setRescheduling(false);
      await refreshTask(queryClient, saved);
      if (changes.status === "completed") {
        toast.success("Задача выполнена", {
          duration: 10000,
          action: {
            label: "Отменить",
            onClick: () => void undoCompletion(queryClient, saved, task.status),
          },
        });
      } else if (changes.status === "ongoing") {
        toast.success("Задача возвращена в работу");
      } else {
        toast.success("День работы обновлён. Срок сдачи не изменился.");
      }
    },
    onError: (error, changes) => {
      // No speculative cache change: an unsuccessful save leaves the task
      // visible with its prior status and dates. The user can retry.
      if (changes.status) {
        toast.error(
          getRequestErrorMessage(error, "Не удалось изменить статус задачи."),
        );
      }
    },
  });
  const planned = task.scheduled_date ?? task.scheduled_at;

  if (task.status === "completed") {
    return (
      <div className="flex shrink-0 justify-end">
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="min-h-11 text-[#0066cc] hover:bg-black/[0.035] hover:text-[#0066cc] dark:text-[#66a7ff] dark:hover:bg-white/[0.07] dark:hover:text-[#66a7ff]"
          aria-label={`Вернуть в работу «${task.name}»`}
          disabled={update.isPending}
          onClick={() => update.mutate({ status: "ongoing" })}
        >
          <RotateCcw aria-hidden="true" /> Вернуть в работу
        </Button>
      </div>
    );
  }
  return (
    <div className="flex shrink-0 flex-wrap items-center gap-1 sm:justify-end md:max-w-36 md:flex-col lg:max-w-none lg:flex-row xl:max-w-36 xl:flex-col">
      <Button
        type="button"
        variant="ghost"
        size="sm"
        className="min-h-11 flex-1 font-medium text-[#0066cc] hover:bg-black/[0.035] hover:text-[#0066cc] dark:text-[#66a7ff] dark:hover:bg-white/[0.07] dark:hover:text-[#66a7ff] sm:flex-initial md:w-full lg:w-auto xl:w-full"
        aria-label={`Отметить выполненной «${task.name}»`}
        disabled={update.isPending}
        onClick={() => update.mutate({ status: "completed" })}
      >
        <Check aria-hidden="true" />
        Готово
      </Button>
      <Button
        type="button"
        variant="ghost"
        size="sm"
        className="min-h-11 flex-1 font-medium text-muted-foreground hover:bg-black/[0.035] hover:text-foreground dark:hover:bg-white/[0.07] sm:flex-initial md:w-full lg:w-auto xl:w-full"
        aria-label={`Изменить день работы «${task.name}»`}
        disabled={update.isPending}
        onClick={() => {
          update.reset();
          setRescheduling(true);
        }}
      >
        <CalendarClock aria-hidden="true" />
        {planned ? "Перенести" : "День работы"}
      </Button>
      {rescheduling && (
        <RescheduleDialog
          task={task}
          pending={update.isPending}
          error={
            update.error
              ? getRequestErrorMessage(
                  update.error,
                  "Не удалось изменить день работы.",
                )
              : undefined
          }
          onClose={() => {
            if (!update.isPending) {
              setRescheduling(false);
              update.reset();
            }
          }}
          onSave={(scheduled_date) => update.mutate({ scheduled_date })}
        />
      )}
    </div>
  );
}

function RescheduleDialog({
  task,
  pending,
  error,
  onClose,
  onSave,
}: {
  task: StudyPlanTask;
  pending: boolean;
  error?: string;
  onClose: () => void;
  onSave: (day: string) => void;
}) {
  const [date, setDate] = useState<Date>();
  const due = task.deadline_date ?? task.deadline;

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      className="max-w-md"
    >
      <DialogClose />
      <DialogHeader>
        <DialogTitle>Изменить день работы</DialogTitle>
        <DialogDescription className="wrap-anywhere">
          {task.name}
        </DialogDescription>
      </DialogHeader>
      <DialogBody>
        <form
          className="space-y-4"
          onSubmit={(event) => {
            event.preventDefault();
            if (date && !pending)
              onSave(formatISO(date, { representation: "date" }));
          }}
        >
          <p className="text-sm text-muted-foreground">
            {due
              ? `Сдать: ${formatStudyDate(due, task.deadline_date ? "d MMMM yyyy" : "d MMMM yyyy, HH:mm")}. `
              : "Срок сдачи не указан. "}
            Срок сдачи не изменится.
          </p>
          {task.scheduled_at && !task.scheduled_date && (
            <p className="text-sm text-muted-foreground">
              Новый день работы сохранится без указания времени.
            </p>
          )}
          <FormField htmlFor="plan-work-date" label="Новый день работы">
            <DatePicker id="plan-work-date" value={date} onChange={setDate} />
          </FormField>
          {error && <FormError variant="summary">{error}</FormError>}
          <DialogFooter>
            <Button type="submit" disabled={!date || pending}>
              {pending ? "Сохраняем…" : "Сохранить день работы"}
            </Button>
            <Button
              type="button"
              variant="outline"
              onClick={onClose}
              disabled={pending}
            >
              Отмена
            </Button>
          </DialogFooter>
        </form>
      </DialogBody>
    </Dialog>
  );
}
